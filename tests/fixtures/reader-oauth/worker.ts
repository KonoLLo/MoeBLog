// Separate test-only Workerd entry, never imported by production.
import {Hono} from 'hono'
import production from '../../../src/index'
import type {Bindings} from '../../../src/lib/types'
import {READER_PRIVATE_COOKIE} from '../../../src/lib/readerSessions'
import {createReaderPrivate} from '../../../src/modules/reader-private/index'
import {createReaderOAuthRoutes} from '../../../src/modules/reader-oauth/index'
import {reviewedReaderRegistry} from '../../../src/lib/readerOAuth'
type Env=Bindings&{FIXTURE_CLOCK:Fetcher;FIXTURE_PROVIDER_BROWSER:string;FIXTURE_OAUTH_KEY:string;FIXTURE_SECURE:boolean;FIXTURE_UI:Fetcher;FIXTURE_TRACE:Fetcher}
const origin='https://reader.example.org',prefix='/api/reader-private/oauth'
const registry=reviewedReaderRegistry([{id:'authorized-reader',sourceId:73,clientId:'registered-client',issuer:'https://provider.example.org/',
  authorizeEndpoint:'https://provider.example.org/authorize',tokenEndpoint:'https://provider.example.org/token',
  identityEndpoint:'https://provider.example.org/me',contentEndpoint:'https://provider.example.org/chapter',
  revokeEndpoint:'https://provider.example.org/revoke',redirectUri:origin+prefix+'/callback/authorized-reader',
  scopes:['chapters.read','profile.read']}])
const now=async(env:Bindings)=>Number(await(await (env as Env).FIXTURE_CLOCK.fetch('https://fixture-clock.invalid/now')).text())
const app=new Hono<{Bindings:Env}>()
function privateApp(secure:boolean){
  const oauth=createReaderOAuthRoutes({origin,returnPath:'/__fixture/oauth',registry,keyMaterial:env=>(env as Env).FIXTURE_OAUTH_KEY,now,
    readerCookieName:'fixture_oauth_reader',callbackCookieName:'fixture_oauth_assoc',secure})
  const router=new Hono<{Bindings:Env}>();router.route(prefix,oauth);return router
}
const oauthApp=privateApp(false),secureOAuthApp=privateApp(true)
app.use('*',async(c,next)=>{
  if(new URL(c.req.url).hostname!=='127.0.0.1')return c.text('fixture only',403)
  if(c.req.method==='POST'&&c.req.header('Origin')!==new URL(c.req.url).origin){
    const received=c.req.header('Origin')
    await c.env.FIXTURE_TRACE.fetch('https://fixture-trace.invalid/route',{method:'POST',body:JSON.stringify({path:new URL(c.req.url).pathname,method:'POST',status:403,originDisposition:received===undefined?'missing':received==='null'?'null':'mismatch'})})
    return c.json({error:'origin denied'},403)
  }
  await next();c.header('Cache-Control','private, no-store')
  // A no-referrer document makes Chromium's navigation-form Origin null.
  // Keep the initial private fixture same-origin only, still send no referrer
  // to the independent provider; callback and all other responses stay no-referrer.
  c.header('Referrer-Policy',new URL(c.req.url).pathname==='/__fixture/oauth'?'same-origin':'no-referrer')
})
app.on(['GET','POST'],'/api/auth/:action',c=>{
  if(c.req.method==='GET'&&c.req.param('action')==='me'||c.req.method==='POST'&&['login','logout'].includes(c.req.param('action')))return production.fetch(c.req.raw,c.env,c.executionCtx)
  return c.notFound()
})
app.get('/api/read/sources',c=>production.fetch(c.req.raw,c.env,c.executionCtx))
// Explicit local browser fixture transport: canonical registered HTTPS request
// is presented to the *unchanged candidate*; only this test outer wrapper maps
// the two canonical origins to independent loopback browser origins. Cookie
// attributes and actual external-site browser redirect flow are tested below.
app.all(prefix+'/*',async c=>{
  const url=new URL(c.req.url)
  if(url.pathname.startsWith(prefix+'/callback/')&&/fixture_oauth_reader=/.test(c.req.header('Cookie')??''))return c.text('fixture callback must not receive Strict reader cookie',412)
  const canonical=new URL(url.pathname+url.search,origin),headers=new Headers(c.req.raw.headers)
  if(headers.get('Origin')===url.origin)headers.set('Origin',origin)
  const request=new Request(canonical.href,{method:c.req.method,headers,body:c.req.raw.body})
  const response=await (c.env.FIXTURE_SECURE?secureOAuthApp:oauthApp).fetch(request,c.env,c.executionCtx)
  const out=new Headers(response.headers),location=out.get('Location')
  if(location?.startsWith('https://provider.example.org/authorize?')){
    const target=new URL(location)
    const local=new URL(c.env.FIXTURE_PROVIDER_BROWSER)
    if(local.protocol!=='http:'||local.hostname!=='localhost'||!local.port)throw Error('fixture provider invalid')
    out.set('Location',local.origin+target.pathname+target.search)
  }
  await c.env.FIXTURE_TRACE.fetch('https://fixture-trace.invalid/route',{method:'POST',body:JSON.stringify({path:url.pathname,method:c.req.method,status:response.status,originMatched:c.req.header('Origin')===url.origin,locationOrigin:location?new URL(location,origin).origin:null,locationPath:location?new URL(location,origin).pathname:null})})
  return new Response(response.body,{status:response.status,headers:out})
})
app.on('GET',['/__fixture/oauth','/__fixture/oauth-no-referrer'],c=>c.html('<!doctype html><html><meta charset="utf-8"><title>独立 OAuth 授权验收</title><form id="admin"><input id="password" type="password"><button id="login">本站管理员登录</button></form><button id="reader-open">开启私人阅读</button><p id="reader-status"></p><form method="post" action="/api/reader-private/oauth/authorized-reader/start"><button id="oauth-start">前往独立提供方授权</button></form><button id="oauth-status">查看状态</button><button id="oauth-confirm">确认本站授权</button><button id="oauth-read">读取授权章节</button><button id="oauth-exit">退出提供方授权</button><p id="oauth-output"></p><pre id="chapter"></pre><script src="/__fixture/oauth.js"></script></html>'))
app.get('/__fixture/oauth.js',c=>c.env.FIXTURE_UI.fetch('https://fixture-ui.invalid/oauth.js'))
app.route('/api/reader-private',createReaderPrivate({cookie:{...READER_PRIVATE_COOKIE,name:'fixture_oauth_reader',secure:false},allowTransport:url=>url.protocol==='http:'&&url.hostname==='127.0.0.1',now}))
export default app
