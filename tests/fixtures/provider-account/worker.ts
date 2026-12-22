// Test-only entry point; never imported by src/index.ts or wrangler.
// All authorization is fictional, in memory, and available only on loopback.
import { Hono } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import production from '../../../src/index'
import { requireAdmin } from '../../../src/lib/auth'
import type { Bindings } from '../../../src/lib/types'
import {beginReaderAuthorization,confirmReaderAuthorization,acceptReaderGrant,currentReaderGrant,verifyReaderGrant,canReadAuthorized,endReaderAuthorization,type AccountBinding,type ReaderAccountState,type ReaderAccountAdapter,type ProviderGrant} from '../../../src/lib/readerAccount'

type Env = Bindings & { FIXTURE_PROVIDER: Fetcher; FIXTURE_CLOCK: Fetcher; FIXTURE_UI: Fetcher }
type Session = {binding:AccountBinding; state:ReaderAccountState}
const cookie='fixture_reader_session'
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
const lookup=(c:any)=>sessions.get(getCookie(c,cookie)??'')
app.use('*',async(c,next)=>{
  if(new URL(c.req.url).hostname!=='127.0.0.1')return c.text('fixture only',403)
  if(c.req.method==='POST'&&c.req.header('Origin')!==new URL(c.req.url).origin)return c.json({error:'origin denied'},403)
  await next()
  c.header('Cache-Control','no-store')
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
<div id="provider-form"></div>
<button id="restart">重新填写模拟表单</button><button id="verify">验证状态</button><button id="read">阅读合成正文</button><button id="exit">退出授权</button>
<p id="status" role="status">未验证</p><article id="chapter"></article><script src="/__fixture/account.js"></script></html>`))
app.get('/__fixture/account.js',c=>c.env.FIXTURE_UI.fetch('https://fixture-ui.invalid/form.js'))
app.use('/__fixture/account/*',requireAdmin())
app.post('/__fixture/account/begin',async c=>{
  const payload=await c.req.json().catch(()=>null)
  if(!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).length)return c.json({error:'fixture begin accepts no form values'},400)
  const current=await now(c.env)
  const old=getCookie(c,cookie)
  if(old){
    const prior=sessions.get(old)
    sessions.delete(old)
    if(prior){
      const {revoke}=endReaderAuthorization(prior.state)
      if(revoke)await adapter(c.env).revoke(revoke)
    }
  }
  for(const [key,value] of sessions)if(value.binding.identity.sessionExpiresAt<=current)sessions.delete(key)
  if(sessions.size>=16)return c.json({error:'fixture capacity'},429)
  const owner=id(),state=id()
  // Fixture-only trusted binding, generated locally; not a real reader identity.
  const binding:AccountBinding={providerId:'fixture-provider',sourceId:1,identity:{readerId:owner,sessionId:owner,sessionExpiresAt:current+180}}
  const pending=beginReaderAuthorization(binding,state,current+30,current+60,current)
  if(!pending)return c.json({error:'fixture start failed'},403)
  sessions.set(owner,{binding,state:pending})
  setCookie(c,cookie,owner,{httpOnly:true,sameSite:'Strict',path:'/__fixture/account',maxAge:180,secure:c.req.url.startsWith('https://')})
  return c.json({state})
})
app.post('/__fixture/account/approve',async c=>{
  const s=lookup(c),current=await now(c.env),data=await c.req.json().catch(()=>null)
  if(!s)return c.json({error:'invalid fixture request'},403)
  if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length!==1||typeof data.state!=='string')return c.json({error:'fixture confirmation accepts only state'},400)
  const confirming=confirmReaderAuthorization(s.state,s.binding,data.state,current)
  if(!confirming)return c.json({error:'invalid or expired fixture request'},403)
  s.state=confirming // commit before invoking external adapter
  const selected=adapter(c.env),grant=await selected.authorize(confirming.request)
  const accepted=acceptReaderGrant(confirming,s.binding,grant,await now(c.env))
  if(s!==lookup(c)||s.state!==confirming||!accepted){
    if(grant)await selected.revoke(grant)
    return c.json({error:'fixture authorization denied'},403)
  }
  s.state=accepted
  return c.json({ok:true})
})
async function verified(c:any){
  const s=lookup(c),current=await now(c.env)
  if(!s)return false
  const old=s.state,grant=currentReaderGrant(old,s.binding,current)
  if(!grant)return false
  const result=await adapter(c.env).verify(grant),checkedAt=await now(c.env)
  const accepted=verifyReaderGrant(old,s.binding,result,checkedAt)
  if(s!==lookup(c)||s.state!==old)return false
  if(!accepted){
    const retired=endReaderAuthorization(old)
    s.state=retired.state
    if(retired.revoke)await adapter(c.env).revoke(retired.revoke)
    return false
  }
  s.state=accepted
  return canReadAuthorized(accepted,s.binding,checkedAt,0)
}
app.get('/__fixture/account/status',async c=>c.json({verified:await verified(c)}))
app.get('/__fixture/account/read',async c=>await verified(c)?c.json({chapter}):c.json({error:'fixture reading authorization required'},403))
app.post('/__fixture/account/exit',async c=>{
  const key=getCookie(c,cookie),s=lookup(c)
  if(key)sessions.delete(key)
  if(s){
    const {revoke}=endReaderAuthorization(s.state)
    if(revoke)await adapter(c.env).revoke(revoke)
  }
  deleteCookie(c,cookie,{path:'/__fixture/account',httpOnly:true,sameSite:'Strict'})
  return c.json({ok:true})
})
export default app
