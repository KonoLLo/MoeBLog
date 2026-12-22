import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {readFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {setTimeout as pause} from 'node:timers/promises'
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
const bundle=await build({entryPoints:['tests/fixtures/reader-private/worker.ts'],bundle:true,write:false,format:'esm',platform:'browser',conditions:['workerd','worker','browser'],target:'es2022'})
const client=await build({entryPoints:['tests/fixtures/reader-private/client.ts'],bundle:true,write:false,format:'iife',platform:'browser',target:'es2022',define:{'process.env.NODE_ENV':'"production"','__VUE_OPTIONS_API__':'true','__VUE_PROD_DEVTOOLS__':'false','__VUE_PROD_HYDRATION_MISMATCH_DETAILS__':'false'}})
const tables=(await readFile(new URL('../reader-session/schema.sql',import.meta.url),'utf8'))
const password='synthetic-own-content-admin-only'
const path='/api/reader-private'
const router=`export default {async fetch(request,env){const path=new URL(request.url).pathname;const worker=['/api/reader-private/begin','/api/reader-private/chapter','/api/reader-private/status'].includes(path)?env.B:env.A;return worker.fetch(request)}}`
async function fixture(t){
  let now=20000,outbound=0
  const worker=name=>({name,compatibilityDate:'2026-12-01',modules:true,script:bundle.outputFiles[0].text,
    d1Databases:{DB:'shared-disposable-own-reader'},kvNamespaces:{CACHE:'shared-disposable-own-cache'},
    bindings:{ADMIN_PASSWORD:password,SESSION_SECRET:'synthetic-shared-admin-secret',STREAM_SECRET:'synthetic-stream-secret',FIXTURE_ISOLATE:name},
    serviceBindings:{ASSETS:async()=>new Response('',{status:404}),FIXTURE_CLOCK:async r=>{assert.equal(r.url,'https://fixture-clock.invalid/now');return new Response(String(now))},FIXTURE_UI:async r=>{assert.equal(r.url,'https://fixture-ui.invalid/private.js');return new Response(client.outputFiles[0].text,{headers:{'Content-Type':'text/javascript; charset=utf-8'}})}},
    outboundService:async()=>{outbound++;assert.fail('owned content must use no external network')}
  })
  const mf=new Miniflare({...convertV4MiniflareOptions({host:'127.0.0.1',port:0,workers:[{name:'local-router',modules:true,script:router,compatibilityDate:'2026-12-01',serviceBindings:{A:'reader-a',B:'reader-b'},outboundService:async()=>{outbound++;assert.fail('router no external calls')}},worker('reader-a'),worker('reader-b')]}),telemetry:{enabled:false}})
  t.after(async()=>{try{assert.equal(outbound,0)}finally{await mf.dispose()}})
  const root=(await mf.ready).origin
  const db=await mf.getD1Database('DB','reader-a')
  await db.batch(tables.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)))
  await db.prepare('INSERT INTO personal_reader_owner(slot,owner_id,enabled) VALUES(1,?,1)').bind('synthetic-owner-principal').run()
  const req=(endpoint,body,cookie='')=>mf.dispatchFetch(root+endpoint,body===undefined?{headers:{Cookie:cookie}}:{method:'POST',headers:{Origin:root,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body)})
  return {mf,root,db,req,advance(seconds){now+=seconds}}
}
const cookie=r=>r.headers.get('Set-Cookie')?.split(';')[0]
test('持久化自有阅读授权：真实两个 Worker 隔离共享 D1、一次性确认、私有正文、退出和过期',async t=>{
  const {req,db,advance,mf,root}=await fixture(t)
  assert.equal((await req('/api/read/sources')).status,200)
  assert.equal((await req(path+'/chapter')).status,401)
  const login=await req('/api/auth/login',{password});assert.equal(login.status,200);const admin=cookie(login)
  assert.equal((await req(path+'/chapter',undefined,admin)).status,403)
  const open=await req(path+'/open',{},admin);assert.equal(open.status,200);assert.equal(open.headers.get('X-Fixture-Isolate'),'reader-a');const a=admin+'; '+cookie(open)
  const pending=await req(path+'/begin',{},a);assert.equal(pending.status,200);assert.equal(pending.headers.get('X-Fixture-Isolate'),'reader-b');const {requestId}=await pending.json()
  const other=await mf.getWorker('reader-b')
  const confirmations=await Promise.all([req(path+'/confirm',{requestId},a),other.fetch(root+path+'/confirm',{method:'POST',headers:{Origin:root,'Content-Type':'application/json',Cookie:a},body:JSON.stringify({requestId})})])
  assert.deepEqual(confirmations.map(r=>r.status).sort(),[200,409]);assert.deepEqual(confirmations.map(r=>r.headers.get('X-Fixture-Isolate')),['reader-a','reader-b'])
  const chapter=await req(path+'/chapter',undefined,a);assert.equal(chapter.status,200);assert.equal(chapter.headers.get('X-Fixture-Isolate'),'reader-b');assert.match(chapter.headers.get('Cache-Control'),/private, no-store/);assert.match((await chapter.json()).content,/纸船/)
  const row=await db.prepare('SELECT version,state_json FROM personal_reader_authorization').first()
  assert.equal(row.version,3);assert.equal(JSON.parse(row.state_json).kind,'granted')
  assert.equal((await req(path+'/chapter',undefined,a)).status,200)
  assert.deepEqual(await db.prepare('SELECT version,state_json FROM personal_reader_authorization').first(),row,'private reads do not persist verification writes')
  assert.equal((await req(path+'/chapter',undefined,admin)).status,403)
  const b=admin+'; '+cookie(await req(path+'/open',{},admin));assert.equal((await req(path+'/chapter',undefined,b)).status,403)
  const request2=(await (await req(path+'/begin',{},b)).json()).requestId
  assert.equal((await req(path+'/confirm',{requestId:request2},b)).status,200)
  assert.equal((await req(path+'/exit',{},a)).status,200)
  assert.equal((await req(path+'/chapter',undefined,a)).status,403)
  assert.equal((await req(path+'/chapter',undefined,b)).status,200)
  assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM personal_reader_authorization').first()).count,1)
  advance(301);assert.equal((await req(path+'/chapter',undefined,b)).status,403)
  assert.deepEqual(await(await req(path+'/status',undefined,b)).json(),{open:true,verified:false})
  advance(1500);assert.deepEqual(await(await req(path+'/status',undefined,b)).json(),{open:false,verified:false})
  assert.equal((await req(path+'/exit',{},b)).status,200)
  assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM personal_reader_authorization').first()).count,0)
  assert.equal((await req('/api/read/sources')).status,200)
})

test('真实双 Chrome + Vue：跨 Worker 开启个人阅读、明确授权、原创正文、独立退出、过期',{skip:process.env.GITHUB_ACTIONS!=='true'&&process.env.MOE_ACCOUNT_CHROME!=='1'},async t=>{
  const f=await fixture(t),port=9521,driver=spawn('chromedriver',['--port='+port,'--allowed-ips=127.0.0.1'],{stdio:'ignore'}),endpoint='http://127.0.0.1:'+port,sessions=[]
  t.after(()=>driver.kill())
  async function wd(p,body,method=body===undefined?'GET':'POST'){
    try{const r=await fetch(endpoint+p,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000)});const {value}=await r.json();if(!r.ok||value?.error)throw Error(value?.error||String(r.status));return value}
    catch(e){throw Error('WebDriver '+method+' '+p.replace(/\/session\/[^/]+/,'/session/:id').replace(/\/element\/[^/]+/,'/element/:id')+' failed: '+e.name+': '+e.message)}
  }
  t.after(async()=>{for(const session of sessions)await wd('/session/'+session,undefined,'DELETE').catch(()=>{})})
  let ready=false;for(let i=0;i<60;i++){try{if((await wd('/status')).ready){ready=true;break}}catch{}await pause(100)}assert.ok(ready)
  async function browser(){
    const s=await wd('/session',{capabilities:{alwaysMatch:{browserName:'chrome',pageLoadStrategy:'eager',timeouts:{pageLoad:20000,script:10000,implicit:0},'goog:chromeOptions':{args:['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--no-default-browser-check','--disable-component-update','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost','--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1']}}}})
    const session=s.sessionId;sessions.push(session)
    const call=(p,body)=>wd('/session/'+session+p,body),js=script=>call('/execute/sync',{script,args:[]})
    const elem=async selector=>(await call('/element',{using:'css selector',value:selector}))['element-6066-11e4-a52e-4f735466cecf']
    const click=async selector=>call('/element/'+await elem(selector)+'/click',{})
    const wait=async(text,selector='#reader-status')=>{for(let i=0;i<100;i++){if(await js('return document.querySelector('+JSON.stringify(selector)+')?.textContent.includes('+JSON.stringify(text)+')'))return;await pause(100)}throw Error('missing fixture status '+text)}
    await call('/url',{url:f.root+'/__fixture/private'});await call('/element/'+await elem('#password')+'/value',{text:password});await click('#login');await wait('测试管理员已登录','#admin-status')
    return {click,wait,js,version:s.capabilities.browserVersion}
  }
  const a=await browser()
  await a.click('#reader-read');await a.wait('正文未授权')
  const grant=async b=>{await b.click('#reader-open');await b.wait('私人阅读已开启');await b.click('#reader-begin');await b.wait('等待本人明确授权');await b.click('[data-action=confirm]');await b.wait('原创授权已确认');await b.click('#reader-verify');await b.wait('原创授权已验证');await b.click('#reader-read');await b.wait('原创正文可读');assert.match(await b.js('return document.querySelector("#reader-chapter").textContent'),/纸船/)}
  await grant(a)
  const b=await browser();await b.click('#reader-read');await b.wait('正文未授权');assert.equal(await b.js('return !!document.querySelector("#reader-chapter")'),false)
  await grant(b)
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS count FROM personal_reader_authorization').first()).count,2)
  await a.click('#reader-exit');await a.wait('个人阅读已退出');await a.click('#reader-read');await a.wait('正文未授权')
  await b.click('#reader-verify');await b.wait('原创授权已验证');await b.click('#reader-read');await b.wait('原创正文可读')
  f.advance(301);await b.click('#reader-verify');await b.wait('未授权或已过期');await b.click('#reader-read');await b.wait('正文未授权')
  f.advance(1500);await b.click('#reader-open');await b.wait('私人阅读已开启');await b.click('#reader-read');await b.wait('正文未授权')
  await b.click('#reader-exit');await b.wait('个人阅读已退出')
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS count FROM personal_reader_authorization').first()).count,0)
  console.log('PASS actual Vue site-owned reading, durable D1 authorization across two Worker isolates, independent Chrome sessions, expiry and exit; Chrome',a.version)
})
