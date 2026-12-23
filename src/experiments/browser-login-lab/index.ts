import {Hono} from 'hono'
import {getCookie,setCookie} from 'hono/cookie'
import type {Bindings} from '../../lib/types'
import {issueSession,isAdmin,setSessionCookie,verifyPassword} from '../../lib/auth'
import {ReaderSessions} from '../../lib/readerSessions'
import {readerEnabled} from '../../lib/readerFeature'
import {BrowserLease,ORIGIN,type LabBrowser} from './lease'

type LabEnv=Bindings&{LOGIN_BROWSER?:LabBrowser;LAB_ENABLED?:string}
const app=new Hono<{Bindings:LabEnv}>()
const cookie='__Secure-moe_lab_reader'
const cookieOpts={secure:true,httpOnly:true,sameSite:'Strict' as const,path:'/',maxAge:1800}
const page=(title:string,body:string)=>'<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+title+'</title><main><h1>'+title+'</h1>'+body+'</main></html>'
app.use('*',async(c,next)=>{
 c.header('Cache-Control','private, no-store')
 c.header('X-Content-Type-Options','nosniff')
 c.header('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'")
 c.header('Referrer-Policy','same-origin')
 c.header('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=()')
 c.header('X-Frame-Options','DENY')
 const browser=c.env.LOGIN_BROWSER
 if(typeof browser?.acquire!=='function'||typeof browser.devtools?.newTarget!=='function'||typeof browser.closeSession!=='function'||typeof browser.getSession!=='function')return c.text('Typed browser binding unavailable',404)
 if(c.env.LAB_ENABLED!=='yes'||new URL(c.req.url).origin!==ORIGIN||!c.env.LOGIN_BROWSER||!c.env.ADMIN_PASSWORD||c.env.ADMIN_PASSWORD.length<32||!c.env.SESSION_SECRET||c.env.SESSION_SECRET.length<32)return c.text('Lab unavailable',404)
 if(c.req.method==='POST'&&c.req.header('Origin')!==ORIGIN)return c.text('Rejected',403)
 await next()
})
app.get('/',c=>c.html(page('隔离浏览器实验；非真实源登录','<p>只使用独立实验密码，绝不输入正式站点或会员密码。仅一次人工监督实验。</p><form method="post" action="/lab/login"><input name="password" type="password" maxlength="256" required autocomplete="off"><button>实验管理员登录</button></form><form method="post" action="/lab/open"><button>开启独立个人阅读会话</button></form><form method="post" action="/lab/start"><button>启动唯一实验浏览器</button></form><form method="get" action="/lab/status"><button>读取实验结果</button></form><form method="post" action="/lab/close"><button>关闭实验浏览器</button></form>')))
app.post('/lab/login',async c=>{
 // Only separate high entropy lab secret, not real site account/password.
 const r=c.req.raw.body?.getReader();if(!r)return c.text('Rejected',400)
 let bytes=0,value='';const decoder=new TextDecoder()
 try{while(true){const x=await r.read();if(x.done)break;bytes+=x.value.byteLength;if(bytes>1024){await r.cancel();return c.text('Rejected',400)}value+=decoder.decode(x.value,{stream:true})}value+=decoder.decode()}finally{r.releaseLock()}
 const p=new URLSearchParams(value),pass=p.get('password')
 if(p.size!==1||!pass||pass.length>256||!await verifyPassword(c.env,c.env.DB,pass))return c.text('Rejected',401)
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
 return c.html(page('独立个人阅读会话已开启','<a href="/">返回</a>'))
})
app.get('/consent/:nonce',async c=>{
 if(!await new BrowserLease(c.env.DB,c.env.LOGIN_BROWSER!).consent(c.req.param('nonce')))return c.text('Unavailable',404)
 // The managed browser never receives credentials or an admin cookie.
 // No links, scripts, resources, redirect, hidden account/secret fields.
 return c.html(page('合成授权实验','<p>没有真正的账号或第三方授权。点击仅确认本次合成实验。</p><form method="post"><button>确认合成授权</button></form>'))
})
app.post('/consent/:nonce',async c=>{
 if(!await new BrowserLease(c.env.DB,c.env.LOGIN_BROWSER!).consent(c.req.param('nonce'),true))return c.text('Unavailable',403)
 return c.html(page('合成授权已记录','<p>没有授予第三方阅读权限。请通知监督者立即结束浏览器。</p>'))
})
app.use('/lab/*',async(c,next)=>{if(!await new ReaderSessions(c.env.DB,()=>isAdmin(c)).verify(getCookie(c,cookie)))return c.text('Independent reader required',403);await next()})
app.post('/lab/start',async c=>{
 const who=await new ReaderSessions(c.env.DB,()=>isAdmin(c)).verify(getCookie(c,cookie))
 if(!who||!await new BrowserLease(c.env.DB,c.env.LOGIN_BROWSER!).start(who.sessionId))return c.text('Unavailable; inspect Dashboard, do not retry',409)
 return c.html(page('唯一实验已启动','<p>仅账户所有者在 Cloudflare Dashboard 操作合成确认页，监督者 90 秒内结束浏览器。</p><a href="/">返回</a>'))
})
app.get('/lab/status',async c=>{
 const who=await new ReaderSessions(c.env.DB,()=>isAdmin(c)).verify(getCookie(c,cookie))
 return who?c.json(await new BrowserLease(c.env.DB,c.env.LOGIN_BROWSER!).status(who.sessionId)):c.text('Rejected',403)
})
app.post('/lab/close',async c=>{
 const who=await new ReaderSessions(c.env.DB,()=>isAdmin(c)).verify(getCookie(c,cookie))
 const closed=!!who&&await new BrowserLease(c.env.DB,c.env.LOGIN_BROWSER!).close(who.sessionId)
 return c.json({closed,checkDashboard:true},closed?200:409)
})
app.onError((_e,c)=>c.text('Experiment unavailable; do not retry, inspect Dashboard',503))
// Explicit module-worker handler; no implicit Hono instance export.
export default {async fetch(request:Request,env:LabEnv,ctx:ExecutionContext){return app.fetch(request,env,ctx)}}
