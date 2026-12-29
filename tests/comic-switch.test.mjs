import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { loadModule } from './load-module.mjs'

const { createRenderer, ref, useComicNavigation, useComicDetail, useComicReader, useComicSwitch, episodeKey,
  matchComicChapter, cacheClear } = await loadModule('./tests/fixtures/comic-switch.ts')

const ep = (title, group) => ({ title, group, id:title })
test('漫画按唯一标题或话数建议章节，保留小数和分卷限制，不按下标猜测', () => {
  const choose = (from, ...rows) => matchComicChapter(from, rows).index
  assert.equal(choose(ep('第十二話'),ep('13话'),ep('第０１２话')), 1)
  assert.equal(choose(ep('第12.5话'),ep('第12话'),ep('12.5回')), 1)
  assert.equal(choose(ep('第3话','卷二'), ep('第3话','卷一'), ep('3话','卷二')), 1)
  assert.equal(choose(ep('第3话'),ep('第3话','卷一')), -1)
  assert.equal(choose(ep('第3话'),ep('第3话'),ep('3话')), -1)
  assert.equal(choose(ep('第3话 上'),ep('第3话 下')), -1)
  assert.equal(choose(ep('番外'),ep('番外')), -1)
  assert.equal(choose({ ...ep('正文'),single:true },ep('正文')), -1)
  assert.equal(choose(null,ep('第1话')), -1)
})

let receive
class Worker {
  postMessage(msg) { receive(msg, result => this.onmessage({data:{ id:msg.id, ok:true, result }})) }
}

function mount(t, hits = []) {
  cacheClear()
  let app
  t.after(() => app?.unmount())
  const calls = []
  const state = { enabled:[1,2,3,4,5,6,7], images:['a','b','c'], chapters:[ep('第3话'),ep('第2话')], title:'作品' }
  receive = (msg, reply) => {
    calls.push(msg)
    if (msg.cmd === 'cancel' || state.block) return
    if (msg.method === 'search') return reply({comics:[{id:'1', title:'作品'},{id:'2',title:'作品续篇'}]})
    if (msg.method === 'loadComicDetails') return reply({title:state.title, id:'1', tags:state.tags})
    if (msg.method === 'loadEpisodes') return reply({episodes: state.chapters})
    throw Error(msg.method)
  }
  const globals = {
    window:Object.assign(new EventTarget(),{ setTimeout, clearTimeout, scrollTo(){}, scrollY:0 }),
    document:Object.assign(new EventTarget(),{ querySelector:()=>null, hidden:false, documentElement:{scrollHeight:1200} }),
    scrollY:0, innerHeight:600, requestAnimationFrame:()=>1, cancelAnimationFrame(){},
    localStorage:{ getItem(){return null} }, Worker,
    async fetch(path) {
      calls.push({path})
      return Response.json({sources:state.enabled.map(id=>({ id, is_special:id===4 }))})
    },
  }
  for (const [name,value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{ value, configurable:true })
    t.after(() => old ? Object.defineProperty(globalThis,name,old) : delete globalThis[name])
  }
  const nav = useComicNavigation()
  nav.stage.value = 'detail'
  const registry = {
    sourceIds:new Map([1,2,3,4,5,6,7].map(id=>[String(id),id])),
    sources:ref([1,2,3,4,5,6,7].map(id=>({key:String(id),canSearch:id!==3}))),
    levels:ref(new Map([1,2,3,4,5,6,7].map(id=>[id,id===4]))), sourceName:key=>key,
    searchDefaults:new Map([['2',['a']]]), sourceLoginHints:new Map(),
  }
  const media = {
    loadingEp:ref(false), cancelImages(){}, images:ref([]), imageWorker:ref(false),
    pageCache:{configure(){},clear(){}}, beginEpisode(){return new AbortController().signal},
    discardPrefetch(){},
    async loadImages(ctx, chapter){ calls.push({ctx,chapter}); return [{images:state.images},false] },
  }
  const library = {
    ownerProgress:{active:ref(false),ready:Promise.resolve()},
    recent:ref([{sourceKey:'2',comicId:'1',ep:'第5话',at:1}]),
    shelf:{positions:ref({})},
  }
  const query = { namedResults:()=>hits }
  let model, book, reader
  app = createRenderer({ createComment:()=>({}), insert(){}, remove(){} }).createApp({
    setup() {
      book = useComicDetail(nav, registry, library, media)
      book.curComic.value = {sourceKey:'1',comicId:'original'}
      book.detail.value = {title:'作品',id:'original'}
      book.episodes.value = [ep('第2话')]
      reader = useComicReader(nav,book,library,media)
      model = useComicSwitch({ nav, registry, query, reader, library, book, media })
      return () => null
    },
  })
  app.mount({})
  model.open()
  return { model, calls, state, book, nav, reader, library }
}
const hit = {title:'《作品》',sourceKey:'2',id:'1'}

test('打开换源只复用已加载项，确认后复用目标目录、图片列表与目标页码，能返回原作品', async t => {
  const {model,calls,book,library,nav,reader} = mount(t,[hit,hit,{...hit,sourceKey:'1'},{...hit,sourceKey:'4'}])
  assert.equal(model.candidates.value.length,1)
  assert.equal(calls.length,0)
  nav.stage.value='reader'
  reader.curEp.value=book.episodes.value[0]
  model.open()
  await model.inspect(hit)
  assert.equal(model.chosen.value,0)
  assert.equal(model.recent.value.ep,'第5话')
  assert.equal(calls.filter(c=>c.ctx).length,0)
  model.chosen.value=1
  const key=episodeKey({sourceKey:'2',comicId:'1'},ep('第3话'))
  library.shelf.positions.value[key]=1.5
  assert.equal(model.position.value,1.5)
  await model.apply()
  assert.equal(book.curComic.value.sourceKey,'2')
  assert.equal(calls.filter(c=>c.method==='loadEpisodes').length,1)
  assert.equal(calls.filter(c=>c.ctx).length,1)
  assert.equal(nav.stage.value,'reader')
  assert.equal(nav.err.value,'')
  assert.equal(reader.curEp.value,book.episodes.value[1])
  assert.equal(reader.page.value,1)
  assert.equal(library.shelf.positions.value[key],1.5)
  reader.backDetail()
  book.backHome()
  assert.equal(book.curComic.value.sourceKey,'1')
})

test('按需每批最多两个源、仅首屏，排除特殊、无搜索能力和已停用源，防止重复点击', async t => {
  const {model,calls,state}=mount(t)
  state.enabled=[1,2,3,4,6,7]
  await Promise.all([model.search(),model.search()])
  const searches=()=>calls.filter(c=>c.method==='search')
  assert.deepEqual(searches().map(c=>c.sourceKey),['2','6'])
  assert.deepEqual(searches()[0].args,['作品',['a'],1])
  await model.search()
  await model.search()
  assert.deepEqual(searches().map(c=>c.sourceKey),['2','6','7'])
  assert.equal(model.candidates.value.length,3)
})

test('原详情和书架保留至目标正文确认成功，失效或停用时不跳转', async t => {
  const {model,calls,book,state}=mount(t,[hit])
  await model.inspect(hit)
  state.images=[]
  await model.apply()
  assert.match(model.issue.value,/本话加载失败/)
  state.enabled=[1]
  await model.apply()
  assert.match(model.issue.value,/停用/)
  assert.equal(calls.filter(c=>c.ctx).length,1)
  assert.equal(book.curComic.value.sourceKey,'1')
  assert.equal(model.visible.value,true)
  assert.equal(model.edition.value?.list.length,2)
})

test('同名异作拒绝换源，明确作者不符时也不建议章节', async t => {
  const {model,state,book}=mount(t,[hit])
  state.title='作品第二部'
  await model.inspect(hit)
  assert.match(model.issue.value,/不符/)
  state.title='作品'
  state.tags={作者:['画师乙']}
  book.detail.value.tags={作者:['画师甲']}
  await model.inspect(hit,true)
  assert.match(model.issue.value,/不符/)
  assert.equal(model.chosen.value,-1)
})

test('验证期间其他设备更新目标章节进度，保留原记录并要求再次确认', async t => {
  const {model,library,book}=mount(t,[hit])
  await model.inspect(hit)
  const pending=model.apply()
  library.recent.value=[{sourceKey:'2',comicId:'1',ep:'第6话',at:2}]
  await pending
  assert.match(model.issue.value,/重新确认/)
  assert.equal(book.curComic.value.sourceKey,'1')
  assert.equal(model.recent.value.ep,'第6话')
})

test('换源关闭时取消在途请求', async t => {
  const {model,calls,state}=mount(t)
  state.block=true
  const run=model.search()
  await flush()
  model.close()
  await run
  assert.equal(calls.filter(c=>c.cmd==='cancel').length,2)
  assert.equal(model.candidates.value.length,0)
  assert.equal(model.busy.value,'')
})
