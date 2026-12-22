// Local-only product-candidate verification harness; no provider or production route.
import { Hono } from 'hono'
import { getCookie,setCookie,deleteCookie } from 'hono/cookie'
import production from '../../../src/index'
import { isAdmin } from '../../../src/lib/auth'
import { ReaderSessions,READER_PRIVATE_COOKIE } from '../../../src/lib/readerSessions'
import type { Bindings } from '../../../src/lib/types'
type Env=Bindings&{FIXTURE_CLOCK:Fetcher}
const app=new Hono<{Bindings:Env}>()
const path=READER_PRIVATE_COOKIE.path,cookie='fixture_reader_private',chapter='原创合成个人阅读正文：庭院里有一盏小灯。'
const {name:_productionName,...productionOptions}=READER_PRIVATE_COOKIE
const cookieOptions={...productionOptions,secure:false} // HTTP loopback only, production must require Secure.
app.use('*',async(c,next)=>{
  if(new URL(c.req.url).hostname!=='127.0.0.1')return c.text('fixture only',403)
  if(c.req.method==='POST'&&c.req.header('Origin')!==new URL(c.req.url).origin)return c.json({error:'origin denied'},403)
  await next()
  c.header('Cache-Control','private, no-store')
})
app.on(['GET','POST'],'/api/auth/:action',c=>{
  const a=c.req.param('action')
  if(c.req.method==='GET'&&a==='me'||c.req.method==='POST'&&['login','logout','password'].includes(a))return production.fetch(c.req.raw,c.env,c.executionCtx)
  return c.notFound()
})
app.get('/api/read/sources',c=>production.fetch(c.req.raw,c.env,c.executionCtx))
const store=async(c:any)=>{
  const clock=Number(await(await c.env.FIXTURE_CLOCK.fetch('https://fixture-clock.invalid/now')).text())
  return new ReaderSessions(c.env.DB,()=>isAdmin(c),()=>clock)
}
app.post(path+'/open',async c=>{
  const input=await c.req.json().catch(()=>null)
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length)return c.json({error:'expected explicit empty request'},400)
  const issued=await(await store(c)).issue()
  if(!issued)return c.json({error:'not authorized or full'},403)
  setCookie(c,cookie,issued.token,cookieOptions)
  return c.json({ok:true})
})
app.get(path+'/read',async c=>{
  const identity=await(await store(c)).verify(getCookie(c,cookie))
  return identity?c.json({chapter}):c.json({error:'personal reading not authorized'},403)
})
app.post(path+'/exit',async c=>{
  try {return await(await store(c)).exit(getCookie(c,cookie))?c.json({ok:true}):c.json({error:'not authorized'},403)}
  finally{deleteCookie(c,cookie,{...cookieOptions,maxAge:0})}
})
app.onError((_e,c)=>c.json({error:'fixture authorization unavailable'},503))
export default app
