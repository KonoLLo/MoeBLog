import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {readFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {setTimeout as pause} from 'node:timers/promises'
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {providerFixture} from './provider.mjs'

const bundle=await build({entryPoints:['tests/fixtures/reader-oauth/worker.ts'],bundle:true,write:false,format:'esm',platform:'browser',conditions:['workerd','worker','browser'],target:'es2022'})
const schemaBundle=await build({entryPoints:['src/lib/readerOAuthStore.ts'],bundle:true,write:false,format:'esm',platform:'node'})
const {READER_OAUTH_SCHEMA}=await import('data:text/javascript;base64,'+Buffer.from(schemaBundle.outputFiles[0].contents).toString('base64'))
const v5=await readFile(new URL('../reader-session/schema.sql',import.meta.url),'utf8')
const ui=await readFile(new URL('./client.js',import.meta.url),'utf8')
const password='synthetic-oauth-admin-only',prefix='/api/reader-private/oauth/authorized-reader'
const cookie=r=>r.headers.get('Set-Cookie')?.split(';')[0]
async function fixture(t,secure=true){
  let now=30000,unexpected=0;const outbound=[],trace=[]
  const provider=await providerFixture()
  const mf=new Miniflare({...convertV4MiniflareOptions({host:'127.0.0.1',port:0,modules:true,script:bundle.outputFiles[0].text,
    compatibilityDate:'2026-12-01',d1Databases:{DB:'isolated-oauth-db'},kvNamespaces:{CACHE:'isolated-oauth-cache'},
    bindings:{ADMIN_PASSWORD:password,SESSION_SECRET:'synthetic-oauth-admin-secret',STREAM_SECRET:'synthetic-oauth-stream-secret',FIXTURE_OAUTH_KEY:randomBytes(32).toString('base64url'),FIXTURE_PROVIDER_BROWSER:provider.origin,FIXTURE_SECURE:secure},
    serviceBindings:{ASSETS:async()=>new Response('',{status:404}),FIXTURE_CLOCK:async()=>new Response(String(now)),FIXTURE_UI:async()=>new Response(ui,{headers:{'Content-Type':'text/javascript;charset=utf-8'}}),FIXTURE_TRACE:async r=>{trace.push(await r.json());return new Response('ok')}},
    outboundService:async r=>{
      const u=new URL(r.url)
      outbound.push({path:u.pathname,cookie:!!r.headers.get('Cookie'),referer:!!r.headers.get('Referer'),cacheNoStore:r.headers.get('Cache-Control')==='no-store'})
      if(u.origin!=='https://provider.example.org'||!['/token','/me','/chapter','/revoke'].includes(u.pathname)){unexpected++;return new Response('',{status:403})}
      assert.equal(r.headers.get('Cookie'),null)
      assert.equal(r.headers.get('Referer'),null)
      assert.equal(r.headers.get('Cache-Control'),'no-store')
      const headers=new Headers()
      for(const name of ['Authorization','Content-Type','Accept','Cache-Control']){const val=r.headers.get(name);if(val)headers.set(name,val)}
      return fetch(provider.serverOrigin+u.pathname+u.search,{method:r.method,headers,body:r.method==='POST'?await r.text():undefined,redirect:'manual'})
    }
  }),telemetry:{enabled:false}})
  t.after(async()=>{try{assert.equal(unexpected,0,'no external request outside the exact registered fixture')}finally{try{await mf.dispose()}finally{await provider.close()}}})
  const root=(await mf.ready).origin,db=await mf.getD1Database('DB')
  provider.reader(root)
  await db.batch(v5.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)))
  await db.batch(READER_OAUTH_SCHEMA.map(s=>db.prepare(s)))
  // Candidate schema is idempotent locally, never an official migration.
  await db.batch(READER_OAUTH_SCHEMA.map(s=>db.prepare(s)))
  await db.prepare('INSERT INTO personal_reader_owner(slot,owner_id,enabled) VALUES(1,?,1)').bind('synthetic-owner').run()
  const req=(path,body,cookie='')=>mf.dispatchFetch(root+path,body===undefined?{headers:{Cookie:cookie},redirect:'manual'}:{method:'POST',headers:{Origin:root,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body),redirect:'manual'})
  const open=async admin=>{
    const response=await req('/api/reader-private/open',{},admin);assert.equal(response.status,200)
    assert.match(response.headers.get('Set-Cookie'),/SameSite=Strict/)
    return admin+'; '+cookie(response)
  }
  const authorize=async reader=>{
    const response=await mf.dispatchFetch(root+prefix+'/start',{method:'POST',headers:{Origin:root,'Content-Type':'application/x-www-form-urlencoded',Cookie:reader},body:'',redirect:'manual'})
    assert.equal(response.status,303)
    const association=cookie(response)
    assert.match(response.headers.get('Set-Cookie'),/HttpOnly/)
    assert.match(response.headers.get('Set-Cookie'),/SameSite=Lax/)
    if(secure)assert.match(response.headers.get('Set-Cookie'),/Secure/)
    assert.match(response.headers.get('Set-Cookie'),/Path=\/api\/reader-private\/oauth\/callback\/authorized-reader/)
    const address=new URL(response.headers.get('Location'));assert.equal(address.origin,provider.origin)
    const consent=await fetch(provider.serverOrigin+address.pathname+address.search)
    assert.equal(consent.status,200)
    const result=await fetch(provider.serverOrigin+'/approve',{method:'POST',body:new URLSearchParams({id:consent.headers.get('x-fixture-approval-id')}),redirect:'manual'})
    assert.equal(result.status,303)
    const callback=new URL(result.headers.get('Location'));assert.equal(callback.origin,root)
    return {association,callback:callback.pathname+callback.search,state:callback.searchParams.get('state')}
  }
  return {mf,root,db,req,open,authorize,provider,outbound,trace,advance:s=>{now+=s}}
}

test('真实 Workerd OAuth候选：D1一次性state与浏览器/session绑定，回站激活、私有章、加密token、撤销/过期/epoch',async t=>{
  const f=await fixture(t),{req,db,provider}=f
  assert.equal((await req('/api/read/sources')).status,200)
  const login=await req('/api/auth/login',{password});assert.equal(login.status,200)
  const admin=cookie(login),a=await f.open(admin),b=await f.open(admin)
  assert.equal((await req(prefix+'/start',{},admin)).status,403)
  assert.equal((await req('/api/reader-private/oauth/unregistered/start',{},a)).status,404)
  assert.equal((await req(prefix+'/start',{url:'https://wrong.example.org'},a)).status,400)
  for(const supplied of [undefined,'null','https://wrong.example.org']){
    const headers={'Content-Type':'application/x-www-form-urlencoded',Cookie:a,...(supplied===undefined?{}:{Origin:supplied})}
    assert.equal((await f.mf.dispatchFetch(f.root+prefix+'/start',{method:'POST',headers,body:'',redirect:'manual'})).status,403)
  }
  assert.equal(provider.calls.length,0,'untrusted/null Origin never calls provider')
  assert.equal((await req(prefix+'/chapter/chapter-1',undefined,a)).status,403)
  const first=await f.authorize(a)
  assert.equal((await req(prefix+'/start',{},a)).status,409)
  const pending=await db.prepare('SELECT state_hash,browser_hash,verifier_box,grant_box FROM personal_reader_oauth').first()
  assert.notEqual(pending.state_hash,first.state);assert.equal(pending.state_hash.length,64);assert.equal(pending.browser_hash.length,64);assert.match(pending.verifier_box,/^v1\./);assert.equal(pending.grant_box,null)
  const before=provider.calls.length
  assert.equal((await req(first.callback)).status,403)
  assert.equal((await req(first.callback,undefined,'fixture_oauth_assoc='+'A'.repeat(43))).status,403)
  assert.equal(provider.calls.length,before,'no provider call without browser association')
  const raced=await Promise.all([req(first.callback,undefined,first.association),req(first.callback,undefined,first.association)])
  assert.deepEqual(raced.map(r=>r.status).sort(),[303,403],JSON.stringify({calls:provider.calls,outbound:f.outbound,phase:await db.prepare('SELECT phase FROM personal_reader_oauth').first()}))
  const success=raced.find(r=>r.status===303)
  assert.equal(success.headers.get('Location'),'/__fixture/oauth')
  assert.ok(!/moehub_session|fixture_oauth_reader/.test(success.headers.get('Set-Cookie')??''),'callback must never issue user identity')
  assert.equal((await req(first.callback,undefined,first.association)).status,403)
  assert.equal(provider.calls.filter(x=>x[1]==='/token').length,1)
  const sealed=await db.prepare('SELECT phase,verifier_box,grant_box FROM personal_reader_oauth').first()
  assert.equal(sealed.phase,'ready');assert.equal(sealed.verifier_box,null);assert.match(sealed.grant_box,/^v1\./);assert.ok(!sealed.grant_box.includes(provider.tokenValues[0]))
  assert.deepEqual(await (await req(prefix+'/status',undefined,a)).json(),{status:'ready'})
  assert.equal((await req(prefix+'/chapter/chapter-1',undefined,a)).status,403)
  assert.equal((await req(prefix+'/confirm',{},admin)).status,403)
  assert.equal((await req(prefix+'/confirm',{},b)).status,403)
  assert.equal((await req(prefix+'/confirm',{},a)).status,200)
  assert.equal((await req(prefix+'/confirm',{},a)).status,403)
  const chapter=await req(prefix+'/chapter/chapter-1',undefined,a)
  assert.equal(chapter.status,200);assert.match(chapter.headers.get('Cache-Control'),/no-store/)
  const body=await chapter.json();assert.equal(body.title,'独立提供方授权章节');assert.match(body.content,/仅文字/);assert.ok(!JSON.stringify(body).includes(provider.tokenValues[0]))
  assert.equal((await req(prefix+'/chapter/chapter-1',undefined,b)).status,403)
  assert.equal((await req(prefix+'/chapter/invalid%2Furl',undefined,a)).status,503)
  assert.deepEqual(await (await req(prefix+'/exit',{},a)).json(),{closed:true,providerRevoked:true})
  assert.equal((await req(prefix+'/chapter/chapter-1',undefined,a)).status,403)
  const second=await f.authorize(b)
  assert.equal((await req(second.callback,undefined,second.association)).status,303)
  assert.equal((await req(prefix+'/confirm',{},b)).status,200)
  assert.equal((await req(prefix+'/chapter/chapter-1',undefined,b)).status,200)
  f.advance(121);const beforeExpired=provider.calls.length
  assert.equal((await req(prefix+'/chapter/chapter-1',undefined,b)).status,403)
  assert.equal(provider.calls.length,beforeExpired,'expired local grant must not call provider')
  assert.deepEqual(await(await req(prefix+'/status',undefined,b)).json(),{status:'none'})
  const third=await f.authorize(a)
  await db.prepare("INSERT INTO site_config(key,value,updated_at) VALUES('session_epoch','1',0) ON CONFLICT(key) DO UPDATE SET value='1'").run()
  const afterEpoch=provider.calls.length
  assert.equal((await req(third.callback,undefined,third.association)).status,403)
  assert.equal(provider.calls.length,afterEpoch,'old epoch must not exchange a code')
  assert.equal((await req(prefix+'/chapter/chapter-1',undefined,a)).status,403)
  assert.equal((await req('/api/read/sources')).status,200)
})

test('真实双Chrome：跨独立provider consent/redirect、回调验证、原 reader 激活、正文及退出隔离',{skip:process.env.GITHUB_ACTIONS!=='true'&&process.env.MOE_ACCOUNT_CHROME!=='1'},async t=>{
  const f=await fixture(t,false),port=9523,driver=spawn('chromedriver',['--port='+port,'--allowed-ips=127.0.0.1'],{stdio:'ignore'}),endpoint='http://127.0.0.1:'+port,sessions=[]
  t.after(()=>driver.kill())
  const wd=async(p,body,method=body===undefined?'GET':'POST')=>{
    try{const r=await fetch(endpoint+p,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000)});const {value}=await r.json();if(!r.ok||value?.error)throw Error(value?.error||String(r.status));return value}
    catch(e){throw Error('WebDriver operation failed: '+e.name+': '+e.message)}
  }
  t.after(async()=>{for(const session of sessions)await wd('/session/'+session,undefined,'DELETE').catch(()=>{})})
  let ready=false;for(let i=0;i<60;i++){try{if((await wd('/status')).ready){ready=true;break}}catch{}await pause(100)}assert.ok(ready)
  async function browser(){
    const s=await wd('/session',{capabilities:{alwaysMatch:{browserName:'chrome',pageLoadStrategy:'eager',timeouts:{pageLoad:20000,script:10000,implicit:0},'goog:chromeOptions':{args:['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--no-default-browser-check','--disable-component-update','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost','--host-resolver-rules=MAP localhost 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']}}}})
    const session=s.sessionId;sessions.push(session)
    const call=(p,body)=>wd('/session/'+session+p,body),js=script=>call('/execute/sync',{script,args:[]})
    const elem=async selector=>(await call('/element',{using:'css selector',value:selector}))['element-6066-11e4-a52e-4f735466cecf']
    const click=async selector=>call('/element/'+await elem(selector)+'/click',{})
    const wait=async(script,label)=>{for(let i=0;i<100;i++){if(await js(script))return;await pause(100)}throw Error('missing OAuth browser state '+label+' '+JSON.stringify({page:await js('return {origin:location.origin,path:location.pathname,consent:!!document.querySelector("#approve"),unavailable:document.body?.textContent?.includes("private OAuth unavailable"),outerDenied:document.body?.textContent?.includes("origin denied"),errorPage:!!document.querySelector("#main-frame-error")}'),calls:f.provider.calls,routeTrace:f.trace}))}
    const text=(sel,value)=>wait('return document.querySelector('+JSON.stringify(sel)+')?.textContent.includes('+JSON.stringify(value)+')',value)
    await call('/url',{url:f.root+'/__fixture/oauth'});await call('/element/'+await elem('#password')+'/value',{text:password});await click('#login');await text('#reader-status','管理员已登录')
    await click('#reader-open');await text('#reader-status','私人会话已开启')
    return {click,wait,text,js,navigate:path=>call('/url',{url:f.root+path}),version:s.capabilities.browserVersion}
  }
  const a=await browser(),b=await browser()
  await a.click('#oauth-read');await a.text('#oauth-output','请求未授权')
  // The same exact form on a no-referrer initiating page sends an opaque
  // Origin in Chromium; the strict server gate must refuse it without calling
  // the provider. The ordinary private initiation page is same-origin only.
  await a.navigate('/__fixture/oauth-no-referrer')
  const deniedBefore=f.provider.calls.length
  await a.click('#oauth-start')
  await a.wait('return document.body?.textContent.includes("origin denied")','opaque Origin denied')
  assert.equal(f.provider.calls.length,deniedBefore)
  assert.ok(f.trace.some(r=>r.path===prefix+'/start'&&r.status===403&&['null','missing'].includes(r.originDisposition)))
  await a.navigate('/__fixture/oauth')
  await a.click('#oauth-start')
  await a.wait('return location.origin==='+JSON.stringify(f.provider.origin)+'&&!!document.querySelector("#approve")','independent provider consent')
  await a.click('#approve')
  await a.wait('return location.origin==='+JSON.stringify(f.root)+'&&location.pathname==="/__fixture/oauth"&&location.search===""','callback scrubbed')
  await a.click('#oauth-status');await a.text('#oauth-output','ready')
  await a.click('#oauth-read');await a.text('#oauth-output','请求未授权')
  await b.click('#oauth-confirm');await b.text('#oauth-output','请求未授权')
  await a.click('#oauth-confirm');await a.text('#oauth-output','已激活')
  await a.click('#oauth-read');await a.text('#oauth-output','正文可读');await a.text('#chapter','独立服务的授权正文 <img src=')
  assert.equal(await a.js('return document.querySelector("#chapter img")!==null'),false,'render provider text as literal')
  await b.click('#oauth-read');await b.text('#oauth-output','请求未授权')
  // Second browser has to authorize independently; first browser logout
  // must not revoke or transfer the second browser's grant.
  await b.click('#oauth-start')
  await b.wait('return location.origin==='+JSON.stringify(f.provider.origin)+'&&!!document.querySelector("#approve")','second independent consent')
  await b.click('#approve')
  await b.wait('return location.origin==='+JSON.stringify(f.root)+'&&location.pathname==="/__fixture/oauth"&&location.search===""','second callback scrubbed')
  await b.click('#oauth-confirm');await b.text('#oauth-output','已激活')
  await b.click('#oauth-read');await b.text('#oauth-output','正文可读')
  await a.click('#oauth-exit');await a.text('#oauth-output','本地与提供方已撤销')
  await a.click('#oauth-read');await a.text('#oauth-output','请求未授权')
  await b.click('#oauth-read');await b.text('#oauth-output','正文可读')
  f.advance(121);await b.click('#oauth-status');await b.text('#oauth-output','none')
  await b.click('#oauth-read');await b.text('#oauth-output','请求未授权')
  console.log('PASS actual two Chrome private reader OAuth redirect, independent provider consent, callback scrub, owner activation, literal authorized text and isolated revocation; Chrome',a.version)
})
