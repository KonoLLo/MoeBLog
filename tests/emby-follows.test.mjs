import test from 'node:test'
import assert from 'node:assert/strict'
import { loadModule } from './load-module.mjs'

const { createEmbyFollows } = await loadModule('@/features/emby/follows.ts')
const { EmbyClient } = await loadModule('@/features/emby/client.ts')
const { browse, nextUp, unwatched } = await loadModule('@/features/emby/catalog.ts')
const series = { Id: 'show', Type: 'Series', Name: '春天', UserData: { IsFavorite: false } }
const episode = { Id: 'ep1', Type: 'Episode', SeriesId: series.Id, Name: '花期', UserData: { IsFavorite: true } }
const movie = { Id: 'film', Type: 'Movie', Name: '海风' }
const signal = new AbortController().signal

test('追剧列表仅按页请求当前账号收藏的剧集，下一集批量读取且按 SeriesId 匹配', async () => {
  const calls = []
  const favorite = { ...series, UserData: { IsFavorite: true, UnplayedItemCount: 3 } }
  const client = {
    userId: 'member',
    async get(path, params, active) {
      assert.equal(active, signal)
      calls.push([path, params])
      if (path === '/Shows/NextUp') return { Items: [movie, episode, { ...episode, Id: 'ep2' }] }
      return { Items: [favorite, movie, episode, { ...series, Id: 'other' }], TotalRecordCount: 50 }
    },
  }
  const page = await browse(client, 'library', ' 春天 ', 2, signal, true)
  const next = await nextUp(client, signal)
  assert.equal(page.pages, 3)
  assert.deepEqual(page.items, [favorite])
  assert.deepEqual(calls.map(([path]) => path), ['/Users/member/Items', '/Shows/NextUp'])
  const [, query] = calls[0]
  assert.equal(query.IsFavorite, true)
  assert.equal(query.IncludeItemTypes, 'Series')
  assert.equal(query.EnableUserData, true)
  assert.equal(query.ParentId, 'library')
  assert.equal(query.SearchTerm, '春天')
  assert.equal(query.StartIndex, query.Limit)
  assert.equal(calls[1][1].UserId, 'member')
  assert.equal(next.size, 1)
  assert.equal(next.get('show'), episode)
  assert.equal(unwatched(favorite), '3 集未看')
  assert.equal(unwatched(series), '')
  assert.equal(unwatched({ ...series, UserData: { UnplayedItemCount: 0 } }), '已看完')
  assert.equal(unwatched({ ...series, UserData: { UnplayedItemCount: -1 } }), '')
})

test('详情复用收藏状态，播放页只对剧集操作，连续点击不重复写入', async t => {
  const server = { id: 'home', url: 'https://media.example.org/tv', enabled: true }
  const client = EmbyClient.connect(server, { ...server, userId: 'member', token: 'test' }, () => assert.fail())
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url.pathname, init.method])
    return Response.json({ ItemId: 'show', IsFavorite: init.method === 'POST' })
  })
  const store = createEmbyFollows(client)
  await store.load(series)
  await store.load(episode)
  for (const item of [movie, ...[undefined, '../', episode.Id].map(SeriesId => ({ ...episode, SeriesId }))]) {
    await store.load(item)
    await store.toggle(item)
  }
  assert.equal(calls.length, 0)
  assert.equal(store.states.get('show').followed, false)
  await Promise.all([store.toggle(episode), store.toggle(series)])
  assert.equal(store.states.get('show').followed, true)
  await store.toggle(series)
  assert.equal(store.states.get('show').followed, false)
  assert.equal(store.revision.value, 2)
  assert.deepEqual(calls, [
    ['/tv/emby/Users/member/FavoriteItems/show', 'POST'],
    ['/tv/emby/Users/member/FavoriteItems/show', 'DELETE'],
  ])
})

test('从继续观看进入只补查一次整剧状态，读取失败可重试，写入失败保留原状态', async () => {
  const calls = []
  const store = createEmbyFollows({
    userId: 'member',
    async get(path) {
      calls.push(path)
      if (calls.length === 1) throw Error('断开')
      return series
    },
    async post(path) { calls.push(path); throw Error('失败') },
  })
  await store.load(episode)
  await store.toggle(episode)
  assert.deepEqual(store.states.get('show'), { failed: true })
  await store.load(episode)
  await store.load({ ...episode, Id: 'ep2' })
  assert.equal(store.states.get('show').followed, false)
  await store.toggle(episode)
  assert.deepEqual(store.states.get('show'), { followed: false, failed: true })
  assert.equal(store.revision.value, 0)
  assert.deepEqual(calls, ['/Users/member/Items/show', '/Users/member/Items/show', '/Users/member/FavoriteItems/show'])
})

test('切服或退出后，旧连接未完成的读写即使成功返回也不影响新账号', async () => {
  for (const writing of [false, true]) {
    let finish, request
    const defer = (_, __, active) => new Promise(resolve => { finish = resolve; request = active })
    const old = createEmbyFollows({ userId: 'old', get: defer, post: defer })
    if (writing) await old.load(series)
    const pending = writing ? old.toggle(series) : old.load(episode)
    old.dispose()
    assert.equal(request.aborted, true)
    const current = createEmbyFollows({ userId: 'new' })
    await current.load(series)
    finish(writing ? { IsFavorite: true } : { ...series, UserData: { IsFavorite: true } })
    await pending
    assert.equal(old.states.size, 0)
    assert.equal(old.revision.value, 0)
    assert.equal(current.states.get('show').followed, false)
  }
})
