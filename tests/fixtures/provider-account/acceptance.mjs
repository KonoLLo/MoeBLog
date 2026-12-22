// Existing auth integration job imports this test-only entry; no new runner.
import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import {readFile} from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'

const bundle=await build({entryPoints:['tests/fixtures/provider-account/worker.ts'],bundle:true,write:false,format:'esm',platform:'browser',conditions:['workerd','worker','browser'],target:'es2022'})
const ui=await build({entryPoints:['tests/fixtures/provider-account/form-client.ts'],bundle:true,write:false,format:'iife',platform:'browser',target:'es2022'})
const password='synthetic-account-poc-password'
const path='/api/reader-private/account',page='/__fixture/account'
const schema=await readFile(new URL('../reader-session/schema.sql',import.meta.url),'utf8')
async function fixture(t){
  let clock=1000, outbound=0
  const grants=new Map(),events=[]
  const mf=new Miniflare({...convertV4MiniflareOptions({
    modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-12-01',host:'127.0.0.1',port:0,
    d1Databases:{DB:'fixture-account-database'},kvNamespaces:{CACHE:'fixture-account-cache'},
    bindings:{ADMIN_PASSWORD:password,SESSION_SECRET:'fixture-only-session-secret',STREAM_SECRET:'fixture-only-stream-secret'},
    serviceBindings:{
      ASSETS:async()=>new Response('',{status:404}),
      FIXTURE_UI:async request=>{assert.equal(request.url,'https://fixture-ui.invalid/form.js');return new Response(ui.outputFiles[0].text,{headers:{'Content-Type':'text/javascript; charset=utf-8'}})},
      FIXTURE_CLOCK:async request=>{
        assert.equal(request.url,'https://fixture-clock.invalid/now')
        return new Response(String(clock))
      },
      FIXTURE_PROVIDER:async request=>{
        const url=new URL(request.url)
        assert.equal(url.origin,'https://fixture-provider.invalid')
        assert.equal(request.method,'POST')
        assert.ok(['/authorize','/verify','/revoke'].includes(url.pathname))
        const input=await request.json()
        events.push(url.pathname)
        if(url.pathname==='/authorize'){
          assert.deepEqual(input,{})
          const grant=randomUUID(),expiresAt=clock+45
          grants.set(grant,{subject:'fixture-reader',scope:'fixture.read',expiresAt})
          return Response.json({ok:true,grant,...grants.get(grant)})
        }
        assert.deepEqual(Object.keys(input),['grant'])
        if(url.pathname==='/revoke'){grants.delete(input.grant);return Response.json({ok:true})}
        const item=grants.get(input.grant)
        return Response.json(item&&item.expiresAt>clock?{ok:true,...item}:{ok:false})
      }
    },
    outboundService:async()=>{outbound++;assert.fail('fixture must not access an external network')}
  }),telemetry:{enabled:false}})
  t.after(async()=>{try{assert.equal(outbound,0)}finally{await mf.dispose()}})
  const db=await mf.getD1Database('DB')
  await db.batch(schema.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)))
  await db.prepare('INSERT INTO personal_reader_owner(slot,owner_id,enabled) VALUES(1,?,1)').bind('synthetic-owner-principal').run()
  return {mf,db,events,grants,advance(seconds){clock+=seconds}}
}
const extract=r=>r.headers.get('Set-Cookie')?.split(';')[0]
async function caller(mf){
  const root=(await mf.ready).origin
  const req=(endpoint,body,cookie='')=>mf.dispatchFetch(root+endpoint,body===undefined?{headers:{Cookie:cookie}}:{method:'POST',headers:{Origin:root,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body)})
  return req
}
test('合成个人阅读授权：真实 Worker 管理门、确认、验证、独立浏览器、过期、退出',async t=>{
  const f=await fixture(t),req=await caller(f.mf)
  assert.equal((await req(path+'/read')).status,401)
  assert.equal((await req(path+'/begin',{})).status,401)
  const login=await req('/api/auth/login',{password})
  assert.equal(login.status,200)
  const admin=extract(login)
  assert.ok(admin)
  assert.equal((await req('/api/read/sources')).status,200,'public catalog unchanged')
  assert.equal((await req(path+'/begin',{unexpected:'synthetic-value'},admin)).status,400)
  assert.equal((await req(path+'/begin',{},admin)).status,403)
  const opened=await req(path+'/open',{},admin)
  assert.equal(opened.status,200)
  const owner=extract(opened)
  const browser=admin+'; '+owner
  const begin=await req(path+'/begin',{},browser)
  assert.equal(begin.status,200)
  const {state}=await begin.json()
  assert.ok(owner&&state)
  assert.match(opened.headers.get('Set-Cookie'),/HttpOnly/i)
  assert.match(opened.headers.get('Set-Cookie'),/SameSite=Strict/i)
  // The same existing admin gate is not an independent reader authorization.
  assert.equal((await req(path+'/approve',{state},admin)).status,403)
  assert.equal((await req(path+'/read',undefined,admin)).status,403)
  assert.equal((await req(path+'/approve',{state:'wrong'},browser)).status,403)
  assert.deepEqual(await (await req(path+'/status',undefined,browser)).json(),{verified:false})
  assert.equal((await req(path+'/approve',{state},browser)).status,200)
  assert.equal((await req(path+'/approve',{state},browser)).status,403)
  assert.deepEqual(await (await req(path+'/status',undefined,browser)).json(),{verified:true})
  const reading=await req(path+'/read',undefined,browser)
  assert.equal(reading.status,200);assert.match((await reading.json()).chapter,/原创合成正文/)
  assert.match(reading.headers.get('Cache-Control'),/no-store/)
  assert.equal((await req(path+'/read',undefined,admin)).status,403)
  f.advance(46)
  assert.deepEqual(await (await req(path+'/status',undefined,browser)).json(),{verified:false})
  assert.equal((await req(path+'/read',undefined,browser)).status,403)
  const renewed=await req(path+'/begin',{},browser)
  const browser2=browser
  assert.equal((await req(path+'/approve',{state:(await renewed.json()).state},browser2)).status,200)
  assert.equal((await req(path+'/exit',{},browser2)).status,200)
  assert.equal((await req(path+'/read',undefined,browser2)).status,403)
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM personal_reader_session').first()).n,0)
  assert.ok(f.events.includes('/revoke'))
  assert.equal(f.grants.size,0)
  // No fixture endpoints in production entrance: app delegation only has
  // exact existing auth/public endpoints, and no proxy source configuration.
  assert.equal((await req('/api/read/sources')).status,200)
})

test('真实 Chrome 合成个人阅读授权：显式确认、正文、两浏览器、过期、退出',{skip:process.env.GITHUB_ACTIONS!=='true'&&process.env.MOE_ACCOUNT_CHROME!=='1'},async t=>{
  const f=await fixture(t),root=(await f.mf.ready).origin
  assert.match(root,/^http:\/\/127\.0\.0\.1:\d+$/)
  const port=9519,driver=spawn('chromedriver',['--port='+port,'--allowed-ips=127.0.0.1'],{stdio:'ignore'})
  t.after(()=>driver.kill())
  const endpoint='http://127.0.0.1:'+port,sessions=[]
  async function wd(p,body,method=body===undefined?'GET':'POST'){
    // Finite command timeout with safe command-only diagnostic (no body or
    // IDs, values, cookies, or credentials). Navigation need not wait for
    // background resources; the DOM checks below remain mandatory.
    try{
      const r=await fetch(endpoint+p,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000)})
      const {value}=await r.json();if(!r.ok||value?.error)throw Error(value?.error||String(r.status));return value
    }catch(cause){throw Error('WebDriver '+method+' '+p.replace(/\/session\/[^/]+/,'/session/:id').replace(/\/element\/[^/]+/,'/element/:id')+' failed: '+cause.name+': '+cause.message)}
  }
  t.after(async()=>{for(const s of sessions)await wd('/session/'+s,undefined,'DELETE').catch(()=>{})})
  let ready=false
  for(let i=0;i<60;i++){try{if((await wd('/status')).ready){ready=true;break}}catch{}await pause(100)}
  assert.ok(ready,'ChromeDriver ready')
  async function browser(){
    const s=await wd('/session',{capabilities:{alwaysMatch:{browserName:'chrome',pageLoadStrategy:'eager',timeouts:{pageLoad:20000,script:10000,implicit:0},'goog:chromeOptions':{args:[
      '--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--no-default-browser-check','--disable-component-update',
      '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost','--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'
    ]}}}})
    const session=s.sessionId;sessions.push(session)
    const call=(p,body)=>wd('/session/'+session+p,body)
    const js=(script)=>call('/execute/sync',{script,args:[]})
    const elem=async selector=>(await call('/element',{using:'css selector',value:selector}))['element-6066-11e4-a52e-4f735466cecf']
    const click=async selector=>call('/element/'+await elem(selector)+'/click',{})
    const fill=async(selector,text)=>call('/element/'+await elem(selector)+'/value',{text})
    const wait=async(text)=>{for(let i=0;i<80;i++){if(await js('return document.querySelector("#status")?.textContent.includes('+JSON.stringify(text)+')'))return;await pause(100)}throw Error('missing state: '+text)}
    await call('/url',{url:root+page})
    await call('/element/'+await elem('#password')+'/value',{text:password})
    await click('#login');await wait('测试管理员已登录')
    return {click,fill,wait,js,version:s.capabilities.browserVersion}
  }
  console.log('D1 account Chrome: start first test browser')
  const a=await browser()
  console.log('D1 account Chrome: first admin gate complete')
  await a.click('#read');await a.wait('阅读未授权')
  async function consent(browser,checkError=false){
    if(checkError){
      await browser.click('[data-action=prepare]');await browser.wait('请检查合成表单')
      assert.equal(await browser.js('return document.querySelector("[data-field=alias]").getAttribute("aria-invalid")'),'true')
      assert.equal(await browser.js('return !!document.querySelector("#provider-form [role=alert]")'),true)
    }
    await browser.fill('[data-field=alias]','原创合成昵称')
    await browser.fill('[data-field=sample]','not-a-real-secret-test-only')
    await browser.click('[data-field=line] option:nth-child(2)')
    await browser.click('[data-field=consent]')
    assert.equal(await browser.js('return document.querySelector("[data-field=line]").value'),'备用线路')
    assert.equal(await browser.js('return document.querySelector("[data-field=consent]").checked'),true)
    // Hold removed DOM references solely to assert input contents are cleared.
    await browser.js('window.fixtureOldInputs=[document.querySelector("[data-field=alias]"),document.querySelector("[data-field=sample]")]')
    await browser.click('[data-action=prepare]');await browser.wait('待本人同意')
    assert.equal(await browser.js('return window.fixtureOldInputs.every(input=>input.value==="")'),true)
    assert.equal(await browser.js('return !!document.querySelector("[data-field=sample]")'),false)
    await browser.click('[data-action=approve]');await browser.wait('授权已获得')
  }
  await a.click('#open-reader');await a.wait('个人阅读已开启')
  await a.click('#read');await a.wait('阅读未授权')
  await consent(a,true)
  await a.click('#verify');await a.wait('合成授权已验证')
  await a.click('#read');await a.wait('已获授权');assert.match(await a.js('return document.querySelector("#chapter").textContent'),/原创合成正文/)
  console.log('D1 account Chrome: first reader complete; start independent browser')
  const b=await browser()
  console.log('D1 account Chrome: second admin gate complete')
  await b.click('#read');await b.wait('阅读未授权')
  assert.equal(await b.js('return document.querySelector("#chapter").textContent'),'')
  await b.click('#open-reader');await b.wait('个人阅读已开启')
  await b.click('#read');await b.wait('阅读未授权')
  await consent(b)
  await b.click('#verify');await b.wait('合成授权已验证')
  await b.click('#read');await b.wait('已获授权')
  const rows=(await f.db.prepare('SELECT owner_id,session_id FROM personal_reader_session').all()).results
  assert.equal(rows.length,2);assert.equal(rows[0].owner_id,rows[1].owner_id);assert.notEqual(rows[0].session_id,rows[1].session_id)
  await a.click('#exit');await a.wait('已退出授权及个人阅读')
  await a.click('#read');await a.wait('阅读未授权')
  await b.click('#read');await b.wait('已获授权')
  f.advance(46)
  await b.click('#verify');await b.wait('未验证或已过期')
  await b.click('#read');await b.wait('阅读未授权')
  await b.click('#restart');await b.wait('准备新的合成表单');await consent(b)
  await b.click('#exit');await b.wait('已退出授权及个人阅读')
  assert.equal(f.grants.size,0)
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM personal_reader_session').first()).n,0)
  await b.click('#open-reader');await b.wait('个人阅读已开启');await consent(b)
  f.advance(1800)
  await b.click('#read');await b.wait('阅读未授权')
  await b.click('#restart');await b.wait('准备新的合成表单')
  // Expired D1 reader session cannot start a fresh provider authorization.
  await b.fill('[data-field=alias]','原创合成昵称');await b.fill('[data-field=sample]','not-a-real-secret-test-only')
  await b.click('[data-field=line] option:nth-child(2)');await b.click('[data-field=consent]')
  await b.click('[data-action=prepare]');await b.wait('请先开启个人阅读')
  await b.click('#open-reader');await b.wait('个人阅读已开启');await consent(b)
  await b.click('#verify');await b.wait('合成授权已验证');await b.click('#read');await b.wait('已获授权')
  await b.click('#exit');await b.wait('已退出授权及个人阅读')
  assert.equal(f.grants.size,0)
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM personal_reader_session').first()).n,0)
  console.log('PASS test-only D1 single-owner reader session + provider lifecycle, actual declarative form fields/error/clear/consent, two independent Chrome sessions, reader expiry and provider expiry, revocation; Chrome',a.version)
})
