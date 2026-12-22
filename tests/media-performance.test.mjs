import test from 'node:test'
import assert from 'node:assert/strict'
import { NextChapter, runSources } from '../web/src/lib/mediaTasks.ts'

test('slow sources do not block the next queue slot or first visible result', async () => {
  const slow = Promise.withResolvers()
  const seen = []
  let active = 0, peak = 0
  const work = runSources([0,1,2,3,4,5,6], new AbortController().signal, async i => {
    peak = Math.max(peak, ++active)
    try {
      if (!i) await slow.promise
      await Promise.resolve()
      if (i === 2) throw Error('offline')
      return i
    } finally { active-- }
  }, i => seen.push(i))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(peak, 6)
  assert.deepEqual(seen, [1,3,4,5,6])
  slow.resolve()
  await work
  assert.equal(seen.at(-1), 0)
})

test('abort stops queued work and suppresses stale results', async () => {
  const scope = new AbortController()
  let started = 0
  const work = runSources(Array(12), scope.signal, async () => ++started, assert.fail)
  scope.abort()
  await work
  assert.equal(started, 6)
})

test('prefetch transfers in-flight or completed chapter exactly once', async () => {
  for (const ready of [true, false]) {
    const next = new NextChapter()
    const signal = new AbortController().signal
    const pending = Promise.withResolvers()
    next.prepare('a', () => pending.promise)
    if (ready) { pending.resolve('cached'); await pending.promise }
    const current = next.take('a', signal, assert.fail)
    pending.resolve('cached')
    assert.equal(await current, 'cached')
    assert.equal(await next.take('a', signal, async () => 'new'), 'new')
  }
})

test('prefetch failures, mismatches and expired links fall back to normal loading', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1 })
  const next = new NextChapter()
  const signal = new AbortController().signal
  for (const reason of ['failed','different','expired']) {
    next.prepare('a', async () => {
      if (reason === 'failed') throw Error('offline')
      return 'old'
    })
    if (reason === 'expired') t.mock.timers.tick(61000)
    assert.equal(await next.take(reason === 'different' ? 'b' : 'a', signal, async () => 'fresh'), 'fresh')
  }
})

test('小说的慢速预取超过一分钟仍可移交，避免中断并重发', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1 })
  const next = new NextChapter(15 * 60_000)
  const pending = Promise.withResolvers()
  let active
  next.prepare('chapter', signal => { active = signal; return pending.promise })
  t.mock.timers.tick(65_000)
  const reading = next.take('chapter', new AbortController().signal, assert.fail)
  pending.resolve('正文')
  assert.equal(await reading, '正文')
  assert.equal(active.aborted, false)
})

test('漫画当前屏加载完才预取一屏，省流和后台不预取，条漫仍使用可见区加载', async () => {
  const { readFileSync } = await import('node:fs')
  const { default: ts } = await import('typescript')
  const { runInNewContext } = await import('node:vm')
  const { reactive, ref, computed, watch } = await import('vue')
  const source = readFileSync(new URL('../web/src/views/ComicView.vue', import.meta.url), 'utf8')
  const script = source.slice(source.indexOf('const readyPages ='), source.indexOf('const setOpen ='))
  const rprefs = reactive({pages:2}), page = ref(0), images = ref(['a','b','c','d','e'])
  const document = {hidden:false}, navigator = {connection:{saveData:false}}
  const singleCover=ref(false),coverAnchor=ref(null),coverRetained=ref([]),decodedReaderPages=reactive(new Set())
  const {pages, readyPages} = runInNewContext(ts.transpile(script, {target:ts.ScriptTarget.ES2022}) +
    ';({pages,readyPages})', {reactive, computed, watch, images, page, rprefs, document, navigator,
      singleCover,coverAnchor,coverRetained,decodedReaderPages,spreadEnd})
  const visible = () => pages.value.map(x => x.ahead ? x.url.toUpperCase() : x.url).join('')
  readyPages.add(0)
  assert.equal(visible(),'ab')
  readyPages.add(1)
  assert.equal(visible(),'abCD')
  page.value = 2
  assert.equal(visible(),'cd')
  readyPages.add(2)
  readyPages.add(3)
  assert.equal(visible(),'cdE')
  rprefs.pages = 1
  navigator.connection.saveData = true
  readyPages.add(2)
  assert.equal(visible(),'c')
  navigator.connection.saveData = false
  document.hidden = true
  page.value = 3
  readyPages.add(3)
  assert.equal(visible(),'d')
  document.hidden = false
  page.value = 0
  readyPages.add(0)
  assert.equal(visible(),'aB')
  rprefs.pages = 0
  assert.equal(visible(),'abcde')
  // The optional cover layout waits for the actual current decoded range;
  // the old ready count alone cannot start its next spread.
  images.value=['a','b','c','d','e','f']
  rprefs.pages=2
  page.value=0
  singleCover.value=true
  readyPages.add(0)
  assert.equal(visible(),'a')
  decodedReaderPages.add(0)
  assert.equal(visible(),'aBC')
  decodedReaderPages.add(1);decodedReaderPages.add(2)
  coverAnchor.value=0
  coverRetained.value=[0,1,2]
  singleCover.value=false
  assert.equal(visible(),'abCD')
  decodedReaderPages.add(3)
  coverRetained.value=[0,1,2,3]
  singleCover.value=true
  assert.equal(visible(),'aBCD') // D remains hidden/decoded through regrouping.
  navigator.connection.saveData=true
  assert.equal(visible(),'aBCD') // retained decoded nodes, no new prefetch.
  coverAnchor.value=null;coverRetained.value=[]
  assert.equal(visible(),'a')
})

test('closing the reader cancels transferred work without retrying', async () => {
  const next = new NextChapter()
  const scope = new AbortController()
  next.prepare('a', signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))))
  const work = next.take('a', scope.signal, assert.fail)
  scope.abort()
  await assert.rejects(work, { name: 'AbortError' })
})

test('rapid switching, MP4 proxy fallback and pause save only the active episode', async () => {
  const { readFileSync } = await import('node:fs')
  const { default: ts } = await import('typescript')
  const { runInNewContext } = await import('node:vm')
  const source = readFileSync(new URL('../web/src/composables/useVideoPlayer.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  })
  const players = [], saved = []
  let cloudEnabled = false
  let tick, teardown, hlsImports = 0
  class Player {
    video = { duration: 80, currentTime: 0, setAttribute() {}, addEventListener() {} }
    handlers = {}
    constructor({ url }) { this.url = url; players.push(this) }
    on(name, fn) { this.handlers[name] = fn }
    destroy() {}
  }
  const modules = {
    vue: { ref: value => ({ value }), onBeforeUnmount: fn => { teardown = fn } },
    '@/lib/api': { post: async (_, body) => saved.push([body.episode, body.position]) },
    '@/lib/videoQuality': await import('../web/src/lib/videoQuality.ts'),
    '@/lib/videoHistory': { cloudSyncEnabled: () => cloudEnabled, storedUserKey: () => 'test' },
    '@/lib/siteConfig': { useSiteConfig: () => ({ value: {} }) },
    '@/lib/iosPresentation': { isAppleTouch: () => false },
    artplayer: { default: Player },
  }
  const exports = {}
  runInNewContext(outputText, {
    exports,
    require(name) {
      if (name === 'hls.js') hlsImports++
      return modules[name] ?? {}
    },
    window: { addEventListener() {}, removeEventListener() {}, setInterval(fn) { tick = fn } },
    document: {}, getComputedStyle: () => ({ getPropertyValue: () => '' }),
    clearTimeout, clearInterval() {}, localStorage: { getItem: () => 'test' },
  })
  const episodes = ['one', 'two'].map(name => ({ name, direct: name + '.mp4', proxy: '/' + name }))
  const recent = []
  const video = exports.useVideoPlayer({
    detail: { value: { episodes, siteName: 'A', vodId: '17', name: 'test' } }, epIndex: { value: -1 },
    onProgress: item => recent.push([item.site_name, item.video_id, item.episode, item.position_sec]),
  })
  video.playerBox.value = {}
  await Promise.all([video.play(0), video.play(1)])
  assert.equal(hlsImports, 0)
  assert.deepEqual(players.map(p => p.url), ['two.mp4'])
  players[0].handlers['video:error']()
  assert.equal(players[1].url, '/two')
  players[1].video.currentTime = 12
  players[1].handlers['video:pause']()
  assert.deepEqual(saved, [])
  cloudEnabled = true
  tick()
  assert.deepEqual(saved, [['two', 12]])
  players[1].video.currentTime = 16
  teardown()
  assert.deepEqual(saved, [['two', 12], ['two', 16]])
  assert.deepEqual(recent, [['A', '17', 'two', 12], ['A', '17', 'two', 16]])
})

test('继续观看优先显示刚退出的位置，迟到的旧记录不能覆盖它', async () => {
  const { mergeHistory } = await import('../web/src/lib/videoHistory.ts')
  const row = { site_name: 'A', video_id: '17', episode: '01', position_sec: 9 }
  const previous = [{ ...row, position_sec: 53 }, { ...row, episode: '02' }, { ...row, site_name: 'B' }]
  assert.deepEqual(mergeHistory([row], previous), [row, previous[1], previous[2]])
  assert.equal(mergeHistory([row], Array.from({ length: 30 }, (_, i) => ({ ...row, video_id: String(i) }))).length, 20)
})

async function videoRouter() {
  const { registerHooks } = await import('node:module')
  const hook = registerHooks({
    resolve(name, context, next) {
      if (context.parentURL?.endsWith('.ts') && name.startsWith('.') && !name.endsWith('.ts')) {
        return next(name + '.ts', context)
      }
      return next(name, context)
    },
  })
  const { default: video } = await import('../src/modules/video/index.ts').finally(() => hook.deregister())
  return video
}

test('video browse preserves every item and continues at the next site group', async t => {
  const video = await videoRouter()
  const sites = Array.from({ length: 30 }, (_, i) => ({
    id: i + 1, name: String(i + 1), api_url: 'https://example.org/' + (i + 1),
  }))
  const env = { CACHE: { get: async () => sites } }
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    const u = new URL(url)
    const id = Number(u.pathname.slice(1))
    calls.push(id)
    if (u.searchParams.get('pg') === '2' && id <= 6) throw Error('offline')
    return Response.json({ list: Array.from({ length: 15 }, (_, i) => ({ vod_id: i, vod_name: String(i) })) })
  })
  async function browse(query) {
    calls.length = 0
    const res = await video.request('/browse?' + query, {}, env, { waitUntil() {} })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('cache-control'), 'public, max-age=60')
    return (await res.json()).items
  }
  const page = await browse('page=1')
  assert.equal(calls.length, 6)
  assert.deepEqual(page.map(x => x.siteId), Array.from({ length: 90 }, (_, i) => 1 + Math.floor(i / 15)))
  const rest = await browse('page=1&offset=6')
  assert.equal(rest[0].siteId, 7)
  assert.equal(rest.length, 90)
  const next = await browse('page=2')
  assert.equal(calls.length, 12)
  assert.equal(next[0].siteId, 7)
  const single = await browse('site=29')
  assert.deepEqual(calls, [29])
  assert.equal(single.length, 15)
})

test('compact detail preserves long lists and issues a ticket only for the selected source episode', async t => {
  const video = await videoRouter()
  const sites = [{ id: 1, name: 'fixture', api_url: 'https://example.org/1' }]
  const env = { CACHE: { get: async () => sites }, STREAM_SECRET: 'fixture' }
  const line = Array.from({ length: 72 }, (_, i) => '第' + (i + 1) + '集$https://example.org/' + i + '.mp4')
  t.mock.method(globalThis, 'fetch', async () => Response.json({ list: [{
    vod_id: 1, vod_name: 'test', vod_play_from: 'A$$$B', vod_play_url: line.join('#') + '$$$' + line.slice().reverse().join('#'),
  }] }))
  const request = suffix => video.request('/detail?site=1&id=1&compact=1' + suffix, {}, env, { waitUntil() {} })
  const { detail } = await (await request('')).json()
  assert.deepEqual(detail.sources.map(x => x.episodes.length), [72, 72])
  assert.equal(detail.episodes, undefined)
  assert.equal(detail.sources[1].episodes[7].proxy, undefined)
  const ticket = await (await request('&line=1&episode=7&url=https://example.org/other')).json()
  assert.equal(ticket.name, '第65集')
  assert.equal(ticket.direct, 'https://example.org/64.mp4')
  assert.ok(ticket.proxy.startsWith('/proxy/stream/'))
  assert.equal((await request('&line=1&episode=72')).status, 404)
})

test('跨话回翻定位末屏，双页恢复不跳过首页，正向翻页从头开始', async () => {
  const {readFileSync} = await import('node:fs')
  const {default:ts} = await import('typescript')
  const {runInNewContext} = await import('node:vm')
  const source = readFileSync(new URL('../web/src/views/ComicView.vue', import.meta.url),'utf8')
  const extract = (start,end) => source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)))
  const code = extract('function goPage','const seekPreview')
  const calls = [], page = {value:0}
  const {goPage} = runInNewContext(ts.transpile(code,{target:ts.ScriptTarget.ES2022}) +
    ';({goPage})',{page,images:{value:['a','b','c']},rprefs:{pages:2},singleCover:{value:false},
      adjacentSpread,clearCoverTransition:()=>{},stepEpisode:(...args)=>calls.push(args)})
  assert.equal(spreadStart(3,4,2),2)
  assert.equal(spreadStart(4,5,2),4)
  assert.equal(spreadStart(1,4,2),0)
  assert.equal(spreadStart(3,4,0),3)
  assert.equal(spreadStart(-1,0,2),0)
  goPage(-1)
  page.value=2
  goPage(1)
  assert.deepEqual(calls,[[-1,true],[1,false]])
})

import {stripOffset, swipeStep, nearChapterEnd, spreadStart, spreadEnd, adjacentSpread} from '../web/src/lib/comicReading.ts'

test('千张条漫定位长图内部，兼容旧页码且只测量少数节点', () => {
  let checks = 0, y = 900500
  const rows = Array.from({length:1024},(_,i)=>({getBoundingClientRect(){
    checks++
    return {top:i*1000-y,bottom:(i+1)*1000-y,height:1000}
  }}))
  assert.equal(stripOffset(rows),900.5)
  assert.ok(checks<=12)
  y=0
  assert.equal(stripOffset(rows),0)
  y=35000
  assert.equal(stripOffset(rows),35)
  y=1025000
  assert.equal(stripOffset(rows),1023.9999)
  assert.equal(stripOffset([]),0)
})

test('下一话仅在接近结尾时预取，单双页包含当前屏',()=>{
  assert.equal(nearChapterEnd(0,101,0),false)
  assert.equal(nearChapterEnd(91,101,1),false)
  assert.equal(nearChapterEnd(91,101,2),true)
  assert.equal(nearChapterEnd(92,101,0),true)
  assert.equal(nearChapterEnd(0,0,1),false)
})

test('触屏翻页区分方向，排除缩放、多指、边缘和竖向滚动',async()=>{
  const {readFileSync} = await import('node:fs')
  const {default:ts} = await import('typescript')
  const {runInNewContext} = await import('node:vm')
  const view=readFileSync(new URL('../web/src/views/ComicView.vue',import.meta.url),'utf8')
  const script=view.slice(view.indexOf('let swipe:'),view.indexOf('function goPage'))
  const rprefs={pages:1,zoom:100,rtl:false}, steps=[],window={visualViewport:{scale:1}}
  const {swipeStart,swipeEnd}=runInNewContext(ts.transpile(script,{target:ts.ScriptTarget.ES2022})+
    ';({swipeStart,swipeEnd})',{swipeStep,rprefs,setOpen:{value:false},tocOpen:{value:false},window,innerWidth:390,page:{value:0},verticalGestureActive:()=>false,goPage:d=>steps.push(d)})
  function drag(dx,dy=0,x=210,n=1) {
    swipeStart({timeStamp:0,touches:Array(n).fill({clientX:x,clientY:50}),target:{closest:()=>null}})
    swipeEnd({timeStamp:300,touches:[],changedTouches:[{clientX:x+dx,clientY:50+dy}]})
  }
  drag(-100);drag(100);drag(90,120);drag(120,0,10);drag(-120,0,210,2);drag(10)
  rprefs.rtl=true;rprefs.pages=2;drag(-100)
  rprefs.zoom=150;drag(-100)
  rprefs.zoom=100;window.visualViewport.scale=2;drag(-100)
  window.visualViewport.scale=1;rprefs.pages=0;drag(-100)
  assert.deepEqual(steps,[1,-1,-1])
})

test('长图加载后按真实高度恢复，用户已经滚走时不抢回位置',async()=>{
  const {readFileSync} = await import('node:fs')
  const {default:ts} = await import('typescript')
  const {runInNewContext} = await import('node:vm')
  const view=readFileSync(new URL('../web/src/views/ComicView.vue',import.meta.url),'utf8')
  const script=view.slice(view.indexOf('function cancelResume'),view.indexOf('let swipe:'))
  let top=300,height=800,flush
  const target={getBoundingClientRect:()=>({top,height})}
  const {positionReader,imageReady,cancelResume}=runInNewContext(ts.transpile(script,{target:ts.ScriptTarget.ES2022})+
    ';({positionReader,imageReady,cancelResume})',{pendingOffset:null,rprefs:{pages:0},page:{value:1},strip:{value:{children:[{},target]}},
      requestAnimationFrame:fn=>flush=fn,window:{scrollBy:opts=>top-=opts.top}})
  positionReader(.5)
  assert.equal(top,-400)
  top+=86;imageReady(1);height=4000;flush()
  assert.equal(top,-2000)
  positionReader(.25)
  top-=100
  imageReady(1);cancelResume();height=8000;flush()
  assert.equal(top,-1100)
})

test('省流和低内存从第一张开始限制并发，慢网保持提前加载距离',async()=>{
  const {readFileSync} = await import('node:fs')
  const {default:ts} = await import('typescript')
  const {runInNewContext} = await import('node:vm')
  const source=readFileSync(new URL('../web/src/lib/imageQueue.ts',import.meta.url),'utf8')
  const js=ts.transpile(source,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS})
  for(const [saveData,deviceMemory,expected] of [[true,8,2],[false,2,3],[false,8,4]]){
    const api={}
    runInNewContext(js,{exports:api,require:()=>({}),navigator:{connection:{saveData},deviceMemory},window:{innerHeight:800}})
    const slots=Array.from({length:expected},()=>api.acquireImageSlot(1))
    assert.equal(api.imageQueueStats().active,expected)
    const extra=api.acquireImageSlot(1)
    assert.equal(api.imageQueueStats().waiting,1)
    for(const release of await Promise.all(slots))release()
    ;(await extra)()
    api.imageTiming(6000)
    api.imageTiming(6000)
    assert.equal(api.imageMargin(),saveData ? 320 : 1440)
  }
})
