import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const file = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
const worker = file('public/workers/venera-worker.js').replace(/^import .*$/m, '')
const compute = file('public/workers/venera-compute.js')

function runtime() {
  let reply, live = 0
  class Task {
    constructor(url) {
      assert.equal(url.href, 'https://example.org/workers/venera-compute.js?v=1')
      live++
    }
    postMessage(data) {
      const scope = {postMessage:value => this.onmessage({data:structuredClone(value)})}
      scope.self = scope
      vm.runInNewContext('(() => {' + compute + '})()', scope)
      scope.onmessage({data:structuredClone(data)})
    }
    terminate() { live-- }
  }
  const scope = {
    TextDecoder, TextEncoder, URL, AbortController, setTimeout, clearTimeout, Worker:Task,
    navigator:{language:'zh-CN'}, location:new URL('https://example.org/workers/venera-worker.js?v=1'),
    fetch:assert.fail, postMessage:value => { reply=structuredClone(value) },
  }
  scope.self = scope
  const api = vm.runInNewContext('(() => {' + worker +
    '\nreturn {chaptersToEpisodes, compute, sources, instanceMeta, image:()=>new ArrayBuffer(12)}})()', scope)
  async function send(message) {
    reply = undefined
    await scope.onmessage({data:{id:1,...message}})
    assert.equal(reply?.ok, true, reply?.error)
    return reply
  }
  return {...api, send, live:()=>live}
}

test('有序和分组目录保持原顺序与稳定 ID，拒绝重复及混合格式', () => {
  const rt = runtime()
  const parse = value => structuredClone(rt.chaptersToEpisodes(value))
  const rows = [{id:'20',title:'开篇'},{id:'3',title:'续篇'}]
  assert.deepEqual(parse(rows),rows)
  assert.deepEqual(parse([{title:'正篇',chapters:rows},{title:'番外',chapters:[rows[0]]}]),
    [...rows.map(x=>({...x,group:'正篇'})), {...rows[0],group:'番外'}])
  assert.deepEqual(parse({a:'开篇',b:'续篇'}),[{id:'a',title:'开篇'},{id:'b',title:'续篇'}])
  assert.deepEqual(parse({卷:{a:'第一章'}}),[{id:'a',title:'第一章',group:'卷'}])
  for(const bad of [[rows[0],rows[0]], [rows[0],{title:'组',chapters:[]}],
    [{id:'',title:'空'}], [{title:'组',chapters:[]},{title:'组',chapters:[]}]]) {
    assert.throws(()=>parse(bad), /有序目录/)
  }
})

test('源初始化前恢复有效设置，区分无分章与空目录，并兼容副标题和图片构造函数', async () => {
  const rt = runtime()
  const script = `class Demo extends ComicSource {
    key = 'demo'
    name = 'Demo'
    settings = {
      q:{title:'Quality',type:'select',default:'low',options:[{value:'low',text:'Low'},{value:'high',text:'High'}]},
      mode:{type:'switch',default:true}, secret:{type:'input'}
    }
    translation = {zh_CN:{Quality:'画质'}}
    init() { this.quality = this.loadSetting('q') }
    comic = {
      loadInfo: id => new ComicDetails({title:this.quality, subTitle:'副标题', chapters:id==='one'?null:[]}),
      loadEp: (id,ep) => ({images:ep===null?['full']:[]}),
      onImageLoad: () => new ImageLoadingConfig({method:'POST', data:'payload', headers:{X:'yes'}})
    }
  }`
  const res = await rt.send({cmd:'load', sources:[{key:'configured',script,settings:{q:'high',mode:false,secret:'ignore'}}]})
  assert.deepEqual(res.failed, [])
  assert.deepEqual(res.loaded[0].settings.map(s=>[s.title,s.value]),[['画质','high'],['mode',false]])
  const call = async (method,...args) => (await rt.send({cmd:'call',sourceKey:'demo',method,args})).result
  const info = await call('loadComicDetails','one')
  assert.equal(info.title,'high')
  assert.equal(info.subtitle,'副标题')
  assert.equal(info.subTitle,'副标题')
  const [ep] = (await call('loadEpisodes','one')).episodes
  assert.equal(ep.single,true)
  assert.deepEqual(await call('loadImages','one',ep.single?null:ep.id),{images:['full']})
  assert.deepEqual((await call('loadEpisodes','empty')).episodes,[])
  const net = rt.instanceMeta.get(rt.sources.get('demo')).net
  let request
  net.network.fetchBytes = async (method,url,headers,data) => {
    request = [method,url,headers.X,data]
    return {status:200,body:rt.image()}
  }
  const image = await call('__loadImage','https://example.org/image','one',null,false)
  assert.equal(image.buffer.byteLength,12)
  assert.deepEqual(request,['POST','https://example.org/image','yes','payload'])
})

test('compute 使用独立线程，无法直接联网或引用源上下文，拒绝异步计算并回收任务',async()=>{
  const rt=runtime()
  assert.equal(await rt.compute('(a,b)=>a+b',2,3),5)
  assert.deepEqual(await rt.compute('()=>[typeof fetch,typeof Worker,typeof ComicSource]'),
    ['undefined','undefined','undefined'])
  await assert.rejects(rt.compute('async()=>42'),/同步计算/)
  await assert.rejects(rt.compute(()=>42),/函数字符串/)
  assert.equal(rt.live(),0)
})

test('本机偏好按配置标识隔离，保留 false，过滤无效值，兼容损坏存储',()=>{
  const source=file('web/src/lib/comicWorker.ts')
  const js=ts.transpile(source.slice(source.indexOf('const settingsKey'),source.indexOf('export interface Comic {'))+
    '\nexport {readSourceSettings}',{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS})
  const saved = new Map(), api={}
  vm.runInNewContext(js,{exports:api,localStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)}})
  api.saveSourceSettings({key:'source',configuredKey:'a',settings:[
    {key:'compact',value:false,options:[{value:false}]},{key:'invalid',value:'other',options:[]}]})
  assert.deepEqual(structuredClone(api.readSourceSettings('a')),{compact:false})
  assert.deepEqual(structuredClone(api.readSourceSettings('source')),{})
  saved.set([...saved.keys()][0],'{')
  assert.deepEqual(structuredClone(api.readSourceSettings('a')),{})
})

test('缩略图处理失败切换线路，备用 GET 不带 POST 内容，不执行正文重排', async()=>{
  const rt = runtime()
  const script = `class Covers extends ComicSource {
    key = 'cover'
    comic = {
      onThumbnailLoad: () => ({
        method:'POST', data:'body',
        onResponse() { throw Error('invalid') },
        modifyImage:'throw Error("unexpected")',
        onLoadFailed: async () => ({url:'backup'})
      })
    }
  }`
  await rt.send({cmd:'load', sources:[{key:'cover',script}]})
  const requests = []
  const src = rt.sources.get('cover')
  rt.instanceMeta.get(src).net.network.fetchBytes = async (method,url,headers,body) => {
    requests.push([method,url,body])
    return {status:200,body:rt.image()}
  }
  const res = await rt.send({cmd:'call',sourceKey:'cover',method:'__loadImage',args:['original','c',null,true]})
  assert.equal(res.result.buffer.byteLength,12)
  assert.deepEqual(requests,[['POST','original','body'],['GET','backup',undefined]])
})

test('初始化可读取登录标志，Cookie 源不会得到 Token 占位符，重载清除状态', async () => {
  const rt = runtime()
  const script = `class Source extends ComicSource {
    key = 'demo'
    init() { this.initial = this.isLogged }
  }`
  for (const config of [{hasToken:true}, {hasCookie:true}, {}]) {
    const response = await rt.send({cmd:'load',sources:[{script,key:'demo',...config}]})
    assert.deepEqual(response.failed, [])
    const source = rt.sources.get('demo')
    assert.equal(source.initial, !!(config.hasCookie || config.hasToken))
    assert.equal(source.loadData('token'),config.hasToken ? '__MOE_SRC_TOKEN__' : null)
    assert.equal(source.loadData('cookie'),null)
  }
})

test('图片 AES-CFB 分段反馈兼容标准实现，支持不完整尾段', async () => {
  const {createCipheriv} = await import('node:crypto')
  const rt = runtime()
  const script = `class Source extends ComicSource {
    key = 'demo'
    convert = Convert
  }`
  await rt.send({cmd:'load', sources:[{key:'demo',script}]})
  const api = rt.sources.get('demo').convert
  const key = Buffer.alloc(16,3), iv = Buffer.alloc(16,9)
  const plain = Buffer.from('Test image payload that ends with a partial segment')
  for (const [name, step] of [['aes-128-cfb8',1],['aes-128-cfb',16]]) {
    const cipher = createCipheriv(name,key,iv)
    const encrypted = Buffer.concat([cipher.update(plain),cipher.final()])
    assert.deepEqual(Buffer.from(api.decryptAesCfb(encrypted,key,iv,step)),plain)
    assert.deepEqual(Buffer.from(api.encryptAesCfb(plain,key,iv,step)),encrypted)
  }
  assert.throws(()=>api.decryptAesCfb(plain,key,iv,-1),/AES-CFB/)
})

test('分类树兼容搜索跳转、动态分区、旧式分组和榜单游标', async () => {
  const rt = runtime()
  const script = `class Demo extends ComicSource {
    key = 'demo'
    category = {enableRankingPage:true, parts:[
      {type:'dynamic',loader(){ throw Error('unavailable') }},
      {type:'dynamic',loader(){ return [{label:'作者',target:{page:'search',attributes:{text:'author:A',options:['a']}}}] }},
      {itemType:'search',categories:['关键词']},
      {itemType:'category',categories:['冒险'],groupParam:'group'},
      {type:'random',randomNumber:1,categories:['a','b'],categoryParams:['1','2']}
    ]}
    categoryComics = {
      ranking:{options:['*week-本周','month-本月'],loadWithNext(option,next){
        return {comics:[{id:option + (next ?? '1')}],next:next ? null : '2'}
      }},
      async optionLoader(category,param) {
        return [{label:'排序',options:['old-旧','*new-新'],showWhen:[category]},
          {label:'隐藏',options:['a-A'],notShowWhen:[category]}]
      },
      load(category,param,options,page) {return {comics:[{id:[category,param,...options,page].join('/')}],maxPage:3}}
    }
  }`
  await rt.send({cmd:'load',sources:[{key:'demo',script}]})
  const call = async (method,...args) => (await rt.send({cmd:'call',sourceKey:'demo',method,args})).result
  const {parts} = await call('__categoryParts')
  assert.equal(parts.length,5)
  assert.deepEqual(parts[0].items[0],{kind:'search',label:'作者',category:'author:A',param:null,options:['a']})
  assert.equal(parts[1].items[0].kind,'search')
  assert.equal(parts[2].items[0].param,'group')
  assert.equal(parts[3].items.length,1)
  assert.equal(parts[3].items[0].param,parts[3].items[0].label === 'a' ? '1':'2')
  assert.equal(parts[4].items[0].param,'week')
  assert.equal((await call('__ranking','week',1)).maxPage,null)
  assert.equal((await call('__ranking','month',1)).comics[0].id,'month1')
  assert.deepEqual(await call('__ranking','week',2),{comics:[{id:'week2'}],maxPage:2})
  const filters = await call('__categoryOptions','冒险','group')
  assert.equal(filters.length,1)
  assert.equal(filters[0].value,'new')
  assert.equal((await call('__categoryComics','冒险','group',1)).comics[0].id,'冒险/group/new/1')
  assert.equal((await call('__categoryComics','冒险','group',2,['old'])).comics[0].id,'冒险/group/old/2')
})

test('搜索保留多选数组和下拉空值，单页发现分区不重复翻页', async () => {
  const rt = runtime()
  const script = `class Demo extends ComicSource {
    key='demo'
    search={optionList:[
      {type:'multi-select',options:['a-A','b-B'],default:['b','a']},
      {type:'dropdown',options:['a-A']},
      {type:'select',options:['a-A','b-B'],default:'b'}
    ],load(keyword,filters){return {comics:[{id:keyword,filters}]}}}
    explore=[{type:'singlePageWithMultiPart',load(){return {推荐:[{id:'1'}]}}}]
    categoryComics={ranking:{load(option,page){return {comics:[{id:option+page}],maxPage:4}}}}
  }`
  await rt.send({cmd:'load',sources:[{key:'demo',script}]})
  const call = async (method,...args) => (await rt.send({cmd:'call',sourceKey:'demo',method,args})).result
  assert.deepEqual((await call('search','a',[],1)).comics[0].filters,['["b","a"]',null,'b'])
  assert.deepEqual((await call('search','b',['override'],1)).comics[0].filters,['override'])
  assert.equal((await call('__loadExplore',0,1)).maxPage,1)
  assert.equal((await call('__ranking','week',2)).comics[0].id,'week2')
})

test('浏览入口按目标派发请求，响应式搜索选项可以传给 Worker', async () => {
  const {reactive} = await import('vue')
  const source = file('web/src/views/ComicView.vue')
  const code = source.slice(source.indexOf('function categoryRequest('),source.indexOf('const curCat ='))
  const request = vm.runInNewContext(ts.transpile(code,{target:ts.ScriptTarget.ES2022})+';categoryRequest')
  const send = item => structuredClone(request(reactive(item),2,['new']))
  assert.deepEqual(send({kind:'search',category:'kw',options:['a',null]}),['search',['kw',['a',null],2]])
  assert.deepEqual(send({kind:'ranking',param:'week'}),['__ranking',['week',2]])
  assert.deepEqual(send({category:'__explore',param:'1'}),['__loadExplore',[1,2]])
  assert.deepEqual(send({category:'genre',param:'hero'}),['__categoryComics',['genre','hero',2,['new']]])
})

test('标签跳转保留命名空间、指定参数和旧版动作，拒绝外部跳转', async () => {
  const rt = runtime()
  const script = `class Demo extends ComicSource {
    key='demo'
    comic={
      prefix:'author:',
      onClickTag(ns,tag) {
        if(ns==='author')return {page:'search',attributes:{text:this.prefix+tag,options:['a',null]}}
        if(ns==='分类')return {page:'category',attributes:{category:tag,param:'new'}}
        if(ns==='old')return {action:'category',keyword:tag,param:'1'}
        if(ns==='unsupported')return {page:'url',attributes:{text:'https://example.org'}}
        return null
      }
    }
    search={optionList:[
      {label:'范围',type:'select',options:['*all-全部','only-限定']},
      {type:'multi-select',options:['*a-A','*b-B']},
      {type:'dropdown',options:['x-X']}
    ]}
  }`
  await rt.send({cmd:'load',sources:[{key:'demo',script}]})
  const call = async (method,...args) => (await rt.send({cmd:'call',sourceKey:'demo',method,args})).result
  const tag = ns => call('__tagTarget',ns,'A')
  assert.deepEqual(await tag('author'),{kind:'search',label:'A',category:'author:A',param:null,options:['a',null]})
  assert.deepEqual(await tag('分类'),{label:'A',category:'A',param:'new'})
  assert.equal((await tag('old')).param,'1')
  assert.equal(await tag('unsupported'),null)
  assert.equal(await tag('none'),null)
  delete rt.sources.get('demo').comic.onClickTag
  assert.deepEqual(await tag('genre'),{kind:'search',label:'A',category:'A',param:null,options:[]})
  const groups = await call('__searchOptions')
  assert.deepEqual(groups.map(g=>[g.type,g.value]),[['select','all'],['multi-select','["a","b"]'],['dropdown',null]])
})

test('详情保留标签分组与旧数组，相关推荐排除自身、重复及缺失 ID 的项目', () => {
  const view=file('web/src/views/ComicView.vue')
  const code=view.slice(view.indexOf('function groupedTags'),view.indexOf('interface TagResults'))
  const {groupedTags,relatedComics}=vm.runInNewContext(ts.transpile(code,{target:ts.ScriptTarget.ES2022})+
    ';({groupedTags,relatedComics})',{computed:()=>null})
  assert.deepEqual(structuredClone(groupedTags({author:['A','A'],题材:['B',null],empty:[]})),[
    {namespace:'author',title:'作者',labels:['A']},{namespace:'题材',title:'题材',labels:['B']}])
  assert.deepEqual(structuredClone(groupedTags(['A','B']))[0].labels,['A','B'])
  assert.deepEqual(relatedComics([{id:'a'},null,{}, {id:'b'},{id:'b'}],'a'),[{id:'b'}])
})

test('详情返回恢复书目、标签和目录位置，再返回恢复原列表', async () => {
  const view=file('web/src/views/ComicView.vue')
  const code=view.slice(view.indexOf('function detailPosition'),view.indexOf('let openToken'))+
    view.slice(view.indexOf('function backHome()'),view.indexOf('// 正文页收起'))
  const state = {stage:{value:'detail'},fromStage:{value:'results'},curComic:{},detail:{},episodes:{},
    tagResults:{},err:{},images:{},stopContentRequests(){},closeTags(){state.tagResults.value=null},
    nextTick:fn=>Promise.resolve().then(fn),document:{querySelector:()=>list},window:{scrollTo:({top})=>offset=top}}
  let offset=0
  const list={scrollTop:0}
  const back=vm.runInNewContext(ts.transpile(code,{target:ts.ScriptTarget.ES2022})+
    ';beforeDetail={top:345,chapters:0};historyStack.push({ctx:{comicId:"A"},info:{title:"A"},chapters:[{}],tags:{page:2},position:{top:800,chapters:56}});backHome',state)
  back()
  await Promise.resolve()
  assert.equal(state.detail.value.title,'A')
  assert.equal(state.tagResults.value.page,2)
  assert.equal(offset,800)
  assert.equal(list.scrollTop,56)
  back()
  await Promise.resolve()
  assert.equal(state.stage.value,'results')
  assert.equal(offset,345)
})
