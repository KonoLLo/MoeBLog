// Original synthetic bytes, actual app / Workerd, no production bindings or outbound network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { spawn } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'

const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAE0lEQVR4nGP8z8DAwMDAxIBMAQAUQAEF3SN5DgAAAABJRU5ErkJggg==','base64')
const WEBP=Buffer.from('UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoCAAMAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=','base64')
const HTML='<!doctype html><title>fixture</title><p>local HTML fixture</p><script>document.documentElement.setAttribute("data-ran","yes")</script>'
const SVG='<svg xmlns="http://www.w3.org/2000/svg" width="2" height="3"><rect width="2" height="3" fill="red"/><script>document.documentElement.setAttribute("data-ran","yes")</script></svg>'
const bundle=await build({bundle:true,write:false,format:'esm',platform:'browser',conditions:['workerd','worker','browser'],target:'es2022',
  stdin:{contents:`
import app from './src/index.ts'
export default {async fetch(request,env,ctx){
  const path=new URL(request.url).pathname
  if(path==='/__fixture/seed-old'||path==='/__fixture/seed-v2'){
    const scope=path.endsWith('old')?'img-tg':'img-tg-v2'
    const id=path.endsWith('old')?'png':'seeded'
    await caches.default.put(new Request('https://moehub-cache.internal/'+scope+'/'+id),new Response(${JSON.stringify(SVG)},{headers:{'Content-Type':'image/svg+xml','Cache-Control':'public,max-age=3600'}}))
    return new Response('seeded')
  }
  if(path==='/__fixture/harness')return new Response('<!doctype html><title>fixture parent</title>',{headers:{'Content-Type':'text/html'}})
  return app.fetch(request,env,ctx)
}}`,resolveDir:process.cwd(),loader:'ts'}})
async function fixture(t){
  const hits=[]
  const mf=new Miniflare({...convertV4MiniflareOptions({
    modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-12-01',
    d1Databases:{DB:'local-img-db'},kvNamespaces:{CACHE:'local-img-kv'},r2Buckets:{IMG_BUCKET:'local-img-bucket'},
    bindings:{IMG_TG_TOKEN:'fixture-only-token',IMG_BACKEND:'telegram',IMG_TG_CHAT:'fixture-only-chat',ADMIN_PASSWORD:'fixture-only-admin'},
    serviceBindings:{ASSETS:async()=>new Response(null,{status:404})},
    outboundService:async request=>{
      const url=new URL(request.url);assert.equal(url.origin,'https://api.telegram.org');assert.equal(request.method,'GET')
      if(url.pathname.endsWith('/getFile')){
        const id=url.searchParams.get('file_id');assert.ok(['png','webp','svg'].includes(id));hits.push('get:'+id)
        return Response.json({ok:true,result:{file_path:'documents/'+id+'.'+id}})
      }
      const id=url.pathname.match(/\/documents\/(png|webp|svg)\.\1$/)?.[1];assert.ok(id)
      hits.push('bytes:'+id)
      return new Response(id==='png'?PNG:id==='webp'?WEBP:SVG,{headers:{'Content-Type':id==='svg'?'image/svg+xml':'application/octet-stream'}})
    },
  }),telemetry:{enabled:false}})
  t.after(()=>mf.dispose())
  const bucket=await mf.getR2Bucket('IMG_BUCKET')
  for(const [name,body,type] of [['png',PNG,'image/png'],['webp',WEBP,'image/webp'],['html',HTML,'text/html'],['svg',SVG,'image/svg+xml'],['download',PNG,'application/octet-stream']])
    await bucket.put(name,body,{httpMetadata:{contentType:type}})
  const req=path=>mf.dispatchFetch('http://fixture.invalid'+path)
  await req('/api/img/r2/png').then(r=>r.arrayBuffer()) // schema initialization
  return {mf,req,hits}
}
function safeHeaders(r,type,cache){
  assert.equal(r.status,200)
  assert.equal(r.headers.get('Content-Type'),type)
  assert.equal(r.headers.get('Cache-Control'),cache)
  assert.equal(r.headers.get('X-Content-Type-Options'),'nosniff')
  assert.equal(r.headers.get('Content-Security-Policy'),"sandbox; default-src 'none'")
  assert.equal(r.headers.get('Referrer-Policy'),'no-referrer')
}
test('R2 public objects: raster and original MIME/bytes, cache lifetime, ETag and isolation headers',async t=>{
  const {req,hits}=await fixture(t)
  for(const [name,body,type] of [['png',PNG,'image/png'],['webp',WEBP,'image/webp'],['html',HTML,'text/html'],['svg',SVG,'image/svg+xml'],['download',PNG,'application/octet-stream']]){
    const r=await req('/api/img/r2/'+name)
    safeHeaders(r,type,'public, max-age=31536000, immutable')
    assert.ok(r.headers.get('ETag'));assert.deepEqual(Buffer.from(await r.arrayBuffer()),Buffer.from(body))
  }
  assert.deepEqual(hits,[])
})
test('TG old cache namespace ignored, normal miss and cached hit hardened, defensive hit wraps headers',async t=>{
  const {req,hits}=await fixture(t)
  assert.equal((await req('/__fixture/seed-old')).status,200)
  for(const [id,body,mime] of [['png',PNG,'image/png'],['webp',WEBP,'image/webp'],['svg',SVG,'image/svg+xml']]){
    const before=hits.length
    for(let n=0;n<2;n++){
      const r=await req('/api/img/tg/'+id)
      safeHeaders(r,mime,'public, max-age=3600')
      assert.deepEqual(Buffer.from(await r.arrayBuffer()),Buffer.from(body))
    }
    assert.deepEqual(hits.slice(before),['get:'+id,'bytes:'+id])
  }
  assert.equal((await req('/__fixture/seed-v2')).status,200)
  const before=hits.length,r=await req('/api/img/tg/seeded')
  safeHeaders(r,'image/svg+xml','public,max-age=3600')
  assert.equal(await r.text(),SVG);assert.equal(hits.length,before)
})

test('Actual Chrome: image decode, active documents cannot execute scripts and have opaque iframe origins',
  {skip:process.env.MOE_IMG_CHROME!=='1'},async t=>{
  const {mf}=await fixture(t)
  const root=(await mf.ready).origin
  assert.match(root,/^http:\/\/(127\.0\.0\.1|localhost):[0-9]+$/)
  const endpoint='http://127.0.0.1:9515'
  const driver=spawn('chromedriver',['--port=9515','--allowed-ips=127.0.0.1'],{stdio:'inherit'})
  let session
  t.after(async()=>{if(session)await wd('/session/'+session,undefined,'DELETE').catch(()=>{});driver.kill()})
  async function wd(path,body,method=body===undefined?'GET':'POST'){
    const r=await fetch(endpoint+path,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000)})
    const {value}=await r.json();if(!r.ok||value?.error)throw Error(value?.message||'WebDriver '+r.status);return value
  }
  let ready=false
  for(let i=0;i<80;i++){if(await fetch(endpoint+'/status').then(r=>r.ok).catch(()=>false)){ready=true;break}await pause(100)}
  assert.ok(ready,'preinstalled ChromeDriver missing')
  const created=await wd('/session',{capabilities:{alwaysMatch:{browserName:'chrome','goog:chromeOptions':{args:[
    '--headless=new','--disable-dev-shm-usage','--disable-background-networking','--disable-sync','--no-first-run','--no-default-browser-check',
    '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1,localhost','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'
  ]}}}})
  session=created.sessionId;console.log('Image response Chrome',created.capabilities.browserVersion)
  const sess=(path,body)=>wd('/session/'+session+path,body)
  await sess('/timeouts',{script:20000,pageLoad:20000})
  const js=(script,args=[])=>sess('/execute/sync',{script,args})
  for(const path of ['/api/img/r2/html','/api/img/r2/svg','/api/img/tg/svg']){
    await sess('/url',{url:root+path})
    assert.equal(await js('return document.querySelector("script")!==null'),true,'actual original document loaded: '+path)
    assert.equal(await js('return document.documentElement.getAttribute("data-ran")'),null,'script did not execute: '+path)
  }
  await sess('/url',{url:root+'/__fixture/harness'})
  const isolated=await sess('/execute/async',{args:[['/api/img/r2/html','/api/img/r2/svg','/api/img/tg/svg']],script:`
    const done=arguments[arguments.length-1];
    Promise.all(arguments[0].map(path=>new Promise(resolve=>{
      const f=document.createElement('iframe');
      f.onload=()=>{let inaccessible=false;try{void f.contentWindow.document}catch(e){inaccessible=e.name==='SecurityError'}resolve({path,inaccessible})};
      f.src=path;document.body.append(f)
    }))).then(done)
  `})
  assert.equal(isolated.length,3);assert.ok(isolated.every(x=>x.inaccessible),JSON.stringify(isolated))
  const decoded=await sess('/execute/async',{args:[['/api/img/r2/png','/api/img/r2/webp','/api/img/tg/png','/api/img/tg/webp']],script:`
    const done=arguments[arguments.length-1];
    Promise.all(arguments[0].map(async path=>{
      const i=new Image();document.body.append(i);i.src=path;
      await i.decode();return [i.naturalWidth,i.naturalHeight]
    })).then(done,error=>done(String(error)))
  `})
  assert.deepEqual(decoded,[[2,3],[2,3],[2,3],[2,3]])
  console.log('PASS real Chrome R2/TG HTML/SVG scripts blocked, opaque iframe origins, PNG/WebP decode')
})
