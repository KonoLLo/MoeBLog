/** Unmounted production candidate. A future reviewed integration must supply
 * the deployment origin and independent token-vault key; registry is initially
 * empty. No source JSON, arbitrary proxy or provider-supplied executable code. */
import {Hono,type Context} from 'hono'
import {getCookie,setCookie,deleteCookie} from 'hono/cookie'
import {isAdmin} from '../../lib/auth'
import type {Bindings} from '../../lib/types'
import {ReaderSessions,READER_PRIVATE_COOKIE} from '../../lib/readerSessions'
import {assertReaderSchema} from '../../lib/readerSchema'
import {assertReaderOAuthSchema,importReaderOAuthKey,ReaderOAuthStore} from '../../lib/readerOAuthStore'
import {reviewedReaderRegistry,makeOAuthAttempt,parseOAuthCallback,ReaderOAuthClient,OAUTH_PENDING_TTL} from '../../lib/readerOAuth'
type Env={Bindings:Bindings}
type Runtime={
  origin:string;returnPath:string;registry:ReturnType<typeof reviewedReaderRegistry>;
  keyMaterial:(env:Bindings)=>string|undefined; now:(env:Bindings)=>Promise<number>;
  readerCookieName:string;callbackCookieName:string;secure:boolean;
  send?:(url:string,init:RequestInit)=>Promise<Response>
}
const prefix='/api/reader-private/oauth'
const noBody=async(c:Context<Env>)=>{
  // User explicitly navigates with an empty POST form. No client-supplied URL,
  // scope, secret or provider parameters outside the reviewed provider ID.
  const type=c.req.header('Content-Type')?.split(';')[0]
  if(type!=='application/x-www-form-urlencoded'&&type!=='application/json')return false
  if(c.req.header('Content-Length')&&Number(c.req.header('Content-Length'))>32)return false
  const stream=c.req.raw.body?.getReader()
  if(!stream)return type==='application/x-www-form-urlencoded'
  let value='',size=0;const decoder=new TextDecoder()
  try{while(true){const chunk=await stream.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>32){await stream.cancel();return false}value+=decoder.decode(chunk.value,{stream:true})}value+=decoder.decode()}
  finally{stream.releaseLock()}
  return type==='application/x-www-form-urlencoded'?value==='':value.trim()==='{}'
}

export function createReaderOAuthRoutes(runtime:Runtime){
  const origin=new URL(runtime.origin)
  if(origin.protocol!=='https:'||origin.origin!==runtime.origin||origin.username||origin.password||
     !/^\/(?!\/)[A-Za-z0-9/_-]*$/.test(runtime.returnPath))throw Error('invalid private OAuth deployment')
  const app=new Hono<Env>()
  function callbackCookie(id:string){return {httpOnly:true,sameSite:'Lax' as const,path:prefix+'/callback/'+id,secure:runtime.secure,maxAge:OAUTH_PENDING_TTL}}
  async function getStore(c:Context<Env>){
    // Never create a table or access a production secret on an ordinary site
    // request. Only a reviewed, explicitly initiated private route gets here.
    await assertReaderSchema(c.env.DB);await assertReaderOAuthSchema(c.env.DB)
    return new ReaderOAuthStore(c.env.DB,await importReaderOAuthKey(runtime.keyMaterial(c.env)))
  }
  const identity=async(c:Context<Env>,now:number)=>new ReaderSessions(c.env.DB,()=>isAdmin(c),()=>now).verify(getCookie(c,runtime.readerCookieName))
  const getProvider=(id:string)=>{
    const p=runtime.registry.get(id)
    return p&&new URL(p.redirectUri).origin===runtime.origin?p:null
  }
  app.use('*',async(c,next)=>{
    c.header('Cache-Control','private, no-store')
    c.header('Referrer-Policy','no-referrer')
    c.header('X-Content-Type-Options','nosniff')
    c.header('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'")
    if(new URL(c.req.url).origin!==runtime.origin)return c.json({error:'private OAuth unavailable'},403)
    if(c.req.method==='POST'&&c.req.header('Origin')!==runtime.origin)return c.json({error:'private OAuth unavailable'},403)
    await next()
  })
  // Callback intentionally does NOT authenticate a user or mint a cookie for
  // a reader/admin. Existing Strict reader cookie may be absent cross-site.
  app.get('/callback/:provider',async c=>{
    const provider=getProvider(c.req.param('provider'))
    if(!provider)return c.json({error:'private OAuth unavailable'},404)
    const result=parseOAuthCallback(new URL(c.req.url),provider)
    const browser=getCookie(c,runtime.callbackCookieName)
    if(!result||!browser)return c.json({error:'private OAuth unavailable'},403)
    const store=await getStore(c),now=await runtime.now(c.env)
    const claim=await store.claim(provider,result.state,browser,now)
    if(!claim)return c.json({error:'private OAuth unavailable'},403)
    deleteCookie(c,runtime.callbackCookieName,{...callbackCookie(provider.id),maxAge:0})
    const client=new ReaderOAuthClient(provider,runtime.send)
    const grant=await client.exchange(result.code,claim.verifier,now)
    try{
      if(!await store.finish(claim,grant,await runtime.now(c.env))){
        await client.revoke(grant)
        return c.json({error:'private OAuth unavailable'},403)
      }
    }catch{await client.revoke(grant);throw Error('private OAuth unavailable')}
    // Scrub callback query; activation requires the original private identity
    // after returning to the client origin, never the callback alone.
    return c.redirect(runtime.returnPath,303)
  })
  app.get('/providers',async c=>{
    const now=await runtime.now(c.env)
    if(!await identity(c,now))return c.json({error:'private OAuth unavailable'},403)
    return c.json({providers:runtime.registry.list().filter(p=>getProvider(p.id))})
  })
  app.post('/:provider/start',async c=>{
    const provider=getProvider(c.req.param('provider'))
    if(!provider)return c.json({error:'private OAuth unavailable'},404)
    if(!await noBody(c))return c.json({error:'private OAuth unavailable'},400)
    const now=await runtime.now(c.env),reader=await identity(c,now)
    if(!reader)return c.json({error:'private OAuth unavailable'},403)
    const store=await getStore(c),attempt=await makeOAuthAttempt(provider)
    if(!await store.begin(reader,provider,attempt,now))return c.json({error:'private OAuth unavailable'},409)
    setCookie(c,runtime.callbackCookieName,attempt.browser,callbackCookie(provider.id))
    return c.redirect(attempt.authorizationUrl,303)
  })
  app.get('/:provider/status',async c=>{
    const provider=getProvider(c.req.param('provider'));if(!provider)return c.json({error:'private OAuth unavailable'},404)
    const now=await runtime.now(c.env),reader=await identity(c,now)
    if(!reader)return c.json({error:'private OAuth unavailable'},403)
    const store=await getStore(c)
    return c.json({status:await store.status(reader,provider,now)})
  })
  app.post('/:provider/confirm',async c=>{
    const provider=getProvider(c.req.param('provider'));if(!provider)return c.json({error:'private OAuth unavailable'},404)
    if(!await noBody(c))return c.json({error:'private OAuth unavailable'},400)
    const now=await runtime.now(c.env),reader=await identity(c,now)
    if(!reader)return c.json({error:'private OAuth unavailable'},403)
    const store=await getStore(c)
    return await store.confirm(reader,provider,now)?c.json({authorized:true}):c.json({error:'private OAuth unavailable'},403)
  })
  app.get('/:provider/chapter/:chapter',async c=>{
    const provider=getProvider(c.req.param('provider'));if(!provider)return c.json({error:'private OAuth unavailable'},404)
    const now=await runtime.now(c.env),reader=await identity(c,now)
    if(!reader)return c.json({error:'private OAuth unavailable'},403)
    const store=await getStore(c),active=await store.active(reader,provider,now)
    if(!active)return c.json({error:'private OAuth unavailable'},403)
    const content=await new ReaderOAuthClient(provider,runtime.send).chapter(active.grant,c.req.param('chapter'),now)
    const after=await runtime.now(c.env),current=await identity(c,after)
    if(!current||current.sessionId!==reader.sessionId||!await store.stillCurrent(active,reader,after))return c.json({error:'private OAuth unavailable'},403)
    return c.json(content) // plain title/content only; never raw provider response or credentials
  })
  app.post('/:provider/exit',async c=>{
    const provider=getProvider(c.req.param('provider'));if(!provider)return c.json({error:'private OAuth unavailable'},404)
    if(!await noBody(c))return c.json({error:'private OAuth unavailable'},400)
    const now=await runtime.now(c.env),reader=await identity(c,now)
    if(!reader)return c.json({error:'private OAuth unavailable'},403)
    const store=await getStore(c),exited=await store.exit(reader,provider,now)
    if(!exited.removed)return c.json({error:'private OAuth unavailable'},409)
    deleteCookie(c,runtime.callbackCookieName,{...callbackCookie(provider.id),maxAge:0})
    const providerRevoked=exited.grant?await new ReaderOAuthClient(provider,runtime.send).revoke(exited.grant):null
    return c.json({closed:true,providerRevoked})
  })
  // Never expose provider error bodies, URLs, codes, cookies or tokens in error
  // responses or log messages.
  app.onError((_err,c)=>c.json({error:'private OAuth unavailable'},503))
  return app
}

/** Not mounted by src/index. No registrations or resources are enabled here.
 * Future invocation requires a separately approved fixed deployment origin,
 * v6 schema migration and independent Worker secret. */
export function createProductionReaderOAuthCandidate(origin:string,keyMaterial:(env:Bindings)=>string|undefined){
  return createReaderOAuthRoutes({origin,returnPath:'/admin',keyMaterial,registry:reviewedReaderRegistry(),
    now:async()=>Math.floor(Date.now()/1000),readerCookieName:READER_PRIVATE_COOKIE.name,
    callbackCookieName:'__Secure-moe_reader_oauth',secure:true})
}
