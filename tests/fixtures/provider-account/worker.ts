// Test-only entry point; never imported by src/index.ts or wrangler.
// Fictional provider grants live in memory; reader identity uses disposable local D1.
import { Hono } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import production from '../../../src/index'
import { requireAdmin,isAdmin } from '../../../src/lib/auth'
import {ReaderSessions,READER_PRIVATE_COOKIE} from '../../../src/lib/readerSessions'
import type { Bindings } from '../../../src/lib/types'
import {beginReaderAuthorization,confirmReaderAuthorization,acceptReaderGrant,currentReaderGrant,verifyReaderGrant,canReadAuthorized,endReaderAuthorization,type AccountBinding,type ReaderAccountState,type ReaderAccountAdapter,type ProviderGrant} from '../../../src/lib/readerAccount'

type Env = Bindings & { FIXTURE_PROVIDER: Fetcher; FIXTURE_CLOCK: Fetcher; FIXTURE_UI: Fetcher }
type Session = {binding:AccountBinding; state:ReaderAccountState}
const cookie='fixture_reader_private'
const privatePath=READER_PRIVATE_COOKIE.path+'/account'
const {name:_productionName,...productionOptions}=READER_PRIVATE_COOKIE
const cookieOptions={...productionOptions,secure:false} // fixed loopback only
const sessions=new Map<string,Session>()
const app=new Hono<{Bindings:Env}>()
const now=async(env:Env)=>Number(await (await env.FIXTURE_CLOCK.fetch('https://fixture-clock.invalid/now')).text())
const id=()=>crypto.randomUUID()
const chapter='原创合成正文：雨停之后，窗台上的小纸船等待下一次航行。'
const provider=async(env:Env,operation:'authorize'|'verify'|'revoke',grant?:string)=>{
  const response=await env.FIXTURE_PROVIDER.fetch('https://fixture-provider.invalid/'+operation,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(grant?{grant}:{})
  })
  return response.json<{ok:boolean;grant?:string;subject?:string;scope?:string;expiresAt?:number}>()
}
// This is the only mock adapter; it lives under tests, never src.
function adapter(env:Env):ReaderAccountAdapter {
  function mapped(binding:AccountBinding,g:{ok:boolean;grant?:string;subject?:string;scope?:string;expiresAt?:number},ref?:string):ProviderGrant|null{
    if(!g.ok||g.subject!=='fixture-reader'||g.scope!=='fixture.read'||!Number.isSafeInteger(g.expiresAt)||!(ref??g.grant))return null
    return {binding,scope:'reader.content',providerSubject:g.subject,grantRef:(ref??g.grant)!,expiresAt:g.expiresAt!}
  }
  return {providerId:'fixture-provider',
    async authorize(request){return mapped(request.binding,await provider(env,'authorize'))},
    async verify(grant){return mapped(grant.binding,await provider(env,'verify',grant.grantRef),grant.grantRef)},
    async revoke(grant){await provider(env,'revoke',grant.grantRef)}
  }
}
const clockStore=async(c:any)=>{
  const current=await now(c.env)
  return new ReaderSessions(c.env.DB,()=>isAdmin(c),()=>current)
}
const identity=async(c:any)=>(await clockStore(c)).verify(getCookie(c,cookie))
const lookup=async(c:any)=>{const who=await identity(c);return who?sessions.get(who.sessionId):undefined}
async function retire(env:Env,key:string){
  const prior=sessions.get(key);sessions.delete(key)
  if(prior){const {revoke}=endReaderAuthorization(prior.state);if(revoke)await adapter(env).revoke(revoke)}
}
app.use('*',async(c,next)=>{
  if(new URL(c.req.url).hostname!=='127.0.0.1')return c.text('fixture only',403)
  if(c.req.method==='POST'&&c.req.header('Origin')!==new URL(c.req.url).origin)return c.json({error:'origin denied'},403)
  await next()
  c.header('Cache-Control','private, no-store')
  c.header('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
})
// Only the existing local admin login and public source listing are delegated;
// never mount this fixture inside the production app.
app.on(['GET','POST'],'/api/auth/:action',c=>{
  const a=c.req.param('action')
  if((c.req.method==='GET'&&a==='me')||(c.req.method==='POST'&&['login','logout'].includes(a)))
    return production.fetch(c.req.raw,c.env,c.executionCtx)
  return c.notFound()
})
app.get('/api/read/sources',c=>production.fetch(c.req.raw,c.env,c.executionCtx))
app.get('/__fixture/account',c=>c.html(`<!doctype html><html lang="zh"><meta charset="utf-8"><title>合成阅读授权原型</title>
<h1>合成阅读授权原型（非真实源）</h1>
<form id="admin"><label>测试管理员密码<input id="password" type="password"></label><button id="login">测试登录</button></form>
<button id="open-reader">开启个人阅读</button><div id="provider-form"></div>
<button id="restart">重新填写模拟表单</button><button id="verify">验证状态</button><button id="read">阅读合成正文</button><button id="exit">退出授权</button>
<p id="status" role="status">未验证</p><article id="chapter"></article><script src="/__fixture/account.js"></script></html>`))
app.get('/__fixture/account.js',c=>c.env.FIXTURE_UI.fetch('https://fixture-ui.invalid/form.js'))
app.use(privatePath+'/*',requireAdmin())
app.post(privatePath+'/open',async c=>{
  const payload=await c.req.json().catch(()=>null)
  if(!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).length)return c.json({error:'explicit empty request required'},400)
  const db=await clockStore(c),token=getCookie(c,cookie),prior=await db.verify(token)
  if(prior){await retire(c.env,prior.sessionId);await db.exit(token)}
  const issued=await db.issue()
  if(!issued)return c.json({error:'personal reading unavailable'},403)
  setCookie(c,cookie,issued.token,cookieOptions)
  return c.json({ok:true})
})
app.post(privatePath+'/begin',async c=>{
  const payload=await c.req.json().catch(()=>null)
  if(!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).length)return c.json({error:'fixture begin accepts no form values'},400)
  const current=await now(c.env)
  const who=await identity(c)
  if(!who)return c.json({error:'open personal reading first'},403)
  await retire(c.env,who.sessionId)
  for(const [key,value] of sessions)if(value.binding.identity.sessionExpiresAt<=current)await retire(c.env,key)
  if(sessions.size>=16)return c.json({error:'fixture capacity'},429)
  const state=id()
  // Trusted identity is exclusively produced by the actual D1 session module.
  const binding:AccountBinding={providerId:'fixture-provider',sourceId:1,identity:who}
  const pending=beginReaderAuthorization(binding,state,Math.min(current+30,who.sessionExpiresAt),Math.min(current+60,who.sessionExpiresAt),current)
  if(!pending)return c.json({error:'fixture start failed'},403)
  sessions.set(who.sessionId,{binding,state:pending})
  return c.json({state})
})
app.post(privatePath+'/approve',async c=>{
  const s=await lookup(c),current=await now(c.env),data=await c.req.json().catch(()=>null)
  if(!s)return c.json({error:'invalid fixture request'},403)
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==1||typeof data.state!=='string')return c.json({error:'fixture confirmation accepts only state'},400)
  const confirming=confirmReaderAuthorization(s.state,s.binding,data.state,current)
  if(!confirming)return c.json({error:'invalid or expired fixture request'},403)
  s.state=confirming // commit before invoking external adapter
  const selected=adapter(c.env),grant=await selected.authorize(confirming.request)
  const accepted=acceptReaderGrant(confirming,s.binding,grant,await now(c.env))
  if(s!==await lookup(c)||s.state!==confirming||!accepted){
    if(grant)await selected.revoke(grant)
    return c.json({error:'fixture authorization denied'},403)
  }
  s.state=accepted
  return c.json({ok:true})
})
async function verified(c:any){
  const s=await lookup(c),current=await now(c.env)
  if(!s)return false
  const old=s.state,grant=currentReaderGrant(old,s.binding,current)
  if(!grant)return false
  const result=await adapter(c.env).verify(grant),checkedAt=await now(c.env)
  const accepted=verifyReaderGrant(old,s.binding,result,checkedAt)
  if(s!==await lookup(c)||s.state!==old)return false
  if(!accepted){
    const retired=endReaderAuthorization(old)
    s.state=retired.state
    if(retired.revoke)await adapter(c.env).revoke(retired.revoke)
    return false
  }
  s.state=accepted
  return canReadAuthorized(accepted,s.binding,checkedAt,0)
}
app.get(privatePath+'/status',async c=>c.json({verified:await verified(c)}))
app.get(privatePath+'/read',async c=>await verified(c)?c.json({chapter}):c.json({error:'fixture reading authorization required'},403))
app.post(privatePath+'/exit',async c=>{
  const db=await clockStore(c),token=getCookie(c,cookie)
  try{
    const who=await db.verify(token)
    if(who)await retire(c.env,who.sessionId)
    return await db.exit(token)?c.json({ok:true}):c.json({error:'personal reading unavailable'},403)
  }finally{deleteCookie(c,cookie,{...cookieOptions,maxAge:0})}
})
app.onError((_e,c)=>c.json({error:'fixture authorization unavailable'},503))
export default app
