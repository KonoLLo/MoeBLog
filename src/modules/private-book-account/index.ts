/** Real application candidate. This gated surface is exclusively for fixed
 * normal login/status/logout. It never reads books or invokes public signer. */
import {Hono,type Context} from 'hono'
import {getCookie} from 'hono/cookie'
import type {Bindings} from '../../lib/types'
import {requireAdmin,isAdmin} from '../../lib/auth'
import {ReaderSessions,READER_PRIVATE_COOKIE} from '../../lib/readerSessions'
import {readerEnabled} from '../../lib/readerFeature'
import {assertPrivateBookSchema,privateBookSourceEligibility,PrivateBookStore} from '../../lib/privateBookStore'
import {importPrivateBookKey,reviewedPrivateBookProviders,validCredential,loginPrivateBookAccount,recheckPrivateBookAccount} from '../../lib/privateBookProvider'
type Env={Bindings:Bindings}
const now=()=>Math.floor(Date.now()/1000)
const sourceId=(raw:string|undefined)=>raw&&/^[1-9][0-9]{0,15}$/.test(raw)&&Number.isSafeInteger(Number(raw))?Number(raw):null
async function json(c:Context<Env>,keys:string[]){
 if(!/^application\/json(?:\s*;|$)/i.test(c.req.header('Content-Type')||'')||Number(c.req.header('Content-Length')||0)>4096)return null
 const r=c.req.raw.body?.getReader();if(!r)return null
 let size=0,text='';const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false})
 try{while(true){const x=await r.read();if(x.done)break;size+=x.value.byteLength;if(size>4096){await r.cancel();return null}text+=decoder.decode(x.value,{stream:true})}text+=decoder.decode()
 const p:unknown=JSON.parse(text)
 if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).length!==keys.length||!keys.every(k=>Object.prototype.hasOwnProperty.call(p,k)))return null
 return p as Record<string,unknown>
 }catch{return null}finally{r.releaseLock()}
}
function navigation(c:Context<Env>,user=false){
 return c.req.header('Sec-Fetch-Mode')==='navigate'&&c.req.header('Sec-Fetch-Dest')==='document'&&(!user||c.req.header('Sec-Fetch-User')==='?1')
}
function cleanPage(c:Context<Env>,title:string,body:string,initial=false){
 c.header('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'")
 c.header('Cross-Origin-Opener-Policy','noopener-allow-popups')
 c.header('X-Frame-Options','DENY')
 // Form navigation must retain the real same-origin Origin header.
 // No cross-origin referrer or resources; result uses no-referrer.
 c.header('Referrer-Policy',initial?'same-origin':'no-referrer')
 return c.html('<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+title+'</title><main><h1>'+title+'</h1>'+body+'</main></html>')
}
async function credentialForm(c:Context<Env>){
 if(!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(c.req.header('Content-Type')||'')||Number(c.req.header('Content-Length')||0)>4096)return null
 const r=c.req.raw.body?.getReader();if(!r)return null
 let size=0,text='';const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false})
 try{while(true){const x=await r.read();if(x.done)break;size+=x.value.byteLength;if(size>4096){await r.cancel();return null}text+=decoder.decode(x.value,{stream:true})}text+=decoder.decode()
 const p=new URLSearchParams(text),keys=['username','password','consent','destination']
 if(p.size!==keys.length||!keys.every(k=>p.getAll(k).length===1))return null
 return p
 }catch{return null}finally{r.releaseLock()}
}
export function createPrivateBookAccount(options:{admin?:(c:Context<Env>)=>Promise<boolean>;readerCookie?:string;registryScope?:(env:Bindings)=>string}={}){
 const app=new Hono<Env>()
 app.use('*',async(c,next)=>{
  c.header('Cache-Control','private, no-store');c.header('X-Content-Type-Options','nosniff');c.header('Referrer-Policy','no-referrer')
  const url=new URL(c.req.url)
  if(url.protocol!=='https:'||url.search||url.hash||c.req.method==='POST'&&c.req.header('Origin')!==url.origin)return c.json({state:'rejected'},403)
  await next()
 })
 const admin=options.admin??isAdmin
 if(options.admin)app.use('*',async(c,next)=>{if(!await admin(c))return c.json({state:'rejected'},401);await next()})
 else app.use('*',requireAdmin())
 async function context(c:Context<Env>){
  if(c.env.BOOK_PRIVATE_ENABLED!=='yes')return {state:'disabled'} as const
  const id=sourceId(c.req.param('id'));if(id===null)return {state:'unsupported'} as const
  const key=await importPrivateBookKey(c.env.BOOK_PRIVATE_SESSION_KEY)
  const providers=await reviewedPrivateBookProviders(c.env.BOOK_PRIVATE_PROVIDERS,c.env.BOOK_PRIVATE_SESSION_KEY??'',options.registryScope?.(c.env)??'')
  if(!key||!providers)return {state:'unavailable'} as const
  const provider=providers.find(x=>x.sourceId===id)
  if(!provider)return {state:'unconfigured'} as const
  await assertPrivateBookSchema(c.env.DB)
  const eligible=await privateBookSourceEligibility(c.env.DB,provider)
  if(eligible!=='eligible')return {state:eligible} as const
  const destination=provider.protocol.origin
  if(!await readerEnabled(c.env.DB))return {state:'reader-disabled',destination} as const
  const sessions=new ReaderSessions(c.env.DB,()=>admin(c)),cookie=getCookie(c,options.readerCookie??READER_PRIVATE_COOKIE.name)
  const reader=await sessions.verify(cookie)
  if(!reader)return {state:'reader-required',destination} as const
  const store=new PrivateBookStore(c.env.DB,key)
  const trusted=async()=>{const current=await sessions.verify(cookie);return !!current&&current.sessionId===reader.sessionId&&current.readerId===reader.readerId}
  return {state:'context',destination,provider,reader,store,trusted} as const
 }
 app.get('/:id/status',async c=>{
  const x=await context(c)
  if(x.state!=='context')return c.json(x)
  return c.json({destination:x.destination,...await x.store.status(x.reader,x.provider,now())})
 })
 app.get('/:id/login-page',async c=>{
  if(!navigation(c,true))return c.json({state:'rejected'},403)
  const x=await context(c)
  if(x.state!=='context')return cleanPage(c,'个人书源登录尚不可用','<p>请返回后台确认已审核配置与个人阅读会话。</p>')
  const status=await x.store.status(x.reader,x.provider,now())
  if(!['ready','expired','invalid'].includes(status.state))return cleanPage(c,'个人书源登录尚不可用','<p>已有会话或操作正在进行，请返回后台核实状态。</p>')
  // This is a separate script-free top-level document, not a Vue component
  // or an iframe of the ordinary site shell. The operator must still trust
  // the same-origin hosting and their browser.
  return cleanPage(c,'本人书源登录','<p>提交目的：'+x.destination+'。仅正常登录、账号状态检查；不保存密码，不读取正文。</p><form autocomplete="off" method="post" action="/api/reader-private/book-sessions/'+x.provider.sourceId+'/login"><input type="hidden" name="destination" value="'+x.destination+'"><p><label>账号 <input name="username" type="text" maxlength="256" required autocomplete="off"></label></p><p><label>密码 <input name="password" type="password" maxlength="256" required autocomplete="off"></label></p><p><label><input name="consent" value="yes" type="checkbox" required> 我确认仅本人账号并向上述目的站点提交</label></p><button>正常登录并验证账号状态</button></form>',true)
 })
 app.post('/:id/login',async c=>{
  if(!navigation(c,true))return c.json({state:'rejected'},403)
  const x=await context(c)
  if(x.state!=='context')return c.json(x,403)
  const input=await credentialForm(c),username=input?.get('username'),password=input?.get('password')
  if(!validCredential(username)||!validCredential(password)||input?.get('consent')!=='yes'||input.get('destination')!==x.destination)return c.json({state:'rejected'},400)
  const attempt=await x.store.begin(x.reader,x.provider,now())
  if(!attempt)return c.json({state:'busy'},409)
  const current=async()=>await x.trusted()&&await x.store.current(x.reader,x.provider,attempt,now())
  let token:string|null=null
  try{token=await loginPrivateBookAccount(x.provider.protocol,username,password,current)}catch{/* no private exception or log */}
  if(!await x.trusted())await x.store.invalidate(x.reader,x.provider,attempt,now())
  else await x.store.finishLogin(x.reader,x.provider,attempt,token,now())
  // Post/redirect/get prevents ordinary refresh from resubmitting credentials.
  // No upstream redirect, no query, no provider data in the fixed result URL.
  return c.redirect('/api/reader-private/book-sessions/'+x.provider.sourceId+'/login-result',303)
 })
 app.get('/:id/login-result',async c=>{
  if(!navigation(c))return c.json({state:'rejected'},403)
  const x=await context(c)
  const status=x.state==='context'?await x.store.status(x.reader,x.provider,now()):{state:x.state}
  return cleanPage(c,status.state==='verified'?'账号状态已验证':'未确认账号状态',status.state==='verified'?'<p>已验证普通账号状态，服务器只保留短期加密会话。未授权读取正文。请关闭本页，在后台检查或退出。</p>':'<p>未确认正常账号状态或个人会话已失效，请关闭本页并查看后台状态。不会自动重试。</p>')
 })
 app.post('/:id/verify',async c=>{
  const x=await context(c)
  if(x.state!=='context')return c.json(x,403)
  if(!await json(c,[]))return c.json({state:'rejected'},400)
  const claimed=await x.store.beginCheck(x.reader,x.provider,now())
  if(!claimed)return c.json({state:'busy'},409)
  const current=async()=>await x.trusted()&&await x.store.current(x.reader,x.provider,claimed.attempt,now())
  let verified=false
  try{verified=!!claimed.token&&await recheckPrivateBookAccount(x.provider.protocol,claimed.token,current)}catch{/* no private exception or log */}
  const finished=await x.store.finishCheck(x.reader,x.provider,claimed.attempt,verified&&await x.trusted(),now())
  return c.json(finished?{destination:x.destination,...await x.store.status(x.reader,x.provider,now())}:{state:'invalid',destination:x.destination},finished?200:409)
 })
 app.post('/:id/revoke',async c=>{
  const x=await context(c)
  if(x.state!=='context')return c.json(x,403)
  if(!await json(c,[]))return c.json({state:'rejected'},400)
  if(!await x.store.revoke(x.reader,x.provider,now())||!await x.trusted())return c.json({state:'invalid'},409)
  return c.json({state:'ready',destination:x.destination})
 })
 // Do not use the outer logging handler for private-provider or vault errors.
 app.onError((_error,c)=>c.json({state:'unavailable'},503))
 return app
}
