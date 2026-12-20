import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'
import variant from '@jitl/quickjs-wasmfile-release-sync'
import { invokePlugin } from '../web/src/music/runtime.ts'
import { songs, mergeTracks, mediaUrl } from '../web/src/music/tracks.ts'

const hook = registerHooks({
  resolve(id, ctx, next) {
    if (ctx.parentURL?.endsWith('.ts') && id.startsWith('.') && !id.endsWith('.ts'))
      return next(id + '.ts', ctx)
    return next(id, ctx)
  },
})
const { default: music, allowed } = await import('../src/modules/music.ts')
hook.deregister()

test('听书榜单只接受指定标签和首页，不向其他音乐接口开放', () => {
  const url = new URL('https://moro.cn.mt/api/kwting')
  const payload = (tagId, page = 1) => JSON.stringify({ action: 'sheetsByTag', tagId, page })
  for (const id of ['top_13_27', 'top_14_28', 'top_1_30'])
    assert.equal(allowed(url, 'POST', payload(id)), true)
  assert.equal(allowed(url, 'POST', payload('top_13_27', 2)), false)
  assert.equal(allowed(url, 'POST', payload('other')), false)
  assert.equal(allowed(new URL('https://moro.cn.mt/api/kw'), 'POST', payload('top_13_27')), false)
})

test('聚合保留同名歌曲的不同歌手、时长、版本和同源记录', () => {
  const track = { id: 1, title: '晴 天', artist: '周杰伦', duration: 266 }
  const list = mergeTracks([
    ...songs('kw', [track]),
    ...songs('qq', [
      { ...track, title: '晴天', duration: 267, artwork: 'https://y.gtimg.cn/a.jpg' },
      { ...track, id: 2, artist: '另一位歌手' },
      { ...track, id: 3, title: '晴天 (Live)' },
      { ...track, id: 4, duration: 299 },
      { ...track, id: 5 },
    ]),
  ])
  assert.equal(list.length, 5)
  assert.equal(list[0].entries.length, 2)
  assert.equal(list[0].pic, 'https://y.gtimg.cn/a.jpg')
  assert.equal(mediaUrl('https://kuwo.cn.example.org/a'), '')
  assert.equal(mediaUrl('javascript:void(0)'), '')
})

test('只接受指定的音乐数据接口，不允许任意站点、端口、重定向和凭据', async (t) => {
  for (const url of [
    'https://localhost/r.s',
    'https://search.kuwo.cn:8443/r.s',
    'https://user@search.kuwo.cn/r.s',
    'http://search.kuwo.cn/r.s',
    'https://search.kuwo.cn/other',
  ])
    assert.equal(allowed(new URL(url), 'GET', ''), false)
  assert.equal(allowed(new URL('https://u.y.qq.com/cgi-bin/musicu.fcg'), 'POST', '{}'), false)
  assert.equal((await music.request('/plugin/unknown')).status, 404)
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    assert.equal(init.redirect, 'manual')
    assert.equal(init.headers.has('cookie'), false)
    assert.equal(init.headers.has('authorization'), false)
    return Response.json({ ok: true })
  })
  const res = await music.request('/request', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      url: 'https://search.kuwo.cn/r.s',
      method: 'GET',
      body: '',
      headers: { Cookie: 'test', Authorization: 'test' },
    }),
  })
  assert.equal(res.status, 200)
  t.mock.method(globalThis, 'fetch', async () => Response.redirect('https://example.org/'))
  const redirect = await music.request('/plugin/kw')
  assert.equal(redirect.status, 502)
  assert.equal(redirect.headers.get('x-music-status'), '302')
  assert.match(res.headers.get('content-type'), /text\/plain/)
})

test('隔离插件只获得 JSON 和受控请求，听书按文本解析，不为每首歌额外请求封面', async () => {
  const engine = await newQuickJSWASMModuleFromVariant(variant)
  const code = `module.exports.search=async q=>{
    const r=await require("axios").get("https://search.kuwo.cn/r.s",{params:{q},responseType:'text'})
    await Promise.all(Array.from({length:40},()=>axios.get("https://artistpicserver.kuwo.cn/pic.web").catch(()=>null)))
    return [JSON.parse(r.data).name,typeof window,typeof document,typeof fetch,typeof process,typeof localStorage]
  }`
  let calls = 0
  const data = await invokePlugin(engine, '', code, 'search', ['三国演义'], async (url) => {
    calls++
    assert.equal(new URL(url).searchParams.get('q'), '三国演义')
    return { name: '三国演义' }
  })
  assert.deepEqual(data, ['三国演义', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined'])
  assert.equal(calls, 1)
})
