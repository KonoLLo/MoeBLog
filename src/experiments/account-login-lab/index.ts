import {Hono} from 'hono'
import {getCookie,setCookie} from 'hono/cookie'
import type {Bindings} from '../../lib/types'
import {issueSession,isAdmin,setSessionCookie,verifyPassword} from '../../lib/auth'
import {ReaderSessions} from '../../lib/readerSessions'
import {readerEnabled} from '../../lib/readerFeature'
import {parseProvider,validCredential,verifyAccount} from './provider'
const ORIGIN='https://login-lab.hidekk.cn'
type LabEnv=Bindings&{ACCOUNT_LAB_ENABLED?:string;LAB_PROVIDER?:string}
const app=new Hono<{Bindings:LabEnv}>()
const cookie='__Secure-moe_account_lab'
const cookieOpts={secure:true,httpOnly:true,sameSite:'Strict' as const,path:'/',maxAge:1800}
const page=(title:string,body:string)=>'<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+title+'</title><main><h1>'+title+'</h1>'+body+'</main></html>'
const epoch="COALESCE((SELECT value FROM site_config WHERE key='session_epoch'),'0')"
const live=`EXISTS(SELECT 1 FROM personal_reader_session s JOIN personal_reader_owner o ON o.owner_id=s.owner_id AND o.slot=1 AND o.enabled=1 WHERE s.session_id=account_login_lab.reader_session AND s.epoch=${epoch} AND s.expires_at>?)`
const now=()=>Math.floor(Date.now()/1000)
async function form(request:Request,keys:string[]):Promise<URLSearchParams|null>{
 if(!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(request.headers.get('Content-Type')||'')||Number(request.headers.get('Content-Length')||0)>4096)return null
 const r=request.body?.getReader();if(!r)return null
 let bytes=0,value='';const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false})
 try{while(true){const x=await r.read();if(x.done)break;bytes+=x.value.byteLength;if(bytes>4096){await r.cancel();return null}value+=decoder.decode(x.value,{stream:true})}value+=decoder.decode()
 const p=new URLSearchParams(value)
 return p.size===keys.length&&keys.every(k=>p.getAll(k).length===1)?p:null
 }catch{return null}finally{r.releaseLock()}
}
app.use('*',async(c,next)=>{
 c.header('Cache-Control','private, no-store')
 c.header('X-Content-Type-Options','nosniff')
 c.header('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'")
 c.header('Referrer-Policy','same-origin')
 c.header('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=()')
 c.header('X-Frame-Options','DENY')
 const url=new URL(c.req.url)
 if(c.env.ACCOUNT_LAB_ENABLED!=='yes'||url.origin!==ORIGIN||url.search||url.hash||!c.env.ADMIN_PASSWORD||c.env.ADMIN_PASSWORD.length<32||!c.env.SESSION_SECRET||c.env.SESSION_SECRET.length<32||!parseProvider(c.env.LAB_PROVIDER))return c.text('Lab unavailable',404)
 if(c.req.method==='POST'&&c.req.header('Origin')!==ORIGIN)return c.text('Rejected',403)
 await next()
})
app.get('/',c=>c.html(page('隔离账号验证实验','<p>只输入独立实验管理员密码。会员密码只在下一步明确目的站点并授权后由本人输入。</p><form method="post" action="/lab/login"><input name="password" type="password" maxlength="256" required autocomplete="off"><button>实验管理员登录</button></form><form method="post" action="/lab/open"><button>开启独立个人会话</button></form><form method="get" action="/lab/verify"><button>查看私有账号验证页</button></form>')))
app.post('/lab/login',async c=>{
 const p=await form(c.req.raw,['password']),pass=p?.get('password')
 if(!validCredential(pass)||!await verifyPassword(c.env,c.env.DB,pass))return c.text('Rejected',401)
 setSessionCookie(c,await issueSession(c.env,c.env.DB))
 return c.html(page('实验管理员已登录','<a href="/">返回</a>'))
})
app.use('/lab/*',async(c,next)=>{if(!await isAdmin(c))return c.text('Administrator required',401);await next()})
app.post('/lab/open',async c=>{
 if(!await readerEnabled(c.env.DB))return c.text('Reader disabled',403)
 const sessions=new ReaderSessions(c.env.DB,()=>isAdmin(c))
 if(await sessions.verify(getCookie(c,cookie)))return c.text('Already opened',409)
 const issued=await sessions.issue();if(!issued)return c.text('Reader unavailable',403)
 setCookie(c,cookie,issued.token,cookieOpts)
 return c.html(page('独立个人会话已开启','<a href="/">返回</a>'))
})
app.get('/lab/verify',async c=>{
 const who=await new ReaderSessions(c.env.DB,()=>isAdmin(c)).verify(getCookie(c,cookie))
 if(!who)return c.text('Independent reader required',403)
 const provider=parseProvider(c.env.LAB_PROVIDER)!
 const row=await c.env.DB.prepare('SELECT reader_session,phase,verified FROM account_login_lab WHERE slot=1').first<{reader_session:string;phase:string;verified:number}>()
 if(row)return c.json(row.reader_session===who.sessionId?{phase:row.phase,verified:row.verified===1&&row.phase==='finished'}:{phase:'unavailable',verified:false})
 return c.html(page('一次性本人账号验证','<p>提交目的：'+provider.origin+'。仅一次正常登录及一次账号状态检查。不读取正文，不保存账号密码或会话。</p><form method="post" action="/lab/verify" autocomplete="off"><input type="hidden" name="destination" value="'+provider.origin+'"><label>本人账号 <input name="username" type="text" maxlength="256" required autocomplete="off"></label><label>密码 <input name="password" type="password" maxlength="256" required autocomplete="off"></label><label><input name="consent" type="checkbox" value="yes" required> 我确认仅此次本人账号验证并向上述目的站点提交</label><button>验证一次</button></form>'))
})
app.post('/lab/verify',async c=>{
 const sessions=new ReaderSessions(c.env.DB,()=>isAdmin(c)),sessionCookie=getCookie(c,cookie),who=await sessions.verify(sessionCookie)
 if(!who)return c.text('Independent reader required',403)
 const provider=parseProvider(c.env.LAB_PROVIDER)!
 const p=await form(c.req.raw,['username','password','consent','destination'])
 const username=p?.get('username'),password=p?.get('password')
 if(!validCredential(username)||!validCredential(password)||p?.get('consent')!=='yes'||p.get('destination')!==provider.origin)return c.text('Rejected',400)
 const time=now()
 // The one-shot slot is never removed/refunded/reset, even on a thrown
 // provider request, failed authentication, revocation or timeout.
 const claim=await c.env.DB.prepare(`INSERT OR IGNORE INTO account_login_lab(slot,reader_session,deadline,phase,verified)
 SELECT 1,s.session_id,MIN(?,s.expires_at),'claimed',0 FROM personal_reader_session s JOIN personal_reader_owner o ON o.owner_id=s.owner_id AND o.slot=1 AND o.enabled=1
 WHERE s.session_id=? AND s.epoch=${epoch} AND s.expires_at>?`).bind(time+60,who.sessionId,time+30).run()
 if(claim.meta.changes!==1)return c.json({phase:'unavailable',verified:false},409)
 const stillAuthorized=async()=>{
  const current=await sessions.verify(sessionCookie),t=now()
  if(!current||current.sessionId!==who.sessionId)return false
  return !!await c.env.DB.prepare(`SELECT 1 FROM account_login_lab WHERE slot=1 AND phase='claimed' AND reader_session=? AND deadline>? AND ${live}`).bind(who.sessionId,t,t).first()
 }
 let verified=false
 try{verified=await verifyAccount(provider,username,password,stillAuthorized)}catch{/* no private exception/log */}
 const t=now()
 const result=await c.env.DB.prepare(`UPDATE account_login_lab SET phase='finished',verified=? WHERE slot=1 AND phase='claimed' AND reader_session=? AND deadline>? AND ${live}`).bind(verified?1:0,who.sessionId,t,t).run()
 return c.json({phase:result.meta.changes===1?'finished':'unavailable',verified:verified&&result.meta.changes===1})
})
app.onError((_e,c)=>c.text('Experiment unavailable; do not retry',503))
export default {async fetch(request:Request,env:LabEnv,ctx:ExecutionContext){return app.fetch(request,env,ctx)}}
