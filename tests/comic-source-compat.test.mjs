import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

// Bundle the actual worker with its local vendor files and exercise messages
// only with small synthetic source classes. No outbound requests.
const base = new URL('../web/src/features/comic/', import.meta.url)
const { outputFiles } = await build({
  absWorkingDir:fileURLToPath(base), entryPoints:['workers/venera-worker.js'],
  write:false, format:'esm', platform:'browser', bundle:true,
  plugins:[{ name:'local-vendor', setup(builder) {
    builder.onResolve({ filter:/^\/vendor\// }, ({path}) => ({ path:fileURLToPath(new URL(path.slice(1),base)) }))
  } }],
})
const replies = []
let mockRequest
globalThis.self = Object.assign(Object.create(null), {
  location:new URL('https://local.example/workers/venera-worker.js'),
  fetch(...args){ return mockRequest ? mockRequest(...args) : assert.fail('unexpected worker request') },
  postMessage(value){ replies.push(structuredClone(value)) },
})
await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
let id = 0
async function send(message) {
  await self.onmessage({ data:{ id:++id, ...message } })
  const reply = replies.shift()
  assert.equal(reply?.id,id)
  assert.equal(reply.ok,true,reply.error)
  return reply
}

async function load(body, meta={}) {
  const src = { key:'fixture', publicCategoryPresets:true, hasToken:false, hasCookie:false, ...meta,
    script:'class Fixture extends ComicSource { ' + body + ' }' }
  const { loaded, failed } = await send({ cmd:'load', sources:[src] })
  assert.deepEqual(failed,[])
  return loaded[0]
}

async function call(method,...args) {
  return (await send({ cmd:'call', sourceKey:'fixture', method, args })).result
}

test('漫画源识别旧版搜索和游标搜索，查看能力不执行初始化，声明登录不等于已适配', async () => {
  assert.equal((await load('')).canSearch, false)
  assert.equal((await load('search(){return []}')).canSearch, true)
  assert.equal((await load('search={loadWithNext(){return []}}')).canSearch, true)
  const script = `class Fixture extends ComicSource {
    account={}
    init(){throw Error('不能初始化')}
    search={options:[]}
  }`
  const {loaded} = await send({cmd:'load',mode:'diagnose',requestLimit:0,sources:[{key:'fixture',script}]})
  assert.equal(loaded[0].canSearch,false)
  assert.equal(loaded[0].capabilities.account,true)
  assert.equal(loaded[0].capabilities.declaredSearch,true)
})

test('漫画诊断不重试受限请求，签名与代理共用上限，脚本捕获异常仍会报告失败', async t => {
  t.after(()=>{mockRequest = undefined})
  for (const [limit, status, reason] of [[1, 200, 'limit'], [10, 429, 'limited'], [40, 403, 'denied']]) {
    const calls = []
    mockRequest = async url => {
      calls.push(url)
      if (url === '/api/comic/sign') return Response.json({key:'fixture',ttl:600})
      return Response.json({}, {status})
    }
    const script = `class Fixture extends ComicSource {
      async search(){
        for(let i=0;i<2;i++) try{await fetch('https://fixture-${status}.example/test')}catch{}
        return []
      }
    }`
    await send({cmd:'load',mode:'diagnose',requestLimit:limit,sources:[{key:'fixture',script}]})
    await self.onmessage({data:{id:++id,cmd:'call',sourceKey:'fixture',method:'search',args:['书',[],1]}})
    const reply = replies.shift()
    assert.equal(reply.ok,false)
    assert.equal(reply.reason,reason)
    assert.equal(calls[0],'/api/comic/sign')
    assert.equal(calls.length,limit===1 ? 1 : 2)
  }
})

test('普通单源仅接受已知搜索选项，保留空值和显式默认值', async () => {
  const group = (label, options) => 'search={optionList:[{type:"select",label:' + JSON.stringify(label) +
    ',options:' + JSON.stringify(options) + '}], load(keyword,filters,page){return [{id:filters[0]+page}]}}'
  const fields = group('搜索选项',['-全部','name-名称','author-作者','local-汉化组'])
  const source = await load(fields)
  assert.equal(source.publicSearchOptions[0].value,'')
  assert.deepEqual(await call('search','书',[],1),{ comics:[{id:'1'}],maxPage:1 })
  assert.deepEqual(await call('search','书',['author'],1),{ comics:[{id:'author1'}],maxPage:1 })
  assert.equal((await load(group('范围',['originals-正式連載','*all-全部','canvas-CANVAS']))).publicSearchOptions[0].value,'all')
  assert.equal((await load(group('排序',['mr-最新','mv-總排行','mv_m-月排行']))).publicSearchOptions[0].value,'mr')
  assert.equal((await load(group('排序',['mr-總排行']))).publicSearchOptions,undefined)
  assert.equal((await load(group('范围',['all-全部','not-listed-其他']))).publicSearchOptions,undefined)
  assert.equal((await load(fields,{hasCookie:true})).publicSearchOptions,undefined)
  assert.equal((await load(fields,{publicCategoryPresets:false})).publicSearchOptions,undefined)
})

test('分类中成对的正序和倒序值不同，普通星号默认值不变', async () => {
  await load(`categoryComics = {
    optionList:[
      {options:['-全部','finish-已完结']},
      {options:['*date-时间倒序','date-时间正序','*popular-热度降序','popular-热度升序']},
      {options:['old-最早','*new-最新'],showWhen:['全部']}
    ],
    load(category,param,filters,page){return [{id:filters.join('/')}]}
  }`)
  const groups = await call('__categoryOptions','全部',null)
  assert.deepEqual(groups[1].choices.map(c=>c.value),['-date','date','-popular','popular'])
  assert.deepEqual(groups.map(g=>g.value),['','-date','new'])
  assert.deepEqual(await call('__categoryComics','全部',null,1),{comics:[{id:'/-date/new'}],maxPage:1})
  assert.deepEqual(await call('__categoryComics','其他',null,1,['finish','popular']),{comics:[{id:'finish/popular'}],maxPage:1})
})

test('旧方法书源的数组、分页列表和图片对象统一返回给阅读器', async () => {
  await load(`search(keyword,options,page){return [{id:this.key + keyword + page}]}
    loadCategory(category,param,options,page){return {list:[{id:this.key + param + page}],totalPages:4}}
    loadImages(){return {pages:[{image:'//image.example/1'},' https://image.example/2 ',null,{src:'//image.example/3'}]}}`)
  assert.deepEqual(await call('search','书',[],1),{comics:[{id:'fixture书1'}],maxPage:1})
  assert.deepEqual(await call('__categoryComics','时间','day',2,[]),{comics:[{id:'fixtureday2'}],maxPage:4})
  assert.deepEqual((await call('loadImages','a','b')).images, [1,2,3].map(i=>'https://image.example/'+i))
})

test('两种游标方法共享分页保护，返回重复游标后不再请求', async () => {
  await load(`search={ n:0,loadWithNext(k,filters,token){
      return {list:[{id:(++this.n)+':'+token}], next:'next'}
    }}
    categoryComics={n:0,loadNext(c,p,filters,token){return {comics:[{id:(++this.n)+':'+token}],next:'next'}}}`)
  for (const run of [page=>call('search','q',[],page),page=>call('__categoryComics','time','day',page,[])]) {
    assert.deepEqual(await run(1),{comics:[{id:'1:null'}],maxPage:null})
    assert.deepEqual(await run(2),{comics:[{id:'2:next'}],maxPage:2})
    assert.deepEqual(await run(3),{comics:[],maxPage:2})
    assert.deepEqual(await run(1),{comics:[{id:'3:null'}],maxPage:null})
  }
})

test('探索和排行接受另一种游标名，已有方法优先且保持接收对象', async () => {
  await load(`explore=[
    {title:'更新',kind:'new',loadWithNext(next){return {comics:[{id:this.kind}],next:null}}},
    {title:'热门',loadNext(){return {comics:[{id:'hot'}]}},loadWithNext(){throw Error('wrong loader')}}
  ]
  categoryComics={ranking:{title:'排行',kind:'top',options:['day-日榜'],loadNext(option,next){
    return {comics:[{id:this.kind+option}],next:null}
  }}}`)
  const {parts} = await call('__categoryParts')
  assert.equal(parts[0].items[0].param,'day')
  assert.deepEqual(await call('__ranking','day',1),{comics:[{id:'topday'}],maxPage:1})
  assert.deepEqual(await call('__loadExplore',0,1),{comics:[{id:'new'}],maxPage:1})
  assert.deepEqual(await call('__loadExplore',1,1),{comics:[{id:'hot'}],maxPage:1})
})
