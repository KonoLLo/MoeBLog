// Actual production Worker bundle + disposable D1. All upstream calls routed to
// an original fixture, never an actual source/account or content.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {build} from 'esbuild'
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {spawn} from 'node:child_process'
import {request as httpsRequest} from 'node:https'
import {setTimeout as pause} from 'node:timers/promises'
const bundle=await build({entryPoints:['src/index.ts'],bundle:true,write:false,metafile:true,format:'esm',platform:'browser',conditions:['workerd','worker','browser'],target:'es2022'})
assert.ok(Object.keys(bundle.metafile.inputs).some(p=>p.endsWith('src/modules/private-book-account/index.ts')))
const migration=(await readFile('migrations/0016_private_book_session.sql','utf8')).replace(/^--.*$/gm,'')
const triggerStart=migration.indexOf('CREATE TRIGGER')
const statements=[...migration.slice(0,triggerStart).split(';').filter(x=>x.trim()),migration.slice(triggerStart)]
const password='fixture-admin-only-password',username='fixture-private-username',accountPassword='fixture-private-password',token='fixture-private-session-token',identity='fixture-private-id'
const origin='https://fixture-provider.example.com',sourceUrl='fixture-only-book-source-key'
const protocol={origin,loginPath:'/login',statusPath:'/account',usernameField:'name',passwordField:'password',emptyFields:['emptyA','emptyB'],tokenCookie:'fixture_session',emptyCookie:'fixture_empty',sendEmptyCookiesOnLogin:true,loginSuccess:{path:['code'],equals:0},tokenPath:['data','token'],accountSuccess:{path:['code'],equals:0},accountIdentityPath:['data','id']}
const base='/api/reader-private/book-sessions/1',nav={'Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document','Sec-Fetch-User':'?1'}
const cookie=r=>r.headers.get('Set-Cookie')?.split(';')[0]
const html='<!doctype html><a id="open-private" target="_blank" rel="noopener noreferrer" href="'+base+'/login-page">Open credential page</a>'
async function fixture(t,{enabled=true,configure=true,migrate=true}={}){
 let calls=[],denyStatus=false,denyLogin=false,hold=null,release=null
 const mf=new Miniflare({...convertV4MiniflareOptions({host:'127.0.0.1',port:0,https:true,modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-12-01',d1Databases:{DB:'fixture-private-book-db'},kvNamespaces:{CACHE:'fixture-private-book-kv'},
  bindings:{ADMIN_PASSWORD:password,SESSION_SECRET:'fixture-admin-session-key',STREAM_SECRET:'fixture-stream-key',BOOK_PRIVATE_ENABLED:enabled?'yes':'no',BOOK_PRIVATE_SESSION_KEY:Buffer.alloc(32,73).toString('base64url'),BOOK_PRIVATE_PROVIDERS:JSON.stringify(configure?[{sourceId:1,sourceUrl,protocol}]:[])},
  serviceBindings:{ASSETS:async()=>new Response(html,{headers:{'Content-Type':'text/html'}})},
  outboundService:async req=>{
   const u=new URL(req.url);assert.equal(u.origin,origin,'only synthetic provider')
   calls.push(u.pathname)
   if(u.pathname==='/probe'){assert.equal(req.headers.get('Cookie'),null);assert.equal(req.headers.get('Authorization'),null);return Response.json({public:true})}
   assert.equal(req.method,'POST');assert.equal(req.headers.get('Authorization'),null)
   if(u.pathname==='/login'){
    assert.deepEqual(await req.json(),{name:username,password:accountPassword,emptyA:'',emptyB:''});assert.equal(req.headers.get('Cookie'),'fixture_session=; fixture_empty=')
    if(hold)await hold
    return denyLogin?new Response('',{status:403}):Response.json({code:0,data:{token}})
   }
   assert.equal(u.pathname,'/account');assert.deepEqual(await req.json(),{});assert.equal(req.headers.get('Cookie'),'fixture_session='+token+'; fixture_empty=')
   return denyStatus?Response.json({code:1,data:{}}):Response.json({code:0,data:{id:identity}})
  }}),telemetry:{enabled:false}})
 t.after(()=>mf.dispose())
 const root=(await mf.ready).origin;assert.match(root,/^https:\/\/127\.0\.0\.1:/)
 const db=await mf.getD1Database('DB')
 // Undici dispatchFetch sets Sec-Fetch-Mode=cors itself. To exercise
 // top-level navigation metadata without weakening the application, use
 // exact raw HTTPS requests to the disposable loopback server.
 const navigate=(path,headers={},body)=>new Promise((resolve,reject)=>{
  const request=httpsRequest(root+path,{method:body===undefined?'GET':'POST',rejectUnauthorized:false,headers},response=>{
   const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>resolve(new Response(Buffer.concat(chunks),{status:response.statusCode,headers:response.headers})))
  });request.on('error',reject);request.end(body)
 })
 const req=(path,body,ck='',options={})=>options['Sec-Fetch-Mode']?navigate(path,{Cookie:ck,...options}):mf.dispatchFetch(root+path,{redirect:'manual',method:body===undefined?'GET':'POST',headers:{Cookie:ck,...(body===undefined?{}:{Origin:root,'Content-Type':'application/json'}),...options},...(body===undefined?{}:{body:JSON.stringify(body)})})
 // Real runtime v5 initializes. Candidate v6 is a separately approved,
 // explicit migration only, never silently applied by ordinary public reads.
 const first=await req('/api/read/sources');assert.equal(first.status,200)
 assert.equal((await db.prepare("SELECT value FROM site_config WHERE key='_schema_version'").first()).value,'5')
 assert.equal(await db.prepare("SELECT name FROM sqlite_master WHERE name='personal_reader_book_session'").first(),null)
 await db.prepare("INSERT INTO book_sources (id,name,source_url,rule_json,enabled,is_special,created_at) VALUES (1,?,?,?,1,1,1)").bind('fixture special book',sourceUrl,JSON.stringify({searchUrl:origin+'/probe'})).run()
 if(migrate)for(let i=0;i<2;i++)for(const sql of statements)await db.prepare(sql).run()
 const authorize=async()=>{const signed=await req('/api/auth/login',{password});assert.equal(signed.status,200);return cookie(signed)}
 const open=async admin=>{const r=await req('/api/reader-private/open',{},admin);assert.equal(r.status,200);return admin+'; '+cookie(r)}
 const submit=(ck,destination=origin,extra={})=>navigate(base+'/login',{Cookie:ck,Origin:root,'Content-Type':'application/x-www-form-urlencoded',...nav,...extra},new URLSearchParams({username,password:accountPassword,destination,consent:'yes'}).toString())
 return {db,mf,root,req,authorize,open,submit,calls,denyStatus(){denyStatus=true},denyLogin(){denyLogin=true},holdLogin(){hold=new Promise(r=>{release=r})},releaseLogin(){release?.();hold=null}}
}
test('real app candidate default-off and no migration: no provider access',async t=>{
 const f=await fixture(t,{enabled:false,migrate:false})
 const admin=await f.authorize()
 assert.deepEqual(await(await f.req(base+'/status',undefined,admin)).json(),{state:'disabled'})
 assert.equal((await f.submit(admin)).status,403)
 assert.deepEqual(f.calls,[])
})
test('unregistered or missing explicit schema fails closed',async t=>{
 const f=await fixture(t,{configure:false,migrate:false}),admin=await f.authorize()
 assert.deepEqual(await(await f.req(base+'/status',undefined,admin)).json(),{state:'unconfigured'})
 assert.deepEqual(f.calls,[])
})
test('enabled registry without migration refuses private login rather than creating tables',async t=>{
 const f=await fixture(t,{migrate:false}),admin=await f.authorize()
 const state=await f.req(base+'/status',undefined,admin);assert.equal(state.status,503);assert.deepEqual(await state.json(),{state:'unavailable'})
 assert.equal(await f.db.prepare("SELECT name FROM sqlite_master WHERE name='personal_reader_book_session'").first(),null)
 assert.deepEqual(f.calls,[])
})
test('real app private book account: encrypted source/reader-bound grant, explicit verify, revoke, public scope unchanged',async t=>{
 const f=await fixture(t)
 assert.equal((await f.req(base+'/status')).status,401)
 const admin=await f.authorize()
 assert.equal((await f.req(base+'/status',undefined,admin)).headers.get('Cache-Control'),'private, no-store')
 assert.deepEqual(await(await f.req(base+'/status',undefined,admin)).json(),{state:'reader-disabled',destination:origin})
 assert.equal((await f.req('/api/reader-private/settings',{enabled:true},admin)).status,200)
 assert.equal((await f.req(base+'/status',undefined,admin)).status,200)
 assert.equal((await(await f.req(base+'/status',undefined,admin)).json()).state,'reader-required')
 assert.equal((await f.submit(admin)).status,403)
 const a=await f.open(admin),b=await f.open(admin)
 const before=await f.db.prepare('SELECT * FROM book_sources WHERE id=1').first()
 assert.equal((await f.req(base+'/login-page',undefined,a)).status,403)
 const page=await f.req(base+'/login-page',undefined,a,nav)
 assert.equal(page.status,200,await page.clone().text());assert.match(page.headers.get('Content-Security-Policy'),/default-src 'none';.*frame-ancestors 'none'/)
 assert.equal(page.headers.get('Cross-Origin-Opener-Policy'),'noopener-allow-popups');assert.equal(page.headers.get('X-Frame-Options'),'DENY')
 assert.equal(page.headers.get('Referrer-Policy'),'same-origin');assert.match(await page.text(),/fixture-provider\.example\.com/)
 assert.equal((await f.submit(a,'https://wrong.example.com')).status,400)
 assert.equal((await f.submit(a,origin,{Origin:'https://wrong.example.com'})).status,403)
 assert.equal((await f.submit(a,origin,{'Sec-Fetch-Mode':'cors'})).status,403)
 assert.deepEqual(f.calls,[])
 await f.db.prepare("UPDATE book_sources SET headers='{\"Authorization\":\"fixture-old-token\"}' WHERE id=1").run()
 assert.equal((await(await f.req(base+'/status',undefined,a)).json()).state,'legacy-conflict')
 assert.equal((await f.submit(a)).status,403)
 await f.db.prepare('UPDATE book_sources SET headers=NULL WHERE id=1').run()
 const [one,two]=await Promise.all([f.submit(a),f.submit(a)])
 assert.deepEqual([one.status,two.status].sort(),[303,409])
 assert.equal((one.status===303?one:two).headers.get('Location'),base+'/login-result')
 assert.deepEqual(f.calls,['/login','/account'])
 const result=await f.req(base+'/login-result',undefined,a,nav);assert.match(await result.text(),/账号状态已验证/);assert.equal(result.headers.get('Referrer-Policy'),'no-referrer')
 const status=await(await f.req(base+'/status',undefined,a)).json();assert.equal(status.state,'verified');assert.ok(status.expiresAt-status.verifiedAt<=900)
 assert.equal((await(await f.req(base+'/status',undefined,b)).json()).state,'ready')
 assert.equal((await f.req(base+'/verify',{},b)).status,409)
 const row=await f.db.prepare('SELECT * FROM personal_reader_book_session').first()
 assert.match(row.token_box,/^v1\./);assert.ok(!JSON.stringify(row).includes(token));assert.ok(!JSON.stringify(row).includes(username));assert.ok(!JSON.stringify(row).includes(accountPassword));assert.ok(!JSON.stringify(row).includes(identity))
 assert.deepEqual(await f.db.prepare('SELECT * FROM book_sources WHERE id=1').first(),before)
 const sign=await f.req('/api/read/sign',{base:origin,sourceId:1});assert.equal(sign.status,200);const {key}=await sign.json()
 const probe=await f.req('/proxy/fetch?k='+encodeURIComponent(key)+'&u='+encodeURIComponent(origin+'/probe'));assert.equal(probe.status,200)
 assert.deepEqual(f.calls,['/login','/account','/probe'])
 // The status read is local-only; explicit recheck uses the sealed cookie.
 await f.db.prepare('UPDATE personal_reader_book_session SET retry_at=0').run()
 assert.equal((await f.req(base+'/verify',{},a)).status,200)
 assert.deepEqual(f.calls,['/login','/account','/probe','/account'])
 assert.equal((await(await f.req(base+'/status',undefined,a)).json()).expiresAt,status.expiresAt)
 await f.db.prepare('UPDATE personal_reader_book_session SET retry_at=0').run()
 f.denyStatus()
 assert.equal((await f.req(base+'/verify',{},a)).status,409)
 assert.equal((await f.db.prepare('SELECT token_box FROM personal_reader_book_session').first()).token_box,null)
 assert.equal((await f.req(base+'/revoke',{},a)).status,200)
 assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM personal_reader_book_session').first()).n,0)
})
test('real app private vault expiration, tamper, source edits and reader logout fail closed',async t=>{
 const f=await fixture(t)
 const admin=await f.authorize();await f.req('/api/reader-private/settings',{enabled:true},admin);const a=await f.open(admin)
 assert.equal((await f.submit(a)).status,303)
 const firstCalls=f.calls.length
 // Invalid sealed token is never sent to the provider.
 await f.db.prepare("UPDATE personal_reader_book_session SET token_box='v1.bad.invalid',retry_at=0").run()
 assert.equal((await f.req(base+'/verify',{},a)).status,409);assert.equal(f.calls.length,firstCalls)
 await f.req(base+'/revoke',{},a)
 assert.equal((await f.submit(a)).status,303)
 await f.db.prepare('UPDATE personal_reader_book_session SET expires_at=0').run()
 assert.equal((await(await f.req(base+'/status',undefined,a)).json()).state,'expired')
 assert.equal((await f.db.prepare('SELECT token_box FROM personal_reader_book_session').first()).token_box,null)
 await f.req(base+'/revoke',{},a);assert.equal((await f.submit(a)).status,303)
 await f.db.prepare('UPDATE book_sources SET is_special=0 WHERE id=1').run()
 assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM personal_reader_book_session').first()).n,0)
 assert.equal((await(await f.req(base+'/status',undefined,a)).json()).state,'unsupported')
 await f.db.prepare('UPDATE book_sources SET is_special=1 WHERE id=1').run()
 assert.equal((await f.submit(a)).status,303)
 assert.equal((await f.req('/api/reader-private/exit',{},a)).status,200)
 assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM personal_reader_book_session').first()).n,0)
 assert.equal((await f.req(base+'/verify',{},a)).status,403)
})
for(const action of ['revoke','source-change','reader-exit'])test('in-flight explicit login cannot survive '+action,async t=>{
 const f=await fixture(t)
 const admin=await f.authorize();await f.req('/api/reader-private/settings',{enabled:true},admin);const a=await f.open(admin)
 f.holdLogin();t.after(()=>f.releaseLogin())
 const pending=f.submit(a)
 try{
  for(let i=0;i<100&&f.calls.length===0;i++)await pause(25)
  assert.deepEqual(f.calls,['/login'])
  if(action==='source-change')await f.db.prepare('UPDATE book_sources SET enabled=0 WHERE id=1').run()
  else if(action==='reader-exit')assert.equal((await f.req('/api/reader-private/exit',{},a)).status,200)
  else assert.equal((await f.req(base+'/revoke',{},a)).status,200)
 }finally{f.releaseLogin()}
 const done=await pending;assert.equal(done.status,303)
 assert.deepEqual(f.calls,['/login'],'no account status after local revocation/source change')
 assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM personal_reader_book_session').first()).n,0)
})
test('real Chrome HTTPS top-level form only: no opener/scripts, real form Origin, private result no credential reflection',{skip:process.env.GITHUB_ACTIONS!=='true'&&process.env.MOE_ACCOUNT_CHROME!=='1'},async t=>{
 const f=await fixture(t)
 const driver=spawn('chromedriver',['--port=9527','--allowed-ips=127.0.0.1'],{stdio:'ignore'}),endpoint='http://127.0.0.1:9527'
 t.after(()=>driver.kill())
 async function wd(p,body,method=body===undefined?'GET':'POST'){const r=await fetch(endpoint+p,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000)});const {value}=await r.json();if(!r.ok||value?.error)throw Error('WebDriver failed: '+(value?.error||r.status));return value}
 let ready=false;for(let i=0;i<60;i++){try{if((await wd('/status')).ready){ready=true;break}}catch{}await pause(100)}assert.ok(ready)
 const s=await wd('/session',{capabilities:{alwaysMatch:{browserName:'chrome',acceptInsecureCerts:true,pageLoadStrategy:'eager',timeouts:{pageLoad:20000,script:10000,implicit:0},'goog:chromeOptions':{args:['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--no-default-browser-check','--disable-component-update','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost','--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1']}}}})
 const id=s.sessionId,call=(p,b)=>wd('/session/'+id+p,b),js=script=>call('/execute/sync',{script,args:[]})
 t.after(()=>wd('/session/'+id,undefined,'DELETE').catch(()=>{}))
 const elem=async selector=>(await call('/element',{using:'css selector',value:selector}))['element-6066-11e4-a52e-4f735466cecf']
 await call('/url',{url:f.root+'/admin'})
 // Actual browser fetches the real admin and independent reader APIs on
 // its local HTTPS site; credentials here are purpose-built fixture only.
 const ok=await call('/execute/async',{script:`const done=arguments[0];(async()=>{for(const [url,body] of [['/api/auth/login',{password:${JSON.stringify(password)}}],['/api/reader-private/settings',{enabled:true}],['/api/reader-private/open',{}]]){const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(!res.ok){done(res.status);return}}done(200)})().catch(()=>done(0))`,args:[]})
 assert.equal(ok,200)
 await call('/element/'+await elem('#open-private')+'/click',{})
 let handles=[];for(let i=0;i<80;i++){handles=await call('/window/handles');if(handles.length===2)break;await pause(100)}
 assert.equal(handles.length,2)
 const old=await call('/window');await call('/window',{handle:handles.find(x=>x!==old)})
 for(let i=0;i<80;i++){if(await js('return !!document.querySelector("input[name=username]")'))break;await pause(100)}
 assert.equal(await js('return window.opener===null && window.top===window && !document.querySelector("script,iframe")'),true)
 await call('/element/'+await elem('input[name=username]')+'/value',{text:username})
 await call('/element/'+await elem('input[name=password]')+'/value',{text:accountPassword})
 await call('/element/'+await elem('input[name=consent]')+'/click',{})
 await call('/element/'+await elem('form button')+'/click',{})
 for(let i=0;i<100;i++){if(await js('return document.body.textContent.includes("账号状态已验证")'))break;await pause(100)}
 assert.equal(await js('return document.body.textContent.includes("账号状态已验证") && window.opener===null && !document.querySelector("input,script")'),true)
 const text=await js('return document.body.textContent');for(const secret of [username,accountPassword,token,identity])assert.ok(!text.includes(secret))
 assert.deepEqual(f.calls,['/login','/account'])
 console.log('PASS real Chrome clean personal book credential document, actual Worker, independent reader and fixed synthetic provider; Chrome',s.capabilities.browserVersion)
})
