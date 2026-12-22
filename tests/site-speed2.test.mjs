import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import ts from 'typescript'
import * as abort from '../web/src/lib/abort.ts'
const file = name => readFileSync(new URL('../'+name, import.meta.url),'utf8')
const tick = () => new Promise(resolve=>setImmediate(resolve))

test('cancelled music jobs leave the two-worker pool without interrupting playback', async () => {
  const source = file('web/src/music/client.ts').replace("new URL('./plugin.worker.ts', import.meta.url)", "'fixture-worker'")
  const output = ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
  const workers = []
  class Worker {
    constructor(){workers.push(this)}
    postMessage(msg){this.message=msg}
    terminate(){this.dead=true}
    complete(result){this.onmessage?.({data:{result}})}
  }
  const modules = {
    '@/lib/siteConfig':{loadSiteConfig:async()=>({music_sources:'a,b,c'})},
    '@/lib/abort':abort,
    '../../../src/modules/musicCatalog':{musicCatalog:()=>['a','b','c'].map(id=>({id}))}
  }
  const api={}
  runInNewContext(output,{exports:api,require:name=>modules[name],Worker,
    clearTimeout,window:{setTimeout:()=>1,clearTimeout:()=>{}}})
  const playback = api.call('a','getMediaSource')
  const current = new AbortController(), queued = new AbortController()
  const first = api.callWithSignal(current.signal,'b','search','old')
  const second = api.callWithSignal(queued.signal,'c','search','queued')
  await tick()
  assert.equal(workers.length,2)
  assert.equal(workers[0].message.method,'getMediaSource')
  assert.equal(workers[1].message.method,'search')
  queued.abort()
  await assert.rejects(second,{name:'AbortError'})
  current.abort()
  await assert.rejects(first,{name:'AbortError'})
  assert.equal(workers[1].dead,true)
  assert.equal(workers[0].dead,undefined)
  const newer = api.callWithSignal(new AbortController().signal,'c','search','new')
  await tick()
  assert.equal(workers.length,3)
  assert.equal(workers[2].message.args[0],'new')
  workers[2].complete('results')
  workers[0].complete('audio-url')
  assert.equal(await newer,'results')
  assert.equal(await playback,'audio-url')
})

test('actual music view search publishes a fast result while another source metadata remains pending', async () => {
  const source=file('web/src/views/MusicView.vue')
  const script=source.slice(source.indexOf('async function search()'),source.indexOf('const selected = ref'))
  const ref=value=>({value}), slow=Promise.withResolvers(), signal=new AbortController().signal
  const query=ref('song'), tab=ref('搜索'), results=ref([]), pending=ref(0), tiles=ref([])
  const scope={query,tab,results,pending,tiles,seq:1,reset:()=>1,title:ref(''),
    chosenSources:ref([{id:'slow'},{id:'fast'}]),noSources:assert.fail,searchSignal:()=>signal,
    discovery:{describe:id=>id==='slow'?slow.promise:Promise.resolve({methods:['search'],searchTypes:['music']}),
      searchTracks:async(id)=>({data:[{id,title:'song'}],isEnd:true})},
    artist:x=>x,isUnsupportedError:()=>false,songSources:ref([]),searchTypeMap:ref({}),retryHint:ref(''),
    identity:s=>s.name,songs:(id,rows)=>rows.map(x=>({name:id})),mergeTracks:x=>x.slice(),sortSongs:x=>x,
    nextSongs:ref({}),nextSheets:ref({}),PAGE_SIZE:36,canLoadSongs:ref(false),errorCode:ref(''),error:ref(''),showRows:assert.fail}
  const search=runInNewContext(ts.transpile(script,{target:ts.ScriptTarget.ES2022})+';search',scope)
  const work=search()
  await tick()
  assert.equal(results.value[0].name,'fast')
  assert.equal(pending.value,1)
  slow.resolve({methods:['search'],searchTypes:['music']})
  await work
  assert.deepEqual(Array.from(results.value,x=>x.name),['fast','slow'])
  assert.equal(pending.value,0)
})

test('directory cache saves repeated requests within a view and explicit refresh bypasses it', async () => {
  const view=file('web/src/views/DriveView.vue')
  const code=view.slice(view.indexOf('const directoryCache'),view.indexOf('function go('))
  const ref=value=>({value})
  let calls=0
  const scope={ref,Date,loadScope:new abort.RequestScope(),path:ref('/'),loading:ref(false),err:ref(''),files:ref([]),provider:ref(''),
    api:async()=>({total:1,files:[{name:'file-'+(++calls)}],provider:'fixture'})}
  const load=runInNewContext(ts.transpile(code,{target:ts.ScriptTarget.ES2022})+'; load',scope)
  await load('/')
  await load('/folder')
  await load('/')
  assert.equal(calls,2)
  assert.equal(scope.files.value[0].name,'file-1')
  await load('/',1,true)
  assert.equal(calls,3)
  assert.equal(scope.files.value[0].name,'file-3')
  await load('/folder')
  assert.equal(calls,4)
})

test('optional effects and comments preserve explicit controls, without unconditional eager requests', () => {
  const music=file('web/src/components/MusicCard.vue')
  assert.doesNotMatch(music,/fallbackTimer|3000/)
  assert.match(music,/music_autoplay === 'true'/)
  assert.match(music,/IntersectionObserver === 'undefined'/)
  const comments=file('web/src/views/PostView.vue')
  assert.match(comments,/rootMargin: '400px'/)
  assert.match(comments,/resetComments\(\)\s+loadPost\(\)/)
  assert.doesNotMatch(comments,/loadPost\(\)\s+loadComments\(\)/)
  assert.match(comments,/await loadComments\(true\)/)
  const ambient=file('web/src/lib/ambientPolicy.ts')
  assert.match(ambient,/prefers-reduced-motion/)
  assert.match(ambient,/visibilitychange/)
  assert.match(ambient,/saveData/)
  const pixi=file('web/src/lib/live2d.ts')
  assert.match(pixi,/app\?\.stop\?\.\(\)/)
  assert.match(pixi,/app\?\.start\?\.\(\)/)
})
