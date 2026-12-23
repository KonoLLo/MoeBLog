import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { chapterDirectory, chapterGroupPages } from '../web/src/lib/comicChapterDirectory.ts'

import { comicMapTagEntries } from '../web/src/lib/comicMapTags.ts'
import { digestBytes, hmacBytes } from '../public/vendor/venera-digest-4.2.0.js'

const file = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
const worker = file('public/workers/venera-worker.js').replace(/^import .*$/gm, '')
const compute = file('public/workers/venera-compute.js')

function runtime(fetch = assert.fail, extras = {}) {
  let reply, live = 0
  const messages = []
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
    TextDecoder, TextEncoder, URL, AbortController, AbortSignal, DOMException, ArrayBuffer, setTimeout, clearTimeout, Worker:Task, digestBytes, hmacBytes,
    navigator:{language:'zh-CN'}, location:new URL('https://example.org/workers/venera-worker.js?v=1'),
    ...extras, fetch, postMessage:value => { reply=structuredClone(value); messages.push(reply) },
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
  return {...api, send, dispatch: data => scope.onmessage({data}), messages, live:()=>live}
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

test('章节字典按原版保留安全数字和布尔标题、稳定原ID；坏标签不执行转换或 getter', () => {
  const rt=runtime()
  const parse=value=>structuredClone(rt.chaptersToEpisodes(value))
  assert.deepEqual(parse({'0001':0,'0002':2.5,'90071992547409931':-3}),
    [{id:'0001',title:'0'},{id:'0002',title:'2.5'},{id:'90071992547409931',title:'-3'}])
  assert.deepEqual(parse({'a':'文字','b':false,'c':true,'d':4}),
    [{id:'a',title:'文字'},{id:'b',title:'false'},{id:'c',title:'true'},{id:'d',title:'4'}])
  assert.deepEqual(parse(new Map([['0002',2],['0001',0]])),[{id:'0002',title:'2'},{id:'0001',title:'0'}])
  assert.deepEqual(parse(new Map([['卷',new Map([['e1','第一话'],['e2',2]])]])),
    [{id:'e1',title:'第一话',group:'卷'},{id:'e2',title:'2',group:'卷'}])
  assert.deepEqual(parse(null),[]);assert.deepEqual(parse({}),[]);assert.deepEqual(parse([]),[])
  let touched=0
  const getter={get chapter(){touched++;return 1}},nested={v:{get title(){touched++;return 2}}},object={a:{b:{toString(){touched++;return 'bad'}}}}
  for(const bad of [{a:NaN},{a:Infinity},{a:-Infinity},{a:1n},{a:undefined},{a:null},{a:()=>1},{a:[1,2]},
    {a:new Date()}, {a:{b:{}}},getter,nested,object,{a:{toString(){touched++;return 'bad'}}},new Map([[2,1]]),false,0]){
    assert.throws(()=>parse(bad),/章节字典/)
  }
  assert.equal(touched,0)
  const map=new Map([['zero',0]])
  Object.defineProperty(map,'entries',{get(){touched++;throw Error('no')}})
  assert.deepEqual(parse(map),[{id:'zero',title:'0'}]);assert.equal(touched,0)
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
      loadEp: (id,ep) => id==='mixed' ? {pages:[{url:' //example.org/a '},{src:'b'},{imageUrl:'c'},null,'']} : ({images:ep===null?['full']:[]}),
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
  assert.deepEqual(await call('loadImages','mixed',5),{images:['https://example.org/a','b','c']})
  assert.deepEqual((await call('loadEpisodes','empty')).episodes,[])
  const net = rt.instanceMeta.get(rt.sources.get('demo')).net
  let request
  net.fetchImage = async (method,url,headers,data) => {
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

test('书源选项由后台下发，旧本机配置不再覆盖，关闭开关与非法选项分别处理',async()=>{
  const rt=runtime()
  const script=`class Options extends ComicSource {
    key='opts'
    name='opts'
    settings={enabled:{type:'switch',default:true},route:{type:'select',default:1,options:[{value:1},{value:2}]}}
  }`
  const res=await rt.send({cmd:'load',sources:[{key:'a',script,settings:{enabled:false,route:99}}]})
  assert.deepEqual(res.loaded[0].settings.map(x=>x.value),[false,1])
  assert.doesNotMatch(file('web/src/lib/comicWorker.ts'),/saveSourceSettings|readSourceSettings/)
  assert.doesNotMatch(file('web/src/views/ComicView.vue'),/书源设置与搜索选项/)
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
  rt.instanceMeta.get(src).net.fetchImage = async (method,url,headers,body) => {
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

test('普通静态现代分类仅接收有限自有预设，动态、未知字段、凭据源及getter不扩展',async()=>{
  const rt=runtime()
  const script="class Demo extends ComicSource { key='demo'; reads=0; category={parts:["
  const full=script+"{name:'Static',type:'fixed',categories:["+
    "{label:'valid',target:{page:'category',attributes:{category:'C',param:'p',options:['new','']}}},"+
    "{label:'old',target:'category:C@p'},"+
    "{label:'cross',target:{sourceKey:'other',page:'category',attributes:{category:'C',options:['new']}}},"+
    "{label:'unknown',target:{page:'category',attributes:{category:'C',options:['new'],extra:true}}},"+
    "{label:'url',target:{page:'category',attributes:{category:'C',options:['https://bad.invalid']}}},"+
    "{label:'getter',target:{page:'category',attributes:{category:'C',get options(){throw Error('never')}}}},"+
    "{label:'array-getter',target:{page:'category',attributes:{category:'C',options:Object.defineProperty([],0,{get(){throw Error('never')}})}}},"+
    "{label:'huge',target:{page:'category',attributes:{category:'C',options:Array(33).fill('x')}}}]},"+
    "{name:'Dynamic',type:'dynamic',loader:()=>{this.reads++;return [{label:'dyn',target:{page:'category',attributes:{category:'C',options:['new']}}}]}}]}}"
  const load=async flags=>{
    await rt.send({cmd:'load',sources:[{key:'demo',script:full,...flags}]})
    const result=(await rt.send({cmd:'call',sourceKey:'demo',method:'__categoryParts'})).result
    assert.equal(rt.sources.get('demo').reads,1,'existing dynamic loader invoked exactly once')
    return Object.fromEntries(result.parts.flatMap(p=>p.items).map(i=>[i.label,i.categoryPreset]))
  }
  const presets=await load({publicCategoryPresets:true,hasToken:false,hasCookie:false})
  assert.deepEqual(presets.valid,{values:['new','']})
  for(const name of ['cross','unknown','url','getter','array-getter','huge'])assert.deepEqual(presets[name],{invalid:true})
  assert.equal(presets.old,undefined);assert.equal(presets.dyn,undefined)
  for(const flags of [{},{publicCategoryPresets:true},{publicCategoryPresets:true,hasToken:true,hasCookie:false},{publicCategoryPresets:true,hasToken:false,hasCookie:true}]){
    assert.ok(Object.values(await load(flags)).every(v=>v===undefined))
  }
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
    ';({groupedTags,relatedComics})',{computed:()=>null,comicMapTagEntries})
  assert.deepEqual(structuredClone(groupedTags({author:['A','A'],题材:['B',null],empty:[]})),[
    {namespace:'author',title:'作者',labels:['A']},{namespace:'题材',title:'题材',labels:['B']}])
  assert.deepEqual(structuredClone(groupedTags(['A','B']))[0].labels,['A','B'])
  assert.deepEqual(structuredClone(groupedTags(new Map([['author',['A','A']],['genre',['B']]]))),[{namespace:'author',title:'作者',labels:['A']},{namespace:'genre',title:'题材',labels:['B']}])
  assert.equal(groupedTags(new Map([['__proto__',['text']]]))[0].title,'__proto__')
  assert.deepEqual(relatedComics([{id:'a'},null,{}, {id:'b'},{id:'b'}],'a'),[{id:'b'}])
})

test('详情返回恢复书目、标签和目录位置，再返回恢复原列表', async () => {
  const view=file('web/src/views/ComicView.vue')
  const code=view.slice(view.indexOf('function detailPosition'),view.indexOf('let openToken'))+
    view.slice(view.indexOf('function backHome()'),view.indexOf('// 正文页收起'))
  const state = {chapterPage:{value:1},chapterGroup:{value:0},stage:{value:'detail'},fromStage:{value:'results'},curComic:{},detail:{},episodes:{value:[]},
    directory:{get value(){return chapterDirectory(state.episodes.value)}},
    chapterPages:{get value(){return chapterGroupPages(state.directory.value,state.chapterGroup.value,18)}},
    tagResults:{},err:{},images:{},stopContentRequests(){},closeTags(){state.tagResults.value=null},
    nextTick:fn=>Promise.resolve().then(fn),document:{querySelector:()=>list},window:{scrollTo:({top})=>offset=top}}
  let offset=0
  const list={scrollTop:0}
  const back=vm.runInNewContext(ts.transpile(code,{target:ts.ScriptTarget.ES2022})+
    ';beforeDetail={top:345,group:0,page:1,chapters:0};historyStack.push({ctx:{comicId:"A"},info:{title:"A"},chapters:[{group:"A"},...Array.from({length:40},(_,i)=>({group:"B",id:String(i)}))],tags:{page:2},position:{top:800,chapters:56,group:1,page:3}});backHome',state)
  back()
  await Promise.resolve()
  assert.equal(state.detail.value.title,'A')
  assert.equal(state.tagResults.value.page,2)
  assert.equal(offset,800)
  assert.equal(list.scrollTop,56)
  assert.equal(state.chapterGroup.value,1)
  assert.equal(state.chapterPage.value,3)
  back()
  await Promise.resolve()
  assert.equal(state.stage.value,'results')
  assert.equal(offset,345)
})

test('GET/POST 通过原代理保留方法和正文，其他方法不得签名或发送', async () => {
  const requests = []
  const rt = runtime(async (url, init) => {
    requests.push([url, init])
    if (url === '/api/comic/sign') return new Response(JSON.stringify({key:'fake',ttl:600}))
    return new Response('ok')
  })
  await rt.send({cmd:'load',sources:[{key:'demo',script:`class Demo extends ComicSource {
    network = Network
    globalFetch = fetch
  }`}]})
  const source = rt.sources.get('demo')
  const url = 'https://example.org/resource'
  for (const method of ['PUT','PATCH','DELETE','HEAD','OPTIONS','']) {
    await assert.rejects(source.network.sendRequest(method,url,{},'body'), /不支持请求方法/)
    await assert.rejects(source.globalFetch(url,{method}), /不支持请求方法/)
  }
  await assert.rejects(source.network.sendRequest('GET',url,{},'body'), /GET 请求不支持/)
  assert.equal(requests.length,0)
  assert.equal((await source.network.sendRequest('get',url,{})).body,'ok')
  assert.equal((await source.network.post(url,{}, {hello:'world'})).body,'ok')
  assert.equal(requests[0][0],'/api/comic/sign')
  assert.deepEqual(requests.slice(1).map(([,i]) => [i.method,i.body]),[['GET',undefined],['POST','{"hello":"world"}']])
})

test('加载仅发布成功源，重复标识不覆盖，最低版本和旧源回退保持稳定', async () => {
  const rt = runtime()
  const script = fields => `class Demo extends ComicSource { ${fields} }`
  await rt.send({cmd:'load',sources:[{key:'previous',script:script('')}]})
  const result = await rt.send({cmd:'load',sources:[
    {key:'one',script:script("key='same'; minAppVersion='1.6.0'; version='1.2'; name='first'")},
    {key:'duplicate',script:script("key='same'; name='second'")},
    {key:'bad',script:script("init(){throw Error('init failed')}")},
    {key:'future',script:script("minAppVersion='1.10.0'")},
    {key:'invalid',script:script("minAppVersion='nope'")},
    {key:'rename',script:script("init(){this.key='mutated'}")},
    {key:'legacy',script:script('')},
    {key:'legacy',script:script("key='other'")},
  ]})
  assert.deepEqual(result.loaded.map(x=>[x.configuredKey,x.key]),[['one','same'],['legacy','legacy']])
  assert.deepEqual(result.failed.map(x=>x.key),['duplicate','bad','future','invalid','rename','legacy'])
  assert.deepEqual([...rt.sources.keys()],['same','legacy'])
  assert.equal(rt.sources.get('same').name,'first')
  assert.match(result.failed[2].error,/1.10.0/)
  await rt.send({cmd:'load',sources:[]})
  assert.equal(rt.sources.size,0)
})

test('首源渐进加载、取消及重叠重载不发布过时或初始化失败的源', async () => {
  const rt = runtime()
  const simple = 'class Demo extends ComicSource {}'
  const slow = 'class Demo extends ComicSource { async init(){await new Promise(r=>setTimeout(r,40))} }'
  const previous = rt.dispatch({id:20,cmd:'load',progress:true,sources:[
    {key:'ready',script:simple},{key:'slow',script:slow},
  ]})
  await new Promise(setImmediate)
  assert.deepEqual([...rt.sources.keys()],['ready'])
  assert.equal(rt.messages.find(x=>x.id===20)?.progress?.key,'ready')
  await rt.dispatch({id:21,cmd:'cancel',targetId:20})
  assert.equal(rt.sources.size,0)
  await previous
  assert.equal(rt.sources.size,0)
  const obsolete = rt.dispatch({id:22,cmd:'load',sources:[{key:'obsolete',script:slow}]})
  await rt.dispatch({id:23,cmd:'load',sources:[{key:'current',script:simple}]})
  await obsolete
  assert.deepEqual([...rt.sources.keys()],['current'])
  assert.match(rt.messages.find(x=>x.id===22).error,/新配置替换/)
})

test('重载前在途的详情不能污染新源的详情缓存', async () => {
  const rt = runtime()
  const old = "class Demo extends ComicSource { comic={loadInfo:async()=>{await new Promise(r=>setTimeout(r,40));return {title:'old'}}} }"
  const fresh = "class Demo extends ComicSource { comic={loadInfo:()=>({title:'new'})} }"
  await rt.send({cmd:'load',sources:[{key:'demo',script:old}]})
  const call = rt.dispatch({id:31,cmd:'call',sourceKey:'demo',method:'loadComicDetails',args:['same']})
  await rt.send({cmd:'load',sources:[{key:'demo',script:fresh}]})
  await call
  const result=await rt.send({cmd:'call',sourceKey:'demo',method:'loadComicDetails',args:['same']})
  assert.equal(result.result.title,'new')
})

test('后台单独登录不发布禁用源，也不把配置 key 当成其他源的脚本 key', async () => {
  const rt = runtime()
  const reader = "class Demo extends ComicSource { key='configured'; account={login(){throw Error('wrong source')}} }"
  const admin = "class Demo extends ComicSource { key='admin'; account={login(){return true}} }"
  await rt.send({cmd:'load',sources:[{key:'other',script:reader}]})
  const login=await rt.send({cmd:'login',sourceKey:'configured',script:admin,account:'fixture',password:'fixture'})
  assert.equal(login.savedToken,false)
  assert.deepEqual([...rt.sources.keys()],['configured'])
  await rt.dispatch({id:41,cmd:'login',sourceKey:'configured',account:'fixture',password:'fixture'})
  assert.match(rt.messages.find(x=>x.id===41).error,/书源未加载/)
})

test('Venera 同步摘要及 HMAC：标准字节向量、空输入、不完整视图和算法错误', async () => {
  const {createHash,createHmac} = await import('node:crypto')
  const rt = runtime()
  const script = `class Demo extends ComicSource {
    convert=Convert
    comic={loadInfo:()=>new ComicDetails({
      title:Convert.hexEncode(Convert.sha256(Convert.encodeUtf8('abc'))),
      subTitle:Convert.hmacString(Convert.encodeUtf8('key'),Convert.encodeUtf8('hello'),'md5')
    })}
  }`
  await rt.send({cmd:'load',sources:[{key:'digest',script}]})
  const details=(await rt.send({cmd:'call',sourceKey:'digest',method:'loadComicDetails',args:['fixture']})).result
  assert.equal(details.title,'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.equal(details.subTitle,createHmac('md5','key').update('hello').digest('hex'))
  const api=rt.sources.get('digest').convert
  const text=new TextEncoder().encode('hello，世界')
  const byteView=Uint8Array.of(99,0,1,2,255,4,98).subarray(1,6)
  const inputs=[new Uint8Array(),text,byteView,Uint8Array.from({length:129},(_,i)=>i)]
  const keys=[new Uint8Array(),new TextEncoder().encode('test key'),Uint8Array.from({length:150},(_,i)=>i)]
  const hex = bytes => Buffer.from(bytes).toString('hex')
  for (const hash of ['md5','sha1','sha256','sha512']) {
    for (const bytes of inputs) {
      const result=api[hash](bytes)
      assert.equal(Object.prototype.toString.call(result),'[object ArrayBuffer]')
      assert.equal(typeof result.then,'undefined')
      assert.equal(hex(result),createHash(hash).update(bytes).digest('hex'))
      for (const key of keys) {
        const expected=createHmac(hash,key).update(bytes).digest('hex')
        assert.equal(hex(api.hmac(key,bytes,hash)),expected)
        assert.equal(api.hmacString(key,bytes,hash),expected)
      }
    }
  }
  assert.equal(api.hmacString('key','value','SHA-256'),createHmac('sha256','key').update('value').digest('hex'))
  for (const hash of ['sha3','constructor','__proto__',undefined]) {
    assert.throws(()=>api.hmac('key','value',hash),/不支持的 HMAC/)
  }
})

test('同一源等待中的调用不能被其他调用的 Referer / 取消信号覆盖，不同源仍可并发', async () => {
  let release
  const gate=new Promise(r=>release=r)
  const signed=[]
  const rt=runtime(async (url,init)=>{
    if (url==='/api/comic/sign') {
      const data=JSON.parse(init.body)
      signed.push(data)
      return new Response(JSON.stringify({key:'fake',ttl:600}))
    }
    assert.equal(init.signal?.aborted,false)
    return new Response('ok')
  },{gate})
  const script=`class Demo extends ComicSource {
    comic={loadInfo:async id=>{
      if(id==='first')await gate
      const r=await Network.get('https://example.org/'+id)
      return {title:r.body}
    }}
  }`
  await rt.send({cmd:'load',sources:[{key:'a',script},{key:'b',script}]})
  const first=rt.dispatch({id:50,cmd:'call',sourceKey:'a',method:'loadComicDetails',args:['first'],referer:'https://example.org/first'})
  await new Promise(setImmediate)
  const canceled=rt.dispatch({id:51,cmd:'call',sourceKey:'a',method:'loadComicDetails',args:['canceled'],referer:'https://example.org/canceled'})
  await rt.dispatch({id:52,cmd:'cancel',targetId:51})
  await rt.dispatch({id:53,cmd:'call',sourceKey:'b',method:'loadComicDetails',args:['other'],referer:'https://example.org/other'})
  release()
  await Promise.all([first,canceled])
  assert.equal(rt.messages.find(x=>x.id===50)?.result?.title,'ok')
  assert.equal(rt.messages.find(x=>x.id===53)?.result?.title,'ok')
  assert.deepEqual(signed.map(x=>[x.sourceKey,x.referer]),[['b','https://example.org/other'],['a','https://example.org/first']])
  assert.equal(rt.messages.some(x=>x.id===51),false)
})


test('同源后台回调串行但图片原始网络并行，每张图片保持自己的 Referer', async () => {
  let releaseFirst, firstStarted
  const gate=new Promise(r=>releaseFirst=r), started=new Promise(r=>firstStarted=r)
  const signed=new Map(), imageRequests=[], hookRequests=[]
  const bytes=Uint8Array.of(137,80,78,71,13,10,26,10)
  const rt=runtime(async (url,init)=>{
    if (url==='/api/comic/sign') {
      const data=JSON.parse(init.body), key='k'+signed.size
      signed.set(key,data.referer)
      return new Response(JSON.stringify({key,ttl:600}))
    }
    const query=new URL(url,'https://local.example').searchParams
    const target=query.get('u')
    if(target.endsWith('/hook')) { hookRequests.push(signed.get(query.get('k'))); return new Response('ok') }
    imageRequests.push([target,signed.get(query.get('k'))])
    if(target.endsWith('/first')) { firstStarted(); await gate }
    assert.equal(init.signal?.aborted,false)
    return new Response(bytes,{headers:{'Content-Type':'image/png'}})
  })
  const script=`class Demo extends ComicSource {
    comic={onImageLoad:async url=>{
      await Network.get('https://example.org/hook')
      return {url,onResponse:async bytes=>{
        await Network.get('https://example.org/hook')
        return bytes
      }}
    }}
  }`
  await rt.send({cmd:'load',sources:[{key:'demo',script}]})
  const call=(id,target)=>rt.dispatch({id,cmd:'call',sourceKey:'demo',method:'__loadImage',args:['https://example.org/'+target,'c','e',false],referer:'https://example.org/ref-'+target})
  const first=call(60,'first')
  await started
  // The second image can finish while the first transfer is deliberately held.
  const second=call(61,'second')
  await Promise.race([second,new Promise((_,reject)=>setTimeout(()=>reject(new Error('图片网络被串行化')),500))])
  assert.equal(rt.messages.find(x=>x.id===61)?.result?.buffer.byteLength,8)
  releaseFirst()
  await first
  assert.equal(rt.messages.find(x=>x.id===60)?.result?.buffer.byteLength,8)
  assert.deepEqual(imageRequests,[['https://example.org/first','https://example.org/ref-first'],['https://example.org/second','https://example.org/ref-second']])
  assert.deepEqual(hookRequests,['https://example.org/ref-first','https://example.org/ref-second','https://example.org/ref-second','https://example.org/ref-first'])
})

test('请求结束及取消不遗留 Referer，不同 Referer 的同一详情缓存互不污染', async () => {
  const signed=new Map()
  const rt=runtime(async (url,init)=>{
    if (url==='/api/comic/sign') {
      const data=JSON.parse(init.body),key='k'+signed.size
      signed.set(key,data.referer)
      return new Response(JSON.stringify({key,ttl:600}))
    }
    const key=new URL(url,'https://local.example').searchParams.get('k')
    return new Response(signed.get(key))
  })
  const script="class Demo extends ComicSource { comic={loadInfo:async()=>({title:(await Network.get('https://example.org/info')).body})} }"
  await rt.send({cmd:'load',sources:[{key:'demo',script}]})
  const call=async referer=>(await rt.send({cmd:'call',sourceKey:'demo',method:'loadComicDetails',args:['same'],referer})).result.title
  assert.equal(await call('https://example.org/a'),'https://example.org/a')
  assert.equal(await call('https://example.org/b'),'https://example.org/b')
  assert.equal(await call(undefined),'')
})

test('不同源同名内存状态彼此隔离，取消的纯回调结果不发布亦不写入详情缓存', async () => {
  let release
  const gate=new Promise(r=>release=r)
  const rt=runtime(assert.fail,{gate})
  const script=`class Demo extends ComicSource {
    init(){this.saveData('count',0)}
    comic={loadInfo:async()=>{
      const count=this.loadData('count')+1
      this.saveData('count',count)
      if(count===1) await gate
      return {title:String(count)}
    }}
  }`
  await rt.send({cmd:'load',sources:[{key:'a',script},{key:'b',script}]})
  const first=rt.dispatch({id:70,cmd:'call',sourceKey:'a',method:'loadComicDetails',args:['same']})
  await new Promise(setImmediate)
  await rt.dispatch({id:71,cmd:'cancel',targetId:70})
  release()
  await first
  assert.equal(rt.messages.some(x=>x.id===70),false)
  const read=async sourceKey=>(await rt.send({cmd:'call',sourceKey,method:'loadComicDetails',args:['same']})).result.title
  assert.equal(await read('a'),'2')
  assert.equal(await read('b'),'1')
  await rt.send({cmd:'load',sources:[{key:'a',script}]})
  assert.equal(await read('a'),'1')
})


test('源自定义辅助方法和 APP 副本不覆盖其他源的兼容接口', async () => {
  const rt=runtime()
  const scriptA=`class Demo extends ComicSource {
    init(){Convert.sha256=()=>Convert.encodeUtf8('custom');APP.version='custom'}
    comic={loadInfo:()=>({title:APP.version,subtitle:Convert.decodeUtf8(Convert.sha256('abc'))})}
  }`
  const scriptB=`class Demo extends ComicSource {
    comic={loadInfo:()=>({title:APP.version,subtitle:Convert.hexEncode(Convert.sha256('abc'))})}
  }`
  await rt.send({cmd:'load',sources:[{key:'a',script:scriptA},{key:'b',script:scriptB}]})
  const call=async sourceKey=>(await rt.send({cmd:'call',sourceKey,method:'loadComicDetails',args:['same']})).result
  assert.deepEqual(await call('a'),{title:'custom',subtitle:'custom'})
  assert.deepEqual(await call('b'),{title:'1.6.0',subtitle:'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'})
})


test('取消当前网络请求能够中止源自定义子信号，释放队列供下一请求使用', async () => {
  let started
  const ready=new Promise(r=>started=r)
  let aborted=false
  let nextSignal
  const rt=runtime(async(url,init)=>{
    if(url==='/api/comic/sign')return new Response(JSON.stringify({key:'fixture'}))
    const target=new URL(url,'https://local.example').searchParams.get('u')
    if(target.endsWith('/stop'))return new Promise((_,reject)=>{
      init.signal.addEventListener('abort',()=>{
        aborted=true
        reject(new DOMException('Aborted','AbortError'))
      },{once:true})
      started()
    })
    nextSignal=init.signal
    return new Response('ok')
  })
  const script=`class Demo extends ComicSource {
    comic={loadInfo:async id=>{
      const sub=new AbortController()
      const result=await Network.sendRequest('GET','https://example.org/'+id,{},undefined,sub.signal)
      return {title:result.body}
    }}
  }`
  await rt.send({cmd:'load',sources:[{key:'demo',script}]})
  const canceled=rt.dispatch({id:80,cmd:'call',sourceKey:'demo',method:'loadComicDetails',args:['stop']})
  await ready
  await rt.dispatch({id:81,cmd:'cancel',targetId:80})
  await canceled
  assert.equal(aborted,true)
  assert.equal(rt.messages.some(x=>x.id===80),false)
  const next=await rt.send({cmd:'call',sourceKey:'demo',method:'loadComicDetails',args:['next']})
  assert.equal(next.result.title,'ok')
  assert.equal(nextSignal.aborted,false)
})


test('原版单页探索两种类型均无页码且末页不重复请求，mixed 从索引0开始', async () => {
  const rt=runtime()
  const script=`class Demo extends ComicSource {
    calls=[]
    explore=[
      {type:'singlePageWithMultiPart',load:(...args)=>{this.calls.push(args);return {'旧版':[{id:'a'}]}}},
      {type:'multiPartPage',load:(...args)=>{this.calls.push(args);return [{title:'新版',comics:[{id:'b'}]}]}},
      {type:'mixed',load:index=>{this.calls.push([index]);return {data:[[{id:'m'+index}]],maxPage:2}}},
      {type:'multiPageComicList',load:page=>{this.calls.push([page]);return {comics:[{id:'p'+page}],maxPage:2}}}
    ]
  }`
  await rt.send({cmd:'load',sources:[{key:'demo',script}]})
  const call=async(index,page)=>(await rt.send({cmd:'call',sourceKey:'demo',method:'__loadExplore',args:[index,page]})).result
  assert.equal((await call(0,1)).maxPage,1)
  assert.equal((await call(1,1)).maxPage,1)
  for(const index of [0,1])assert.deepEqual(await call(index,2),{parts:[],maxPage:1})
  assert.equal((await call(2,1)).parts[0].comics[0].id,'m0')
  assert.equal((await call(2,2)).parts[0].comics[0].id,'m1')
  assert.equal((await call(3,1)).comics[0].id,'p1')
  assert.deepEqual(structuredClone(rt.sources.get('demo').calls),[[],[],[0],[1],[1]])
})

test('原版缺省 chapters 和 null 同属无章节漫画，空目录仍为空且 loadEp 收到 null', async () => {
  const rt=runtime()
  const script=`class Demo extends ComicSource {
    comic={
      loadInfo:id=>id==='missing'?{id,title:'短篇'}:id==='null'?{id,title:'短篇',chapters:null}:id==='empty'?{id,title:'空目录',chapters:{}}:null,
      loadEp:(id,ep)=>({images:[ep===null?'https://example.org/full.png':'wrong']})
    }
  }`
  await rt.send({cmd:'load',sources:[{key:'demo',script}]})
  const call=async(method,...args)=>(await rt.send({cmd:'call',sourceKey:'demo',method,args})).result
  for(const id of ['missing','null']){
    const [episode]=(await call('loadEpisodes',id)).episodes
    assert.equal(episode.single,true)
    assert.equal((await call('loadImages',id,episode.single?null:episode.id)).images[0],'https://example.org/full.png')
  }
  assert.deepEqual((await call('loadEpisodes','empty')).episodes,[])
  assert.deepEqual((await call('loadEpisodes','invalid')).episodes,[])
})


test('原版旧分类关键字、命名空间搜索与动态分区支持本地分页，不识别外部跳转',async()=>{
  const rt=runtime()
  const script=`class Demo extends ComicSource {
    category={title:'分类',parts:[
      {name:'author',type:'fixed',categories:['A:B'],itemType:'search_with_namespace'},
      {name:'group',type:'fixed',categories:['G'],itemType:'category',groupParam:'group',categoryParams:['wrong']},
      {name:'dynamic',type:'dynamic',loader:async()=>[
        {label:'keyword',target:{page:'search',attributes:{keyword:'old'}}},
        {label:'legacy',target:'category:genre@all'},
        {label:'legacySearch',target:'search:author:A'},
        {label:'oldAction',target:{action:'category',keyword:'old',param:'p'}},
        {label:'external',target:{page:'url',attributes:{text:'https://example.org'}}}
      ]}
    ]}
  }`
  await rt.send({cmd:'load',sources:[{key:'demo',script}]})
  const result=(await rt.send({cmd:'call',sourceKey:'demo',method:'__categoryParts',args:[]})).result
  assert.deepEqual(result.parts[0].items,[{label:'A:B',category:'author:A:B',kind:'search',param:null}])
  assert.deepEqual(result.parts[1].items,[{label:'G',category:'G',param:'group'}])
  assert.deepEqual(result.parts[2].items.map(x=>[x.category,x.param,x.kind??'category']),[
    ['old',null,'search'],['genre','all','category'],['author:A',null,'search'],['old','p','category']
  ])
})

test('ordinary static neutral search metadata: complete allowed groups, no getters/coercion, hidden defaults and special/credential scope', async()=>{
  const rt=runtime()
  const valid="[{label:'Sort',options:['old-Oldest','*new-Newest']},{label:'Language',type:'multi-select',options:['*en-English','zh-Chinese']},{label:'Language',type:'dropdown',options:['ja-Japanese','ko-Korean']}]"
  const script=list=>`class Demo extends ComicSource {reads=0; search={optionList:${list},load:(key,options,page)=>({comics:[{id:JSON.stringify(options)}],maxPage:page})}}`
  const allowed={publicCategoryPresets:true,hasToken:false,hasCookie:false}
  const load=async(value,flags=allowed)=> (await rt.send({cmd:'load',sources:[{key:'demo',script:value,...flags}]})).loaded[0]
  const loaded=await load(script(valid))
  const normal=(await rt.send({cmd:'call',sourceKey:'demo',method:'__searchOptions'})).result
  assert.deepEqual(loaded.publicSearchOptions,normal)
  assert.deepEqual(normal.map(g=>g.value),['new','["en"]',null])
  assert.deepEqual((await rt.send({cmd:'call',sourceKey:'demo',method:'search',args:['q',['old','["zh"]','ja'],2]})).result,{comics:[{id:'["old","[\\"zh\\"]","ja"]'}],maxPage:2})
  for(const bad of [
    valid.replace('old-Oldest','0-Oldest'),
    valid.replace('old-Oldest','vip-Oldest'),
    valid.replace('old-Oldest','old-Adult'),
    valid.replace('old-Oldest','old-new'),
    valid.replace("label:'Sort'","label:'Access'"),
    valid.replace("label:'Sort'","label:'Sort',default:'secret'"),
    valid.replace("label:'Sort'","label:'Sort',get default(){throw Error('unread')}"),
    valid.replace("label:'Sort'","get label(){throw Error('unread')}"),
    valid.replace("'old-Oldest'","{toString(){throw Error('unread')}}"),
    valid.replace("label:'Sort'","label:'Sort',showWhen:['anything']"),
    valid.replace("'old-Oldest'",""),
  ]) {
    assert.equal((await load(script(bad))).publicSearchOptions,undefined,bad)
  }
  const getter=await load("class Demo extends ComicSource { reads=0; search={get optionList(){throw Error('must not inspect getter')},load(){return []}}}")
  assert.equal(getter.publicSearchOptions,undefined)
  for(const flags of [{},{publicCategoryPresets:true},{...allowed,hasToken:true},{...allowed,hasCookie:true}]){
    assert.equal((await load(script(valid),flags)).publicSearchOptions,undefined)
  }
  assert.equal((await load("class Demo extends ComicSource {get search(){throw Error('unread')}}")).publicSearchOptions,undefined)
})

test('actual v1.6.3 HTML alias spellings and empty sibling boundaries preserve old selectors; fetch statusText remains empty',async()=>{
  const { DOMParser }=await import('../public/vendor/linkedom-worker.js')
  const requests=[]
  const rt=runtime(async (url,init)=>{
    if(url==='/api/comic/sign')return new Response(JSON.stringify({key:'local'}))
    const target=new URL(url,'https://local.example').searchParams.get('u')
    requests.push([target,init.method])
    return new Response('{"id":"abi"}',{status:200,statusText:'Synthetic status',headers:{'Content-Type':'application/json'}})
  },{DOMParser})
  const script=`class Demo extends ComicSource {
    comic={loadInfo:async id=>{
      const d=new HtmlDocument('<section><p id="a">A<span>nested</span></p> text <!-- comment --><p id="b">B<b>bold</b></p> tail <p id="c">C</p></section>')
      const a=d.getElementById('a'),b=d.getElementById('b'),c=d.getElementById('c')
      const response=await fetch('https://example.org/abi')
      return {
        id,title:b.innerHTML,old:b.innerHtml,
        previous:b.previousElementSibling.text,next:b.nextElementSibling.text,
        oldPrevious:b.previousSibling.text,oldNext:b.nextSibling.text,
        empty:[a.previousElementSibling,a.previousSibling,c.nextElementSibling,c.nextSibling],
        child:b.children[0].text, nodeType:b.nodes[0].type,
        response:[response.status,response.ok,response.statusText,(await response.json()).id,await response.text()]
      }
    }}
  }`
  await rt.send({cmd:'load',sources:[{key:'demo',script}]})
  const result=(await rt.send({cmd:'call',sourceKey:'demo',method:'loadComicDetails',args:['abi']})).result
  assert.deepEqual(result,{id:'abi',title:'B<b>bold</b>',old:'B<b>bold</b>',previous:'Anested',next:'C',
    oldPrevious:'Anested',oldNext:'C',empty:[null,null,null,null],child:'bold',nodeType:'text',
    response:[200,true,'','abi','{"id":"abi"}']})
  assert.equal(requests.length,1)
  assert.equal(requests[0][0],'https://example.org/abi')
  assert.equal(requests[0][1]??'GET','GET')
})

test('an explicit failed image-config hook must not fall through to a raw image request; user can retry', async()=>{
  const requests=[]
  const rt=runtime(async(url,init)=>{
    requests.push(url)
    if(url==='/api/comic/sign')return new Response(JSON.stringify({key:'fixture'}))
    return new Response(Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,0]),{headers:{'Content-Type':'image/png'}})
  })
  const script=`class Demo extends ComicSource {
    calls=0;thumbCalls=0;
    comic={onImageLoad:()=>{if(++this.calls===1)throw Error('private-hook-detail');return {}},
      onThumbnailLoad:()=>{this.thumbCalls++;throw Error('private-thumbnail-detail')}}
  }`
  await rt.send({cmd:'load',sources:[{key:'demo',script}]})
  const call=(id,thumb=false)=>rt.dispatch({id,cmd:'call',sourceKey:'demo',method:'__loadImage',args:['https://example.org/ordinary.png','c','e',thumb]})
  await call(80)
  assert.deepEqual(rt.messages.find(x=>x.id===80),{id:80,ok:false,error:'图片加载配置失败，请点击重试。',errorCode:'IMAGE_CONFIG_FAILED'})
  assert.equal(requests.length,0,'failed config never requests original image')
  await call(81,true)
  assert.deepEqual(rt.messages.find(x=>x.id===81),{id:81,ok:false,error:'图片加载配置失败，请点击重试。',errorCode:'IMAGE_CONFIG_FAILED'})
  assert.equal(requests.length,0)
  assert.equal(rt.sources.get('demo').calls,1,'failed thumbnail config does not invoke a full-image hook')
  await call(82)
  assert.equal(rt.messages.find(x=>x.id===82).ok,true,'explicit retry can obtain known config')
  assert.equal(requests.length,2,'one existing sign/fetch on successful config')
})

test('old single-page exploration native Map returns bounded ordered ordinary blocks, no more-page calls',async()=>{
  const rt=runtime()
  const script=`class Demo extends ComicSource {
    calls=0;explore=[{type:'singlePageWithMultiPart',load:()=>{
      this.calls++;
      return new Map([['First',[new Comic({id:'a',title:'A',subTitle:'A sub',cover:'https://example.org/a.png'})]],['Second',[{id:'b',title:'B',cover:'https://example.org/b.png'}]]])
    }}]
  }`
  await rt.send({cmd:'load',sources:[{key:'demo',script}]})
  const call=async page=>(await rt.send({cmd:'call',sourceKey:'demo',method:'__loadExplore',args:[0,page]})).result
  const result=await call(1)
  assert.deepEqual(result.parts.map(p=>[p.title,p.comics.map(c=>[c.id,c.title])]),[['First',[['a','A']]],['Second',[['b','B']]]])
  assert.equal(result.maxPage,1);assert.equal(result.parts[0].comics[0].subTitle,'A sub')
  assert.deepEqual(await call(2),{parts:[],maxPage:1})
  assert.equal(rt.sources.get('demo').calls,1)
})

test('legacy explore Map accepts only bounded own comic data with native iteration; rejects unsafe shapes without invoking accessors',async()=>{
  const rt=runtime()
  const script=`class Demo extends ComicSource {
    touched=0;
    explore=[
      {type:'singlePageWithMultiPart',load:()=>{
        const row={id:'valid',title:'Visible',cover:'https://example.org/img.png',get unrelated(){this.touched++;throw Error('not metadata')}}
        Object.defineProperty(row,'__proto__',{value:{polluted:true},enumerable:true})
        const map=new Map([['__proto__',[row]],['Second',[]]])
        Object.defineProperty(map,'entries',{get(){throw Error('source iterator must not run')}})
        return map
      }},
      {type:'singlePageWithMultiPart',load:()=>new Map([[1,[{id:'a',title:'A'}]]])},
      {type:'singlePageWithMultiPart',load:()=>new Map([['Wrong',[{get id(){throw Error('private getter')},title:'A'}]]])},
      {type:'singlePageWithMultiPart',load:()=>new Map([['Wrong',[{id:'x',title:'A',tags:['ok',{}]}]]])},
      {type:'singlePageWithMultiPart',load:()=>new Map([['Wrong',Array(2049).fill({id:'x',title:'A'})]])},
      {type:'singlePageWithMultiPart',load:()=>new Map(Array.from({length:129},(_,i)=>['g'+i,[]]))},
      {type:'singlePageWithMultiPart',load:()=>new Map([['Wrong',Object.defineProperty([],0,{get(){throw Error('private getter')}})]])},
    ]
  }`
  await rt.send({cmd:'load',sources:[{key:'demo',script}]})
  const valid=(await rt.send({cmd:'call',sourceKey:'demo',method:'__loadExplore',args:[0,1]})).result
  assert.deepEqual(valid,{parts:[{title:'__proto__',comics:[{id:'valid',title:'Visible',cover:'https://example.org/img.png'}]},{title:'Second',comics:[]}],maxPage:1})
  assert.equal(Object.prototype.polluted,undefined)
  for(let index=1;index<=6;index++){
    const id=100+index
    await rt.dispatch({id,cmd:'call',sourceKey:'demo',method:'__loadExplore',args:[index,1]})
    assert.deepEqual(rt.messages.find(x=>x.id===id),{id,ok:false,error:'书源返回的单页探索分区格式无效或超限'})
  }
})
