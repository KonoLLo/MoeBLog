import assert from 'node:assert/strict'
import test from 'node:test'
import {registerHooks} from 'node:module'
import {Hono} from 'hono'
const hook=registerHooks({resolve(s,c,next){return c.parentURL?.endsWith('.ts')&&s.startsWith('.')&&!s.endsWith('.ts')?next(s+'.ts',c):next(s,c)}})
const {selectSourcePolicy,allowsRequestFields}=await import('../src/lib/sourcePolicy.ts')
const {makeFetchKey,handleFetch}=await import('../src/modules/proxy/fetch.ts')
const {withIdleStreamTimeout}=await import('../src/lib/net.ts')
const {makeStreamKey,handleStream}=await import('../src/modules/video/proxy.ts')
hook.deregister()
const scope={kind:'book',id:3}
const origin='https://fiction.example.org'
const rule={origin,pathPrefix:'/api/books',methods:['GET','POST'],credentials:true,headers:['authorization','x-reader-token'],queryFields:['id','token'],bodyFields:['account','keyword']}
const policyEnv={SOURCE_PROXY_POLICIES:JSON.stringify({'book:3':[rule]})}
test('源未配置只允许匿名 GET；origin、方法、完整路径段与错误策略均严格拒绝',()=>{
  const url=new URL(origin+'/api/books/1')
  assert.equal(selectSourcePolicy({},scope,url,'GET').credentials,false)
  assert.equal(selectSourcePolicy({},scope,url,'POST'),null)
  assert.equal(selectSourcePolicy({SOURCE_PROXY_POLICIES:'{bad'},scope,url,'GET'),null)
  assert.equal(selectSourcePolicy(policyEnv,scope,new URL(origin+'/api/bookstore'),'GET'),null)
  assert.equal(selectSourcePolicy(policyEnv,scope,new URL(origin+'/api/books%2fprivate'),'GET'),null)
  assert.equal(selectSourcePolicy(policyEnv,scope,new URL('http://fiction.example.org/api/books'),'GET'),null)
})
test('占位符只能出现在声明字段，查询字段、路径和 JSON 嵌套额外限制',()=>{
  const headers=new Headers({'content-type':'application/json',authorization:'__MOE_SRC_TOKEN__'})
  const url=new URL(origin+'/api/books?id=1&token=__MOE_SRC_TOKEN__')
  const p=selectSourcePolicy(policyEnv,scope,url,'POST')
  assert.equal(allowsRequestFields(p,url,headers,'{"account":"__MOE_SRC_ACCOUNT__","keyword":"ok"}'),true)
  assert.equal(allowsRequestFields(p,new URL(url+'&action=delete'),headers),false)
  assert.equal(allowsRequestFields(p,new URL(origin+'/api/books/__MOE_SRC_TOKEN__'),headers),false)
  assert.equal(allowsRequestFields(p,url,headers,'{"account":{"nested":"__MOE_SRC_ACCOUNT__"}}'),false)
  assert.equal(allowsRequestFields(p,url,headers,'{"unknown":"__MOE_SRC_ACCOUNT__"}'),false)
})
test('合法认证 POST 经实际 Hono 代理入口、替换声明字段，未配置或额外字段拒绝且不出网',async t=>{
  const old=globalThis.fetch
  t.after(()=>{globalThis.fetch=old})
  let calls=0
  globalThis.fetch=async(url,init)=>{
    calls++
    assert.equal(url,origin+'/api/books?id=1')
    assert.equal(init.method,'POST')
    assert.equal(init.headers.get('authorization'),'Bearer fixture-token')
    assert.deepEqual(JSON.parse(init.body),{account:'fixture-account',keyword:'fixture'})
    return new Response('fixture',{headers:{'Content-Type':'text/plain'}})
  }
  const cfg={headers:null,cookie:null,token:'fixture-token',account:'fixture-account',password:null,source_url:origin,policy_rule:'{}'}
  const db={prepare(){return{bind(){return this},async first(){return cfg}}}}
  const env={STREAM_SECRET:'fixture-only',DB:db}
  const key=await makeFetchKey(env,db,origin,'',60,scope)
  const app=new Hono()
  app.all('/proxy/fetch',handleFetch)
  const path='/proxy/fetch?'+new URLSearchParams({k:key,u:origin+'/api/books?id=1'})
  const request=(body,bindings)=>app.request(path,{method:'POST',headers:{'x-proxy-content-type':'application/json'},body:JSON.stringify(body)},bindings)
  const body={account:'__MOE_SRC_ACCOUNT__',keyword:'fixture'}
  assert.equal((await request(body,env)).status,403)
  assert.equal((await request({...body,extra:'x'},{...env,...policyEnv})).status,403)
  assert.equal(calls,0)
  assert.equal((await request(body,{...env,...policyEnv})).status,200)
  assert.equal(calls,1)
})
test('媒体流等待数据时超时并取消，播放暂停时不超时',async()=>{
  let cancelled=false
  const idle=new ReadableStream({cancel(){cancelled=true}})
  await assert.rejects(withIdleStreamTimeout(idle,12).getReader().read(),/视频源响应超时/)
  assert.equal(cancelled,true)
  let n=0
  const flowing=new ReadableStream({pull(c){if(n++<2)c.enqueue(new Uint8Array([n]));else c.close()}})
  const reader=withIdleStreamTimeout(flowing,15).getReader()
  assert.equal((await reader.read()).value[0],1)
  await new Promise(r=>setTimeout(r,35))
  assert.equal((await reader.read()).value[0],2)
  assert.equal((await reader.read()).done,true)
})

test('视频实际代理入口保留 206/Range seek，未知长度长流不写共享缓存',async t=>{
  const oldFetch=globalThis.fetch,oldCaches=globalThis.caches
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches})
  let puts=0,calls=0
  globalThis.caches={default:{async match(){return undefined},async put(){puts++}}}
  globalThis.fetch=async(_url,init)=>{
    calls++
    if(calls===1){
      assert.equal(init.headers.get('range'),'bytes=10-19')
      return new Response(new Uint8Array(10).fill(7),{status:206,headers:{'Content-Type':'video/mp4','Content-Range':'bytes 10-19/100','Content-Length':'10'}})
    }
    assert.equal(init.headers.has('range'),false)
    return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array([1,2,3]));c.close()}}),{headers:{'Content-Type':'video/mp4'}})
  }
  const db={prepare(){return{async all(){return{results:[]}}}}}
  const env={DB:db,STREAM_SECRET:'fixture-stream'}
  const key=await makeStreamKey(env,db,'https://video.example.org/movie.mp4','',60)
  const app=new Hono()
  app.get('/proxy/stream/:key',handleStream)
  const path='/proxy/stream/'+key
  const seek=await app.request(path,{headers:{Range:'bytes=10-19'}},env)
  assert.equal(seek.status,206)
  assert.equal(seek.headers.get('content-range'),'bytes 10-19/100')
  assert.equal((await seek.arrayBuffer()).byteLength,10)
  const stream=await app.request(path,{},env)
  assert.equal(stream.status,200)
  assert.deepEqual([...new Uint8Array(await stream.arrayBuffer())],[1,2,3])
  assert.equal(puts,0)
})


test('HTTP 匿名 POST 仅接受标准 XMLHttpRequest 标记；其他值或凭据不得出站', async t => {
  const old = globalThis.fetch
  t.after(() => { globalThis.fetch = old })
  const origin = 'http://public-comic.example.org'
  const scope = { kind: 'comic', id: 19 }
  const cfg = { headers:null, cookie:null, token:null, account:null, password:null }
  const db = { prepare() { return { bind(){return this}, async first(){return cfg} } } }
  const env = { DB: db, STREAM_SECRET: 'fixture-only-http-signing',
    SOURCE_PROXY_POLICIES: JSON.stringify({'comic:19': [{origin, path:'/data/rank', methods:['POST'], credentials:false}]}) }
  const key = await makeFetchKey(env, db, origin, '', 60, scope)
  const app = new Hono()
  app.all('/proxy/fetch', handleFetch)
  const path = '/proxy/fetch?' + new URLSearchParams({k:key,u:origin+'/data/rank'})
  let calls = 0
  globalThis.fetch = async (url, init) => {
    calls++
    assert.equal(url, origin+'/data/rank')
    assert.equal(init.method, 'POST')
    assert.equal(init.headers.get('X-Requested-With'), 'XMLHttpRequest')
    assert.equal(init.headers.has('Authorization'), false)
    assert.equal(init.headers.has('Cookie'), false)
    return new Response('fixture rank', {headers:{'Content-Type':'text/plain'}})
  }
  const send = (extra) => app.request(path, {method:'POST',body:'page=1',headers:{
    'x-proxy-content-type':'application/x-www-form-urlencoded','x-proxy-x-requested-with':'XMLHttpRequest',...extra}}, env)
  for (const extra of [
    {'x-proxy-x-requested-with':'custom-value'},
    {'x-proxy-authorization':'Bearer fixture-secret'},
    {'x-proxy-cookie':'session=fixture-secret'},
  ]) assert.equal((await send(extra)).status,403)
  assert.equal(calls,0)
  assert.equal((await send({})).status,200)
  assert.equal(calls,1)
})
