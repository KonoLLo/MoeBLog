// Test-only entry point; never imported by src/index.ts or wrangler.
// All authorization is fictional, in memory, and available only on loopback.
import { Hono } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import production from '../../../src/index'
import { requireAdmin } from '../../../src/lib/auth'
import type { Bindings } from '../../../src/lib/types'

type Env = Bindings & { FIXTURE_PROVIDER: Fetcher; FIXTURE_CLOCK: Fetcher }
type Session = { state?:string; until:number; grant?:string; pending?:boolean }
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
<button id="begin">开始模拟授权</button><button id="approve" disabled>同意合成阅读授权</button>
<button id="verify">验证状态</button><button id="read">阅读合成正文</button><button id="exit">退出授权</button>
<p id="status" role="status">未验证</p><article id="chapter"></article><script src="/__fixture/account.js"></script></html>`))
app.get('/__fixture/account.js',c=>c.text(`
let state='';
const el=id=>document.getElementById(id);
async function call(path,body){
 const r=await fetch(path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const v=await r.json();return {r,v};
}
function notice(text){el('status').textContent=text;el('chapter').textContent=''}
el('admin').onsubmit=async e=>{e.preventDefault();const {r}=await call('/api/auth/login',{password:el('password').value});el('password').value='';notice(r.ok?'测试管理员已登录，阅读未授权':'测试登录失败')};
el('begin').onclick=async()=>{const {r,v}=await call('/__fixture/account/begin',{});state=r.ok?v.state:'';el('approve').disabled=!state;notice(r.ok?'待本人同意（合成服务）':'请先测试登录')};
el('approve').onclick=async()=>{const {r}=await call('/__fixture/account/approve',{state});state='';el('approve').disabled=true;notice(r.ok?'授权已获得，尚未验证':'授权失败')};
el('verify').onclick=async()=>{const {r,v}=await call('/__fixture/account/status');notice(r.ok&&v.verified?'合成授权已验证':'未验证或已过期')};
el('read').onclick=async()=>{const {r,v}=await call('/__fixture/account/read');notice(r.ok?'已获授权的合成正文':'阅读未授权');if(r.ok)el('chapter').textContent=v.chapter};
el('exit').onclick=async()=>{await call('/__fixture/account/exit',{});state='';el('approve').disabled=true;notice('已退出授权')};
`,200,{'Content-Type':'text/javascript; charset=utf-8'}))
app.use('/__fixture/account/*',requireAdmin())
app.post('/__fixture/account/begin',async c=>{
  const current=await now(c.env)
  const old=getCookie(c,cookie)
  if(old){
    const prior=sessions.get(old)
    if(prior?.grant)await provider(c.env,'revoke',prior.grant)
    sessions.delete(old)
  }
  for(const [key,value] of sessions)if(value.until<=current&&!value.pending)sessions.delete(key)
  if(sessions.size>=16)return c.json({error:'fixture capacity'},429)
  const owner=id(),state=id()
  sessions.set(owner,{state,until:current+30})
  setCookie(c,cookie,owner,{httpOnly:true,sameSite:'Strict',path:'/__fixture/account',maxAge:180,secure:c.req.url.startsWith('https://')})
  return c.json({state})
})
app.post('/__fixture/account/approve',async c=>{
  const s=lookup(c),current=await now(c.env)
  const data=await c.req.json().catch(()=>null)
  if(!s||!s.state||s.until<=current||data?.state!==s.state)return c.json({error:'invalid or expired fixture request'},403)
  s.state=undefined
  s.pending=true
  try{
    const grant=await provider(c.env,'authorize')
    if(s!==lookup(c)||!grant.ok||!grant.grant||grant.subject!=='fixture-reader'||grant.scope!=='fixture.read'||!Number.isSafeInteger(grant.expiresAt)||grant.expiresAt!<=current||grant.expiresAt!>current+60){
      if(grant.grant)await provider(c.env,'revoke',grant.grant)
      return c.json({error:'fixture authorization denied'},403)
    }
    s.grant=grant.grant;s.until=grant.expiresAt!
    return c.json({ok:true})
  }finally{s.pending=false}
})
async function verified(c:any){
  const s=lookup(c);if(!s?.grant||s.until<=await now(c.env))return false
  const g=await provider(c.env,'verify',s.grant)
  return s===lookup(c)&&g.ok&&g.subject==='fixture-reader'&&g.scope==='fixture.read'&&g.expiresAt===s.until&&s.until>await now(c.env)
}
app.get('/__fixture/account/status',async c=>c.json({verified:await verified(c)}))
app.get('/__fixture/account/read',async c=>await verified(c)?c.json({chapter}):c.json({error:'fixture reading authorization required'},403))
app.post('/__fixture/account/exit',async c=>{
  const key=getCookie(c,cookie),s=lookup(c)
  if(key)sessions.delete(key)
  if(s?.grant)await provider(c.env,'revoke',s.grant)
  deleteCookie(c,cookie,{path:'/__fixture/account',httpOnly:true,sameSite:'Strict'})
  return c.json({ok:true})
})
export default app
