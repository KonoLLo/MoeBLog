import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {build} from 'esbuild'
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {buildDashboardWorker} from '../experiments/account-login-lab/build-dashboard.mjs'
import {parseProvider,validPublicOrigin} from '../src/experiments/account-login-lab/provider.ts'
const ORIGIN='https://login-lab.hidekk.cn'
const provider={origin:'https://fixture-provider.example.com',loginPath:'/login',statusPath:'/account',usernameField:'name',passwordField:'pass',emptyFields:['emptyOne','emptyTwo'],tokenCookie:'fixture_session',emptyCookie:'fixture_empty',sendEmptyCookiesOnLogin:true,loginSuccess:{path:['code'],equals:0},tokenPath:['data','session'],accountSuccess:{path:['code'],equals:0},accountIdentityPath:['data','id']}
const token='fixture-token-only',username='fixture-user-only',password='fixture-password-only',identity='fixture-account-id'
const adminSecret='fixture-only-long-unrelated-admin-secret'
const bundle=await buildDashboardWorker()
assert.match(bundle,/export default \{async fetch\(request,env,ctx\)/)
assert.doesNotMatch(bundle,/sourceMappingURL=|fixture-provider|fixture-token-only/)
const production=await build({entryPoints:['src/index.ts'],bundle:true,write:false,metafile:true,format:'esm',platform:'browser',conditions:['workerd','worker','browser'],target:'es2022'})
assert.ok(!Object.keys(production.metafile.inputs).some(path=>path.includes('account-login-lab')),'experiment must not enter production graph')
const readerSchema=await readFile('migrations/0015_personal_reader.sql','utf8').catch(async()=>{const {readdir}=await import('node:fs/promises');return readFile('migrations/'+(await readdir('migrations')).find(s=>s.startsWith('0015')),'utf8')})
const schema='CREATE TABLE site_config (key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL);'+readerSchema+"INSERT INTO personal_reader_owner(slot,owner_id,enabled) VALUES(1,'fixture-owner',1); CREATE TABLE browser_login_lab(slot INTEGER PRIMARY KEY,phase TEXT,approved INTEGER,reserved_seconds INTEGER);INSERT INTO browser_login_lab VALUES(1,'closing',1,120);"+await readFile('experiments/account-login-lab/schema.sql','utf8')
test('private config rejects client-selected URLs, private/IP origins, path escapes, unknown fields and dangerous keys',()=>{
 assert.ok(parseProvider(JSON.stringify(provider)))
 for(const origin of ['http://fixture-provider.example.com','https://localhost','https://127.0.0.1','https://2130706433','https://0x7f000001','https://[::1]','https://169.254.169.254','https://a.internal','https://user@fixture-provider.example.com','https://fixture-provider.example.com:444','https://fixture-provider.example.com/','https://fixture-provider.example.com?x=1']){
  assert.equal(validPublicOrigin(origin),false);assert.equal(parseProvider(JSON.stringify({...provider,origin})),null)
 }
 for(const change of [{loginPath:'//other.example.com/x'},{statusPath:'/foo/../x'},{loginPath:'/x?other=1'},{loginPath:'/x%2fetc'},{statusPath:provider.loginPath},{usernameField:'__proto__'},{emptyFields:['name']},{emptyFields:['a','b','c']},{tokenCookie:'x; y'},{emptyCookie:provider.tokenCookie},{tokenPath:['constructor']},{loginSuccess:{path:['code'],equals:{}}},{accountIdentityPath:[]},{arbitraryHeaders:{}}]){
  assert.equal(parseProvider(JSON.stringify({...provider,...change})),null)
 }
})
for(const mode of ['success','numeric-id','revoked','login-redirect','status-redirect','denied','http-denied','http-limited','bad-token','large-response','bad-json','status-missing','status-code','wrong-content-type','network-error'])test('isolated Workerd D1 privacy + one-shot network path: '+mode,async t=>{
 let calls=[]
 const outboundService=async request=>{
  const url=new URL(request.url)
  calls.push(url.pathname)
  assert.equal(url.origin,provider.origin);assert.equal(request.method,'POST')
  assert.equal(request.headers.get('Authorization'),null);assert.equal(request.headers.get('Referer'),null)
  if(url.pathname===provider.loginPath){
   assert.deepEqual(await request.json(),{name:username,pass:password,emptyOne:'',emptyTwo:''})
   assert.equal(request.headers.get('Cookie'),'fixture_session=; fixture_empty=')
   if(mode==='network-error')throw Error('fixture rejected network')
   if(mode==='revoked')await db.prepare('DELETE FROM personal_reader_session').run()
   if(mode==='login-redirect')return new Response('',{status:302,headers:{Location:provider.origin+'/other'}})
   if(mode==='denied')return Response.json({code:1,data:{session:token}})
   if(mode==='http-denied')return new Response('',{status:403})
   if(mode==='http-limited')return new Response('',{status:429})
   if(mode==='bad-token')return Response.json({code:0,data:{session:'a; hostile=1'}})
   if(mode==='large-response')return Response.json({code:0,data:{session:token,overflow:'a'.repeat(40000)}})
   if(mode==='bad-json')return new Response('{invalid',{headers:{'Content-Type':'application/json'}})
   if(mode==='wrong-content-type')return new Response(JSON.stringify({code:0,data:{session:token}}),{headers:{'Content-Type':'text/html'}})
   return Response.json({code:0,data:{session:token}},{headers:{'Set-Cookie':'ignored=attacker'}})
  }
  assert.equal(url.pathname,provider.statusPath);assert.deepEqual(await request.json(),{})
  assert.equal(request.headers.get('Cookie'),'fixture_session='+token+'; fixture_empty=')
  if(mode==='status-redirect')return new Response('',{status:307,headers:{Location:'https://other.example.com/x'}})
  if(mode==='status-missing')return Response.json({code:0,data:{id:' '}})
  if(mode==='status-code')return Response.json({code:1,data:{id:identity}})
  return Response.json({code:0,data:{id:mode==='numeric-id'?42:identity}})
 }
 const mf=new Miniflare({...convertV4MiniflareOptions({modules:true,script:bundle,compatibilityDate:'2026-12-01',d1Databases:{DB:'fixture-only-db'},bindings:{ACCOUNT_LAB_ENABLED:'yes',LAB_PROVIDER:JSON.stringify(provider),ADMIN_PASSWORD:adminSecret,SESSION_SECRET:'fixture-only-long-unrelated-session-secret'},outboundService}),telemetry:{enabled:false}})
 t.after(()=>mf.dispose())
 const db=await mf.getD1Database('DB')
 for(const sql of schema.replace(/^--.*$/gm,'').split(';').filter(x=>x.trim()))await db.prepare(sql).run()
 const req=(path,method='GET',cookie='',body='',origin=ORIGIN)=>mf.dispatchFetch(ORIGIN+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(method==='POST'?{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'}:{})},...(method==='POST'?{body}:{})})
 assert.equal((await mf.dispatchFetch('http://login-lab.hidekk.cn/')).status,404)
 assert.equal((await mf.dispatchFetch('https://moeblog-login-lab.hidekk.workers.dev/')).status,404)
 assert.equal((await req('/lab/verify')).status,401)
 assert.equal((await req('/lab/verify?extra=1')).status,404)
 const root=await req('/');assert.doesNotMatch(await root.text(),/fixture-provider/)
 const login=await req('/lab/login','POST','','password='+adminSecret);assert.equal(login.status,200)
 const admin=login.headers.get('Set-Cookie').split(';')[0]
 assert.equal((await req('/lab/verify','GET',admin)).status,403)
 const open=await req('/lab/open','POST',admin);assert.equal(open.status,200)
 const ck=open.headers.get('Set-Cookie');assert.match(ck,/SameSite=Strict/i);assert.match(ck,/HttpOnly/i);assert.match(ck,/Secure/i)
 const both=admin+'; '+ck.split(';')[0]+'; fixture_session=client-spoof'
 const page=await req('/lab/verify','GET',both);assert.equal(page.status,200);assert.match(page.headers.get('Cache-Control'),/no-store/);assert.match(page.headers.get('Content-Security-Policy'),/default-src 'none'/)
 assert.match(await page.text(),/https:\/\/fixture-provider\.example\.com/)
 const body=new URLSearchParams({username,password,consent:'yes',destination:provider.origin}).toString()
 assert.equal((await req('/lab/verify','POST',admin,body)).status,403)
 assert.equal((await req('/lab/verify','POST',both,body,'https://wrong.invalid')).status,403)
 assert.equal((await req('/lab/verify','POST',both,body+'&url=https://other.example.com')).status,400)
 assert.equal((await req('/lab/verify','POST',both,new URLSearchParams({username,password,consent:'yes',destination:'https://wrong.example.com'}).toString())).status,400)
 assert.deepEqual(calls,[])
 const [a,b]=await Promise.all([req('/lab/verify','POST',both,body),req('/lab/verify','POST',both,body)])
 if(mode==='revoked')assert.ok([403,409].includes(a.status===200?b.status:a.status)&&(a.status===200||b.status===200))
 else assert.deepEqual([a.status,b.status].sort(),[200,409])
 const result=a.status===200?a:b
 assert.equal(result.headers.get('Set-Cookie'),null)
 const text=await result.text()
 const success=['success','numeric-id'].includes(mode)
 assert.deepEqual(JSON.parse(text),{phase:mode==='revoked'?'unavailable':'finished',verified:success})
 for(const secret of [username,password,token,identity,provider.origin])assert.ok(!text.includes(secret))
 const twoCalls=['success','numeric-id','status-redirect','status-missing','status-code'].includes(mode)
 assert.deepEqual(calls,twoCalls?[provider.loginPath,provider.statusPath]:[provider.loginPath])
 const second=await req('/lab/open','POST',admin);assert.equal(second.status,200)
 const another=admin+'; '+second.headers.get('Set-Cookie').split(';')[0]
 assert.deepEqual(await (await req('/lab/verify','GET',another)).json(),{phase:'unavailable',verified:false})
 assert.equal((await req('/lab/verify','POST',another,body)).status,409)
 assert.equal((await req('/lab/verify','POST',both,body)).status,mode==='revoked'?403:409)
 assert.equal(calls.length,twoCalls?2:1)
 const row=await db.prepare('SELECT * FROM account_login_lab').first()
 assert.deepEqual(Object.keys(row).sort(),['deadline','phase','reader_session','slot','verified'])
 assert.equal(row.phase,mode==='revoked'?'claimed':'finished');assert.equal(row.verified,success?1:0)
 const persisted=JSON.stringify(await db.prepare('SELECT * FROM account_login_lab').all())
 for(const secret of [username,password,token,identity,provider.origin])assert.ok(!persisted.includes(secret))
 assert.deepEqual(await db.prepare('SELECT phase,approved,reserved_seconds FROM browser_login_lab').first(),{phase:'closing',approved:1,reserved_seconds:120})
})

test('default-disabled or invalid private config: no admin login, no D1 or upstream required',async t=>{
 const mf=new Miniflare({...convertV4MiniflareOptions({modules:true,script:bundle,compatibilityDate:'2026-12-01',bindings:{ACCOUNT_LAB_ENABLED:'no',LAB_PROVIDER:JSON.stringify(provider),ADMIN_PASSWORD:adminSecret,SESSION_SECRET:'fixture-only-long-unrelated-session-secret'},outboundService:()=>assert.fail('external request prohibited')}),telemetry:{enabled:false}})
 t.after(()=>mf.dispose())
 assert.equal((await mf.dispatchFetch(ORIGIN+'/')).status,404)
 assert.equal((await mf.dispatchFetch(ORIGIN+'/lab/verify',{method:'POST'})).status,404)
})
