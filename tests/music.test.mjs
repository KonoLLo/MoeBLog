import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'
import variant from '@jitl/quickjs-wasmfile-release-sync'
import { createDiscovery } from '../web/src/music/discovery.ts'
import {
  ALL_SOURCES,
  MUSIC_SOURCE_KEY,
  musicSourceOptions,
  pickMusicSources,
  resolveMusicSources,
} from '../web/src/music/sources.ts'
import { invokePlugin } from '../web/src/music/runtime.ts'
import { albumDirectory } from '../web/src/music/album.ts'
import { songs, mergeTracks, mediaUrl } from '../web/src/music/tracks.ts'
import {
  audiobookAlbumKey,
  audiobookTrack,
  readAlbumProgress,
  readChapterPosition,
  saveAudiobookProgress,
} from '../web/src/music/progress.ts'

const hook = registerHooks({
  resolve(id, ctx, next) {
    if (ctx.parentURL?.endsWith('.ts') && id.startsWith('.') && !id.endsWith('.ts'))
      return next(id + '.ts', ctx)
    return next(id, ctx)
  },
})
const { default: music, allowed } = await import('../src/modules/music.ts')
const {issueSession}=await import('../src/lib/auth.ts')
hook.deregister()

test('音乐源按后台启用配置生成列表和默认源，默认不回退到听书', () => {
  const sources = [
    { id: 'kw', name: '酷我' },
    { id: 'qq', name: 'QQ 音乐' },
    { id: 'wy', name: '网易云' },
    { id: 'kwting', name: '酷我听书' },
  ]
  const resolved = resolveMusicSources(
    sources,
    { music_sources: 'wy, qq, kwting', music_default: 'wy' },
    null,
  )
  assert.deepEqual(resolved.sources.map((p) => p.id), ['qq', 'wy'])
  assert.equal(resolved.listening, true)
  assert.equal(resolved.source, 'wy')
  assert.equal(resolved.notice, '')
  assert.equal(resolved.fallback, false)
  assert.deepEqual(musicSourceOptions(resolved.sources), [
    { value: ALL_SOURCES, label: '全部音源' },
    { value: 'qq', label: 'QQ 音乐' },
    { value: 'wy', label: '网易云' },
  ])

  const noDefault = resolveMusicSources(
    sources,
    { music_sources: 'qq,kwting', music_default: 'kwting' },
    null,
  )
  assert.equal(noDefault.source, 'qq')
  const allEnabled = resolveMusicSources(sources, { music_sources: undefined, music_default: '' }, null)
  assert.deepEqual(allEnabled.sources.map((p) => p.id), ['kw', 'qq', 'wy'])
  assert.equal(allEnabled.listening, true)
  assert.equal(allEnabled.source, 'kw')
  const empty = resolveMusicSources(sources, { music_sources: '', music_default: 'wy' }, null)
  assert.deepEqual(empty.sources, [])
  assert.equal(empty.listening, false)
  assert.equal(empty.source, ALL_SOURCES)
  assert.deepEqual(musicSourceOptions(empty.sources), [])
  const listeningOnly = resolveMusicSources(sources, { music_sources: 'kwting' }, null)
  assert.deepEqual(listeningOnly.sources, [])
  assert.equal(listeningOnly.listening, true)
})

test('音乐源选择沿用已保存的来源，停用后回退默认源并提示', () => {
  const sources = [
    { id: 'kw', name: '酷我' },
    { id: 'qq', name: 'QQ 音乐' },
    { id: 'wy', name: '网易云' },
    { id: 'kwting', name: '酷我听书' },
  ]
  const cfg = { music_sources: 'wy,qq,kw,kwting', music_default: 'wy' }
  assert.equal(MUSIC_SOURCE_KEY, 'music.source')
  assert.equal(resolveMusicSources(sources, cfg, 'all').source, ALL_SOURCES)
  assert.equal(resolveMusicSources(sources, cfg, 'qq').source, 'qq')
  const fallback = resolveMusicSources(sources, { music_sources: 'wy,qq', music_default: 'qq' }, 'kw')
  assert.equal(fallback.source, 'qq')
  assert.equal(fallback.fallback, true)
  assert.equal(fallback.notice, '所选音源「酷我」不可用，已切换到「QQ 音乐」')
  const missing = resolveMusicSources(sources, { music_sources: 'wy', music_default: 'wy' }, 'gone')
  assert.equal(missing.source, 'wy')
  assert.equal(missing.fallback, true)
  assert.match(missing.notice, /gone/)
  const enabled = resolveMusicSources(sources, cfg, null).sources
  assert.deepEqual(pickMusicSources(enabled, ALL_SOURCES).map((p) => p.id), ['kw', 'qq', 'wy'])
  assert.deepEqual(pickMusicSources(enabled, 'qq').map((p) => p.id), ['qq'])
  assert.deepEqual(pickMusicSources(enabled, 'missing'), [])
})

function memoryStorage() {
  const values = new Map()
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
  }
}

function audiobookSong(albumId, chapterId, index = 0, total = 30) {
  return {
    name: '第' + chapterId + '集',
    artist: '主播',
    url: '',
    pic: 'https://y.gtimg.cn/cover.jpg',
    lrc: '',
    entries: [
      {
        source: 'kwting',
        item: {
          id: 'kwting_song_' + chapterId,
          songId: String(chapterId),
          albumId,
          title: '第' + chapterId + '集',
          index,
          total,
        },
      },
    ],
  }
}

test('听书进度按音源、专辑和章节分键，暂停和切章后可精确恢复', () => {
  const store = memoryStorage()
  const first = audiobookSong('100', '5001', 4, 30)
  const otherBook = audiobookSong('200', '5001', 4, 30)
  assert.notEqual(audiobookTrack(first).key, audiobookTrack(otherBook).key)
  assert.equal(audiobookTrack({ name: '普通歌曲', artist: '歌手', url: 'https://music.kuwo.cn/a.mp3', pic: '', lrc: '' }), null)

  assert.equal(saveAudiobookProgress(first, 12.34, { storage: store, now: 1 }), true)
  assert.equal(readChapterPosition(first, store), 12.34)
  assert.equal(readChapterPosition(otherBook, store), 0)
  assert.equal(store.getItem(audiobookAlbumKey('kwting', '100')).includes('5001'), true)
  const record = readAlbumProgress('100', store)
  assert.equal(record.chapterId, '5001')
  assert.equal(record.position, 12.34)
  assert.equal(record.index, 4)
  assert.equal(record.total, 30)
  assert.equal(readAlbumProgress('200', store), null)

  saveAudiobookProgress(first, 0, { storage: store, ended: true })
  assert.equal(readChapterPosition(first, store), 0)
  assert.equal(readAlbumProgress('100', store).position, 0)
})

test('听书旧进度键可迁移读取，普通歌曲和其它音源不写听书进度', () => {
  const store = memoryStorage()
  const book = audiobookSong('100', '5001', 4, 30)
  store.setItem('chapter.kwting:kwting_song_5001', '7.25')
  assert.equal(readChapterPosition(book, store), 7.25)
  assert.equal(saveAudiobookProgress(book, 8.5, { storage: store }), true)
  assert.equal(store.getItem('chapter.kwting:100:5001'), '8.5')

  const normal = { name: '普通歌曲', artist: '歌手', url: 'https://music.kuwo.cn/a.mp3', pic: '', lrc: '' }
  const albumEntry = {
    ...normal,
    url: '',
    entries: [{ source: 'wy', item: { id: '5001', albumId: '100' } }],
  }
  assert.equal(saveAudiobookProgress(normal, 3, { storage: store }), false)
  assert.equal(saveAudiobookProgress(albumEntry, 3, { storage: store }), false)
  assert.equal(store.getItem('chapter.kwting:100:5001'), '8.5')
})

test('听书目录切换正倒序翻页时始终记录规范章节序号', async () => {
  const total = 25
  const load = async (_id, pn, size) => {
    const start = pn * size
    const musiclist = Array.from({ length: Math.max(0, Math.min(size, total - start)) }, (_, i) => {
      const n = start + i + 1
      return { id: String(1000 + n), track: String(n), name: '第' + n + '集', artist: '主播', duration: '30' }
    })
    return { songnum: String(total), musiclist }
  }
  const directory = albumDirectory({ albumId: '9000', title: '专辑' }, load)
  const asc = await directory(2, 18, false)
  assert.deepEqual(asc.tracks.map((t) => [t.songId, t.index]), [
    ['1019', 18],
    ['1020', 19],
    ['1021', 20],
    ['1022', 21],
    ['1023', 22],
    ['1024', 23],
    ['1025', 24],
  ])
  const desc1 = await directory(1, 18, true)
  assert.equal(desc1.tracks[0].songId, '1025')
  assert.equal(desc1.tracks[0].index, 24)
  const desc2 = await directory(2, 18, true)
  assert.equal(desc2.tracks[0].songId, '1007')
  assert.equal(desc2.tracks[0].index, 6)
  assert.equal(desc2.tracks[3].songId, '1004')
  assert.equal(desc2.tracks[3].index, 3)
})

test('音源与栏目分别缓存，相同列表编号按原音源加载详情', async () => {
  const calls = []
  const discovery = createDiscovery(async (source, method, ...args) => {
    calls.push([source, method, ...args])
    const data = [{ id: '42', title: source + method }]
    return method === 'getTopLists' ? [{ data }] : { data }
  })
  const [a, b, c, d] = await Promise.all([
    discovery.load('qq', false),
    discovery.load('qq', true),
    discovery.load('wy', false),
    discovery.load('qq', false),
  ])
  assert.equal(calls.length, 3)
  assert.equal(a, d)
  assert.notEqual(a[0].title, b[0].title)
  assert.equal(c[0].provider, 'wy')
  await discovery.detail(c[0], false, 1)
  await discovery.detail(b[0], true, 2)
  assert.deepEqual(calls.slice(-2), [
    ['wy', 'getMusicSheetInfo', { id: '42', title: 'wygetRecommendSheetsByTag' }, 1],
    ['qq', 'getTopListDetail', { id: '42', title: 'qqgetTopLists' }, 2],
  ])
  assert.equal(await discovery.load('qq', true), b)
})

test('音源请求失败可以重新加载，不能复用旧平台的数据', async () => {
  let n = 0
  const d = createDiscovery(async (id) => {
    if (++n === 1) throw Error('failed')
    return { data: [{ id: 1, title: id }] }
  })
  await assert.rejects(d.load('kw', false))
  assert.equal((await d.load('kw', false))[0].provider, 'kw')
})

test('榜单请求严格限定平台、操作和路径', () => {
  const qq = new URL('https://u.y.qq.com/cgi-bin/musicu.fcg')
  const data = { comm: {}, topList: { module: 'musicToplist.ToplistInfoServer', method: 'GetAll' } }
  qq.searchParams.set('data', JSON.stringify(data))
  assert.equal(allowed(qq, 'GET', ''), true)
  qq.searchParams.append('data', '{}')
  assert.equal(allowed(qq, 'GET', ''), false)
  const kg = new URL(
    'http://mobilecdnbj.kugou.com/api/v3/rank/list?version=9108&plat=0&area_code=1&with_res_tag=0&pagesize=100&page=1',
  )
  assert.equal(allowed(kg, 'GET', ''), true)
  assert.equal(allowed(kg, 'POST', ''), false)
  kg.searchParams.set('page', '2')
  assert.equal(allowed(kg, 'GET', ''), false)
  assert.equal(
    allowed(
      new URL('https://api5-lq.qishui.com/luna/playlist/detail?charge=0'),
      'POST',
      '{"playlist_id":"123"}',
    ),
    true,
  )
})

test('听书榜单只接受指定标签和有效分页，不向其他音乐接口开放', () => {
  const url = new URL('https://moro.cn.mt/api/kwting')
  const payload = (tagId, page = 1) => JSON.stringify({ action: 'sheetsByTag', tagId, page })
  for (const id of ['top_13_27', 'top_14_28', 'top_1_30'])
    assert.equal(allowed(url, 'POST', payload(id)), true)
  for (const page of [2, 19, 50]) assert.equal(allowed(url, 'POST', payload('top_13_27', page)), true)
  for (const page of [0, -1, 51, '2', 2.5, null]) assert.equal(allowed(url, 'POST', payload('top_13_27', page)), false)
  assert.equal(allowed(url, 'POST', '{"action":"sheetsByTag","tagId":"top_13_27","extra":1,"page":2}'), false)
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

test('音乐源管理仅管理员可写，订阅相对路径、脚本、登录配置、更新与移除',async t=>{
  const { DatabaseSync }=await import('node:sqlite')
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec('CREATE TABLE site_config(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL)')
  const DB={
    prepare(sql){
      let values=[]
      return {
        bind(...args){values=args;return this},
        first(key){const row=db.prepare(sql).get(...values);return key?row?.[key]:row},
        all(){return {results:db.prepare(sql).all(...values)}},
        run(){return db.prepare(sql).run(...values)}
      }
    },
    batch(stmts){return stmts.map(s=>s.run())}
  }
  const env={DB,SESSION_SECRET:'local-only-music-test'}
  const cookie='moehub_session='+await issueSession(env,DB)
  const send=(path,method,body)=>music.request(path,{method,headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body)},env)
  const path='/admin/sources/demo'
  assert.equal((await music.request(path,{method:'PUT'},env)).status,401)
  const code='module.exports={platform:"demo",search:()=>({data:[]})}'
  const remote='https://music.example/plugins/demo.js'
  t.mock.method(globalThis,'fetch',async url=>new Response(url===remote?code:JSON.stringify({plugins:[{file:'demo.js'}]})))
  const result=await send('/admin/subscription','POST',{url:'https://music.example/plugins/index.json'})
  const {items}=await result.json()
  assert.deepEqual(items,[{id:'demo',name:'demo',url:remote}])
  assert.equal((await send(path,'PUT',items[0])).status,200)
  const meta=()=>db.prepare("SELECT value FROM site_config WHERE key='music_plugins'").get().value
  const hash=JSON.parse(meta())[0].hash
  assert.equal(await (await music.request('/plugin/demo?v='+hash,{},env)).text(),code)
  assert.equal((await send(path,'PUT',{login:{host:'search.kuwo.cn',cookie:'sid=private',token:''}})).status,200)
  assert.ok(!meta().includes('sid=private'))
  assert.equal((await send(path,'PUT',{script:code+';'})).status,200)
  assert.equal(db.prepare('SELECT login FROM music_source_data').get().login,null)
  assert.equal((await send(path,'DELETE')).status,200)
  assert.equal(meta(),'[]')
  assert.equal((await music.request('/plugin/demo?v='+hash,{},env)).status,404)
})
