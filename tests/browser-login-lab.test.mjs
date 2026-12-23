import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { buildDashboardWorker } from '../experiments/browser-login-lab/build-dashboard.mjs'
import { Miniflare,convertV4MiniflareOptions } from 'miniflare'
const ORIGIN='https://login-lab.hidekk.cn'
const schema=await readFile('experiments/browser-login-lab/schema.sql','utf8')
const dashboard=await buildDashboardWorker()
assert.match(dashboard,/export default \{async fetch\(request,env,ctx\)/)
assert.doesNotMatch(dashboard,/sourceMappingURL=/)
const bundle=await build({entryPoints:['tests/fixtures/browser-login-lab/worker.ts'],bundle:true,write:false,format:'esm',platform:'browser',conditions:['workerd','worker','browser'],target:'es2022',plugins:[{name:'exact-dashboard-variant',setup(b){b.onResolve({filter:/src\/experiments\/browser-login-lab\/index$/},()=>({path:'dashboard-worker',namespace:'generated'}));b.onLoad({filter:/.*/,namespace:'generated'},()=>({contents:dashboard,loader:'js'}))}}]})
const production=await build({entryPoints:['src/index.ts'],bundle:true,write:false,metafile:true,format:'esm',platform:'browser',conditions:['workerd','worker','browser'],target:'es2022'})
assert.ok(!Object.keys(production.metafile.inputs).some(path=>path.includes('browser-login-lab')),'lab must never enter production graph')
const secret='fixture-only-high-entropy-unrelated-lab-secret'
test('isolated Workerd D1: actual admin + independent reader, atomic one-shot, nonce-bound consent, close; zero external traffic',async t=>{
 const mf=new Miniflare({...convertV4MiniflareOptions({modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-12-01',d1Databases:{DB:'lab-fixture'},bindings:{LAB_ENABLED:'yes',ADMIN_PASSWORD:secret,SESSION_SECRET:'fixture-only-unrelated-long-session-secret'},outboundService:()=>assert.fail('external network prohibited')}),telemetry:{enabled:false}})
 t.after(()=>mf.dispose())
 const db=await mf.getD1Database('DB')
 // Execute each complete schema statement; no real DB or resources.
 for(const sql of schema.replace(/^--.*$/gm,'').split(';').filter(x=>x.trim()))await db.prepare(sql).run()
 const req=(path,method='GET',cookie='',body='',origin=ORIGIN)=>mf.dispatchFetch(ORIGIN+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(method==='POST'?{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'}:{})},...(method==='POST'?{body}:{})})
 const observation=async()=>await (await req('/fixture-observation')).json()
 assert.equal((await mf.dispatchFetch('https://moeblog-login-lab.hidekk.workers.dev/')).status,404)
 assert.equal((await mf.dispatchFetch('http://login-lab.hidekk.cn/')).status,404)
 assert.equal((await req('/lab/start','POST')).status,401)
 const login=await req('/lab/login','POST','','password='+secret)
 assert.equal(login.status,200)
 const admin=login.headers.get('Set-Cookie').split(';')[0]
 assert.equal((await req('/lab/start','POST',admin)).status,403)
 assert.equal((await req('/lab/open','POST',admin,'','https://wrong.invalid')).status,403)
 const open=await req('/lab/open','POST',admin);assert.equal(open.status,200)
 const reader=open.headers.get('Set-Cookie')
 assert.match(reader,/HttpOnly/i);assert.match(reader,/SameSite=Strict/i);assert.match(reader,/Secure/i)
 const both=admin+'; '+reader.split(';')[0]
 const [a,b]=await Promise.all([req('/lab/start','POST',both),req('/lab/start','POST',both)])
 assert.deepEqual([a.status,b.status].sort(),[200,409])
 const ob=await observation();assert.equal(ob.attempts,1);assert.equal(ob.recording,false)
 assert.ok(ob.created)
 const path=new URL(ob.target).pathname
 assert.equal((await req('/consent/'+'0'.repeat(64))).status,404)
 const form=await req(path);assert.equal(form.status,200)
 assert.match(form.headers.get('Content-Security-Policy'),/default-src 'none'/)
 assert.doesNotMatch(await form.text(),/<(?:script|iframe|input|a)\\b/)
 assert.equal((await req(path,'POST','','','https://wrong.invalid')).status,403)
 assert.equal((await req(path,'POST')).status,200)
 assert.equal((await req(path,'POST')).status,403)
 const status=await (await req('/lab/status','GET',both)).json()
 assert.deepEqual(status,{phase:'open',approved:true})
 const second=await req('/lab/open','POST',admin)
 assert.equal(second.status,200)
 const independent=admin+'; '+second.headers.get('Set-Cookie').split(';')[0]
 assert.deepEqual(await (await req('/lab/status','GET',independent)).json(),{phase:'unavailable',approved:false})
 assert.equal((await req('/lab/close','POST',independent)).status,409)
 assert.equal((await req('/lab/close','POST',both)).status,200)
 assert.equal((await observation()).created,false)
 assert.equal((await req('/lab/start','POST',both)).status,409)
 assert.equal((await observation()).attempts,1)
 const persisted=await db.prepare('SELECT * FROM browser_login_lab').first()
 assert.equal(persisted.reserved_seconds,120);assert.equal(persisted.phase,'closed');assert.equal(persisted.approved,1)
 assert.equal(persisted.nonce_hash.length,64)
 assert.notEqual(persisted.nonce_hash,path.split('/').pop())
})
