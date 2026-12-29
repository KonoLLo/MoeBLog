import test from 'node:test'
import assert from 'node:assert/strict'
import { loadModule } from './load-module.mjs'

const { EmbyClient } = await loadModule('@/features/emby/client.ts')
const server = { id: 'home', name: '家庭', url: 'https://video.example.org/tv', enabled: true, bound: true }
const account = { id: server.id, userId: 'member1', url: server.url, name: '测试', token: 'only-for-local-tests' }

test('Emby 请求使用当前用户和子路径，禁止携带站点 Cookie 和跟随重定向', async t => {
  const client = EmbyClient.connect(server, account, () => assert.fail('unexpected expiry'))
  const requests = []
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    requests.push([input, init])
    return init.method === 'GET' ? Response.json({ Items: [] }) : new Response(null, { status: 204 })
  })
  await client.get('/Users/member1/Items', { SearchTerm: '星 空', ParentId: undefined })
  await client.post('/Items/film/PlaybackInfo', { UserId: client.userId })
  await client.report('stop', { ItemId: 'film' })
  await client.stopEncoding('play-1')
  assert.deepEqual(requests.map(([u, init]) => [u.pathname, init.method]), [
    ['/tv/emby/Users/member1/Items','GET'], ['/tv/emby/Items/film/PlaybackInfo','POST'],
    ['/tv/emby/Sessions/Playing/Stopped','POST'], ['/tv/emby/Videos/ActiveEncodings','DELETE'],
  ])
  for (const [url, init] of requests) {
    assert.equal(url.origin, 'https://video.example.org')
    assert.equal(url.searchParams.has('api_key'), false)
    assert.equal(init.headers.get('X-Emby-Token'), account.token)
    assert.equal(init.credentials,'omit')
    assert.equal(init.cache,'no-store')
    assert.equal(init.redirect,'error')
  }
  assert.equal(requests[0][0].searchParams.get('SearchTerm'), '星 空')
  assert.equal(requests[0][0].searchParams.has('ParentId'), false)
  assert.equal(requests[2][1].keepalive, true)
  assert.equal(requests[3][0].searchParams.get('PlaySessionId'), 'play-1')
})

test('仅当前服务器可以使用绑定，切换和退出后不再生成私有媒体地址', () => {
  const client = EmbyClient.connect(server, account, () => {})
  for (const patch of [{ id: 'other' }, { url: 'https://other.example.org' }, { enabled: false }]) {
    assert.throws(() => EmbyClient.connect({ ...server, ...patch }, account, () => {}))
  }
  const poster = new URL(client.image('film','tag'))
  assert.equal(poster.pathname, '/tv/emby/Items/film/Images/Primary')
  assert.equal(poster.searchParams.get('api_key'), account.token)
  assert.equal(JSON.stringify(client).includes(account.token), false)
  assert.throws(() => client.media('https://other.example.org/emby/Videos/test/stream.mp4'))
  assert.throws(() => client.media('/../outside'))
  client.forget()
  assert.throws(() => client.image('film','tag'))
})

test('Emby 登录失效时通知一次，后续读取不再访问网络', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response('unauthorized', { status: 401 }))
  let count = 0
  const client = EmbyClient.connect(server, account, () => { count++ })
  await assert.rejects(client.get('/Users/member1/Views'), /失效/)
  await assert.rejects(client.get('/Users/member1/Views'), /重新登录/)
  assert.equal(count, 1)
  assert.equal(upstream.mock.callCount(), 1)
})
