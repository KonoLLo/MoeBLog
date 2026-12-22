/** Production-style router, disabled until the site owner explicitly enables it.
 * Fixed site-owned demo only. Explicit reviewed provider registrations can be
 * added separately; no source-supplied URL/script/token or proxy accepted. */
import {Hono,type Context} from 'hono'
import {getCookie,setCookie,deleteCookie} from 'hono/cookie'
import type {Bindings} from '../../lib/types'
import {isAdmin,requireAdmin} from '../../lib/auth'
import {ReaderSessions} from '../../lib/readerSessions'
import {assertReaderSchema} from '../../lib/readerSchema'
import {readerEnabled,setReaderEnabled} from '../../lib/readerFeature'
import {ReaderAuthorizationStore} from '../../lib/readerAuthorizationStore'
import {beginReaderAuthorization,confirmReaderAuthorization,acceptReaderGrant,currentReaderGrant,verifyReaderGrant,canReadAuthorized,endReaderAuthorization,type AccountBinding} from '../../lib/readerAccount'
import {ownedDemoAdapter,OWNED_PROVIDER,OWNED_PUBLICATION,OWNED_TITLE,OWNED_CHAPTER,OWNED_CONTENT} from './ownedDemo'
type Env={Bindings:Bindings}
type Runtime={now:(env:Bindings)=>Promise<number>;allowTransport:(url:URL)=>boolean;cookie:{name:string;httpOnly:true;sameSite:'Strict';path:string;secure:boolean;maxAge:number}}
// The production wiring supplies only real wall-clock/HTTPS/secure cookie. Tests
// inject isolated transport and clock implementations outside src.
export function createReaderPrivate(runtime:Runtime){
  const app=new Hono<Env>()
  const {name:cookie,...cookieOptions}=runtime.cookie
  const time=runtime.now
  async function context(c:Context<Env>){
    const now=await time(c.env),sessions=new ReaderSessions(c.env.DB,()=>isAdmin(c),()=>now)
    const token=getCookie(c,cookie),who=await sessions.verify(token)
    const binding:AccountBinding|null=who?{identity:who,providerId:OWNED_PROVIDER,sourceId:OWNED_PUBLICATION}:null
    return {now,sessions,token,binding,store:new ReaderAuthorizationStore(c.env.DB),adapter:ownedDemoAdapter(()=>now)}
  }
  async function body(c:Context<Env>,key?:string,boolean=false){
    if((c.req.header('Content-Length')&&Number(c.req.header('Content-Length'))>1024)||!c.req.header('Content-Type')?.startsWith('application/json'))return null
    // Read a small bounded stream rather than unlimited JSON input.
    const stream=c.req.raw.body?.getReader();if(!stream)return null
    let size=0,text='';const decoder=new TextDecoder()
    try{while(true){const {value,done}=await stream.read();if(done)break;size+=value.byteLength;if(size>1024){await stream.cancel();return null}text+=decoder.decode(value,{stream:true})}text+=decoder.decode()}
    finally{stream.releaseLock()}
    try{const value=JSON.parse(text);if(!value||typeof value!=='object'||Array.isArray(value))return null
      return key?Object.keys(value).length===1&&typeof value[key]===(boolean?'boolean':'string')?value:null:Object.keys(value).length===0?value:null
    }catch{return null}
  }
  app.use('*',async(c,next)=>{
    c.header('Cache-Control','private, no-store');c.header('X-Content-Type-Options','nosniff')
    const url=new URL(c.req.url)
    if(!runtime.allowTransport(url))return c.json({error:'HTTPS required'},403)
    if(c.req.method==='POST'&&c.req.header('Origin')!==url.origin)return c.json({error:'same origin required'},403)
    await next()
  })
  app.use('*',requireAdmin())
  app.use('*',async(c,next)=>{
    await assertReaderSchema(c.env.DB)
    if(c.req.path.endsWith('/settings'))return next()
    if(!await readerEnabled(c.env.DB)){deleteCookie(c,cookie,{...cookieOptions,maxAge:0});return c.json({error:'personal reading disabled'},403)}
    await next()
  })
  app.get('/settings',async c=>c.json({enabled:await readerEnabled(c.env.DB)}))
  app.post('/settings',async c=>{
    // Same bounded JSON decoder as existing private requests, one boolean only.
    const input=await body(c,'enabled',true)
    if(!input||typeof input.enabled!=='boolean')return c.json({error:'invalid setting'},400)
    await setReaderEnabled(c.env.DB,input.enabled)
    if(!input.enabled)deleteCookie(c,cookie,{...cookieOptions,maxAge:0})
    return c.json({enabled:input.enabled})
  })
  app.get('/status',async c=>{
    const a=await context(c)
    if(!a.binding)return c.json({open:false,verified:false})
    const row=await a.store.get(a.binding,a.now),grant=row&&currentReaderGrant(row.state,a.binding,a.now)
    const checked=grant?await a.adapter.verify(grant):null,now=await time(c.env)
    const verified=grant&&row&&verifyReaderGrant(row.state,a.binding,checked,now)
    return c.json({open:true,verified:!!(verified&&row&&canReadAuthorized(verified,a.binding,now,0)&&await a.store.stillCurrent(a.binding,row,now))})
  })
  app.post('/open',async c=>{
    if(!await body(c))return c.json({error:'invalid open request'},400)
    const a=await context(c)
    if(a.binding)return c.json({error:'exit current reading session first'},409)
    const issued=await a.sessions.issue()
    if(!issued)return c.json({error:'personal reading unavailable'},403)
    setCookie(c,cookie,issued.token,cookieOptions)
    return c.json({open:true})
  })
  app.post('/begin',async c=>{
    if(!await body(c))return c.json({error:'invalid begin request'},400)
    const a=await context(c);if(!a.binding)return c.json({error:'open personal reading first'},403)
    const id=crypto.randomUUID(),state=beginReaderAuthorization(a.binding,id,Math.min(a.now+60,a.binding.identity.sessionExpiresAt),Math.min(a.now+300,a.binding.identity.sessionExpiresAt),a.now)
    if(!state||!await a.store.start(a.binding,state,a.now))return c.json({error:'existing authorization; exit and reopen'},409)
    return c.json({requestId:id})
  })
  app.post('/confirm',async c=>{
    const input=await body(c,'requestId');if(!input||input.requestId.length>128)return c.json({error:'invalid confirmation'},400)
    const a=await context(c);if(!a.binding)return c.json({error:'open personal reading first'},403)
    const old=await a.store.get(a.binding,a.now),next=old&&confirmReaderAuthorization(old.state,a.binding,input.requestId,a.now)
    if(!old||!next||!await a.store.change(a.binding,old,next,a.now))return c.json({error:'authorization no longer pending'},409)
    // First atomically claim the transition, then call the fixed local adapter.
    const grant=await a.adapter.authorize(next.request),checkedAt=await time(c.env)
    const accepted=acceptReaderGrant(next,a.binding,grant,checkedAt)
    const claimed={version:old.version+1,state:next}
    if(!accepted||!await a.store.change(a.binding,claimed,accepted,checkedAt)){if(grant)await a.adapter.revoke(grant);return c.json({error:'authorization unavailable'},403)}
    return c.json({ok:true})
  })
  app.get('/chapter',async c=>{
    const a=await context(c);if(!a.binding)return c.json({error:'personal reading required'},403)
    const row=await a.store.get(a.binding,a.now),grant=row&&currentReaderGrant(row.state,a.binding,a.now)
    const checked=grant?await a.adapter.verify(grant):null,now=await time(c.env)
    const verified=grant&&row&&verifyReaderGrant(row.state,a.binding,checked,now)
    if(!row||!verified||!canReadAuthorized(verified,a.binding,now,0)||!await a.store.stillCurrent(a.binding,row,now))return c.json({error:'authorization required'},403)
    // Fixed site-owned content only; no chapter URL/identifier supplied by user.
    return c.json({title:OWNED_TITLE,chapter:OWNED_CHAPTER,content:OWNED_CONTENT})
  })
  app.post('/exit',async c=>{
    if(!await body(c))return c.json({error:'invalid exit request'},400)
    const a=await context(c)
    try{
      if(a.binding){const row=await a.store.get(a.binding,a.now);if(row){const ended=endReaderAuthorization(row.state);if(await a.store.change(a.binding,row,ended.state,a.now)&&ended.revoke)await a.adapter.revoke(ended.revoke)}}
      // The FK cascade removes the durable authorization. No remote entitlement
      // exists in this adapter; a future external adapter needs independent review.
      if(a.token&&!await a.sessions.exit(a.token))return c.json({error:'exit not confirmed'},403)
      return c.json({ok:true})
    }finally{deleteCookie(c,cookie,{...cookieOptions,maxAge:0})}
  })
  app.onError((_err,c)=>c.json({error:'personal reading unavailable'},503))
  return app
}
