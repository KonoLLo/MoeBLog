import assert from 'node:assert/strict'
import test from 'node:test'
import {registerHooks} from 'node:module'
import {Hono} from 'hono'
const hook=registerHooks({resolve(s,c,next){return c.parentURL?.endsWith('.ts')&&s.startsWith('.')&&!s.endsWith('.ts')?next(s+'.ts',c):next(s,c)}})
const {selectSourcePolicy,allowsRequestFields}=await import('../src/lib/sourcePolicy.ts')
const {default:comic}=await import('../src/modules/comic/index.ts')
const {handleFetch}=await import('../src/modules/proxy/fetch.ts')
hook.deregister()

const origins=['https://cdn-one.example.org','https://cdn-two.example.org']
const base='https://reader.example.org'
const referer=base+'/reader/'
const imageRule=origin=>({origin,pathPrefix:'/',methods:['GET'],credentials:false,imageOnly:true,imageReferer:referer,queryFields:['type']})
const cfg={'comic:17':[{origin:base,pathPrefix:'/',methods:['GET'],credentials:false},...origins.map(imageRule)]}
const environment=rules=>({SOURCE_PROXY_POLICIES:JSON.stringify(rules)})
const scope={kind:'comic',id:17}
test('imageOnly is explicit and generic per source/origin, HTTPS GET/no credentials; no overlapping ordinary fallback',()=>{
  const target=new URL(origins[0]+'/test.jpg?type=q90')
  const p=selectSourcePolicy(environment(cfg),scope,target,'GET')
  assert.equal(p.imageOnly,true)
  assert.equal(allowsRequestFields(p,target,new Headers({Referer:referer,Accept:'image/*'})),true)
  assert.equal(selectSourcePolicy(environment(cfg),scope,target,'POST'),null)
  assert.equal(allowsRequestFields(p,new URL(target+'&token=fixture'),new Headers({Referer:referer})),false)
  assert.equal(allowsRequestFields(p,target,new Headers({Referer:referer,Cookie:'fixture=1'})),false)
  assert.equal(allowsRequestFields(p,target,new Headers({Referer:'https://other.example.org/'})),false)
  for(const rule of [{...imageRule(origins[0]),credentials:true},{...imageRule(origins[0]),methods:['POST']},{...imageRule(origins[0]),headers:['Cookie']},{...imageRule(origins[0]),queryFields:['token']},{...imageRule(origins[0]),imageOnly:false},{...imageRule('http://cdn-one.example.org')},{...imageRule(origins[0]),imageReferer:'https://reader.example.org/ref?secret=fixture'}]) {
    assert.equal(selectSourcePolicy(environment({'comic:17':[rule]}),scope,target,'GET'),null)
  }
  assert.equal(selectSourcePolicy(environment({'book:42':[imageRule(origins[0])]}),{kind:'book',id:42},target,'GET').imageOnly,true)
  assert.equal(selectSourcePolicy(environment({'comic:17':[imageRule(origins[0]),{origin:origins[0],pathPrefix:'/other',methods:['GET'],credentials:false}]}),scope,target,'GET'),null)
  // Existing anonymous source GET and ordinary Webtoon HTML request unaffected.
  assert.equal(selectSourcePolicy(environment(cfg),{kind:'comic',id:51},new URL('https://other.example.org/filter'),'GET').credentials,false)
  assert.equal(selectSourcePolicy(environment(cfg),scope,new URL(base+'/reader/'),'GET').imageOnly,undefined)
  assert.equal(allowsRequestFields(p,new URL(target+'&type=q80'),new Headers({Referer:referer})),false)
})

test('actual Hono sign/proxy: two configured synthetic CDN origins, real raster magic, case-sensitive safety checks, neither cache nor cross-origin redirect',async t=>{
  const oldFetch=globalThis.fetch,oldCaches=globalThis.caches
  t.after(()=>{globalThis.fetch=oldFetch;globalThis.caches=oldCaches})
  let lookups=0,puts=0
  globalThis.caches={default:{async match(){lookups++;return new Response('<script>evil</script>',{headers:{'Content-Type':'image/jpeg'}})},async put(){puts++}}}
  const row={id:17,script:'class Fixture extends ComicSource {base="https://reader.example.org"}',headers:null,cookie:null,token:null,account:null,password:null}
  const db={prepare(){return{bind(){return this},async first(){return row}}}}
  const env={...environment(cfg),DB:db,STREAM_SECRET:'local-image-fixture',SOURCE_PROXY_ORIGINS:JSON.stringify({'comic:17':[origins[1]]})}
  const app=new Hono();app.route('/api/comic',comic);app.all('/proxy/fetch',handleFetch)
  const sign=async(url,ref=referer)=>{
    const r=await app.request('/api/comic/sign',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({base:url,sourceId:17,referer:ref})},env)
    assert.equal(r.status,200,await r.clone().text());return (await r.json()).key
  }
  const key=await sign(origins[0]+'/manga/chapter.jpg?type=q90')
  const key2=await sign(origins[1]+'/manga/other.png')
  const proxy=(key,url,init={})=>app.request('/proxy/fetch?'+new URLSearchParams({u:url,k:key}),init,env)
  let calls=0
  const png=new Uint8Array([137,80,78,71,13,10,26,10,1,2,3,4])
  globalThis.fetch=async(raw,init)=>{
    calls++;const u=new URL(raw)
    assert.ok(origins.includes(u.origin))
    assert.equal(init.method,'GET');assert.equal(init.headers.get('Referer'),referer)
    assert.equal(init.headers.has('Cookie'),false);assert.equal(init.headers.has('Authorization'),false)
    return new Response(png,{headers:{'Content-Type':'application/octet-stream'}})
  }
  for(const [k,origin] of [[key,origins[0]],[key2,origins[1]]]){
    const r=await proxy(k,origin+'/manga/a?type=q90')
    assert.equal(r.status,200,await r.clone().text());assert.equal(r.headers.get('Content-Type'),'image/png')
    assert.equal(r.headers.get('X-Content-Type-Options'),'nosniff');assert.match(r.headers.get('Cache-Control'),/no-store/)
    assert.deepEqual(new Uint8Array(await r.arrayBuffer()),png)
  }
  const url=origins[0]+'/manga/a'
  assert.equal((await proxy(key,url,{method:'POST',body:'bad'})).status,403)
  assert.equal((await proxy(key,url,{headers:{'x-proxy-cookie':'fixture=1'}})).status,403)
  assert.equal((await proxy(key,url,{headers:{'x-proxy-authorization':'Bearer fixture'}})).status,403)
  assert.equal((await proxy(key,url+'?unknown=fixture')).status,403)
  const badRef=await sign(url,'https://other.example.org/')
  assert.equal((await proxy(badRef,url)).status,403)
  assert.equal(calls,2,'all invalid requests rejected before upstream')
  for(const [body,ct] of [['<script>bad</script>','text/html'],['{"secret":"not-media"}','application/json'],['<svg/>','image/svg+xml'],['not-media','image/jpeg'],[png,'image/jpeg']]){
    globalThis.fetch=async()=>new Response(body,{headers:{'Content-Type':ct}})
    const r=await proxy(key,url);assert.equal(r.status,502)
    assert.match(r.headers.get('Content-Type'),/^text\/plain/);assert.match(r.headers.get('Cache-Control'),/no-store/)
    assert.doesNotMatch(await r.text(),/script|secret|svg|not-media/)
  }
  globalThis.fetch=async()=>new Response(png,{headers:{'Content-Type':'image/png','Content-Length':String(9*1024*1024)}})
  assert.equal((await proxy(key,url)).status,502)
  let hops=0
  globalThis.fetch=async()=>{hops++;return new Response(null,{status:302,headers:{Location:origins[1]+'/new.png'}})}
  assert.equal((await proxy(key,url)).status,403);assert.equal(hops,1)
  assert.equal(lookups,0);assert.equal(puts,0)
})
