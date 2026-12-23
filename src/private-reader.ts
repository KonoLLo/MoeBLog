/** Candidate separate private-only Worker entry. Never mount under the public
 * SPA or give this entry its public ASSETS binding. Default off. */
import {Hono,type Context} from 'hono'
import {getCookie,setCookie,deleteCookie} from 'hono/cookie'
import type {Bindings} from './lib/types'
import {verifyPassword} from './lib/auth'
import {issuePrivateReaderAdmin,validPrivateReaderAdmin} from './lib/privateReaderAdmin'
import {ReaderSessions} from './lib/readerSessions'
import {readerEnabled,setReaderEnabled} from './lib/readerFeature'
import {assertPrivateBookSchema,privateBookSourceEligibility,PrivateBookStore} from './lib/privateBookStore'
import {importPrivateBookKey,reviewedPrivateBookProviders,validPublicOrigin,validCredential,recheckPrivateBookAccount} from './lib/privateBookProvider'
import {privateContentRegistry,readPrivateBookOperation,validPrivateQuery,type PrivateReadInput,type PrivateReadFailure} from './lib/privateBookContent'
import {searchChoiceValues} from './lib/privateBookPagination'
import {mintPrivateResource,openPrivateResource} from './lib/privateBookHandles'
import {createPrivateBookAccount} from './modules/private-book-account'
import {rateLimit} from './lib/ratelimit'
type Env={Bindings:Bindings}
const adminCookie='__Host-moe_private_admin',readerCookie='__Host-moe_private_reader'
const opts={secure:true,httpOnly:true,sameSite:'Strict' as const,path:'/'}
const prefix='/api/reader-private'
const portal=prefix+'/portal'
const now=()=>Math.floor(Date.now()/1000)
const esc=(v:string)=>v.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')
const action=(url:string,label:string,fields='')=>'<form method="post" action="'+esc(url)+'">'+fields+'<button>'+esc(label)+'</button></form>'
const hidden=(key:string,value:string)=>'<input type="hidden" name="'+esc(key)+'" value="'+esc(value)+'">'
const navigation=(c:Context<Env>)=>c.req.header('Sec-Fetch-Mode')==='navigate'&&c.req.header('Sec-Fetch-Dest')==='document'&&c.req.header('Sec-Fetch-User')==='?1'
async function form(c:Context<Env>,keys:string[]){
 if(!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(c.req.header('Content-Type')||'')||Number(c.req.header('Content-Length')||0)>4096)return null
 const r=c.req.raw.body?.getReader();if(!r)return keys.length===0?new URLSearchParams():null
 let bytes=0,text='';const d=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false})
 try{while(true){const v=await r.read();if(v.done)break;bytes+=v.value.byteLength;if(bytes>4096){await r.cancel();return null}text+=d.decode(v.value,{stream:true})}text+=d.decode()
 const p=new URLSearchParams(text);return p.size===keys.length&&keys.every(k=>p.getAll(k).length===1)?p:null
 }catch{return null}finally{r.releaseLock()}
}
const style='body{max-width:48rem;margin:2rem auto;padding:0 1rem;font:17px/1.7 system-ui,sans-serif;color:#172036;background:#fff}button,input{font:inherit;margin:.25rem;padding:.45rem}article{line-height:1.9;overflow-wrap:anywhere}a{color:#235dc1}@media(prefers-color-scheme:dark){body{background:#172036;color:#f5f5f5}a{color:#90baff}}'
function page(c:Context<Env>,title:string,body:string,status=200){
 return c.html('<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+esc(title)+'</title><style>'+style+'</style><main><h1>'+esc(title)+'</h1>'+body+'</main></html>',status as 200)
}
const failure=(c:Context<Env>)=>page(c,'私有阅读未获确认','<p>请返回控制台检查本人会话。不会自动重试。</p><p><a href="'+portal+'">返回个人书源</a></p>',403)
/** Fixed, nonpersistent categories for an already verified owner/reader.
 * Never interpolate the operation, provider, URL, upstream body or exception. */
const diagnosticLabels:Record<PrivateReadFailure,string>={
 request:'本地请求未通过既定配置校验',
 authorization:'本人阅读授权已失效或未确认',
 forbidden:'上游拒绝访问（403 类）',
 'rate-limit':'上游限制请求（429 类）',
 'upstream-status':'上游未返回正常状态（其他非 200 类）',
 network:'上游连接或读取未完成',
 timeout:'请求或读取超时',
 'response-mime':'上游返回的内容类型不是预期 JSON',
 'response-json':'返回内容无法解析为有效 JSON',
 'response-byte-limit':'返回字节数超出限制',
 'response-structure-limit':'返回结构复杂度超出限制',
 'response-result-limit':'返回结果数量超出限制',
 'response-selector-limit':'返回选择器解析预算超出限制',
 'response-shape':'返回结构与审核规则不符',
 'success-marker':'返回成功条件未通过审核规则',
 'error-marker':'返回错误标记未通过审核规则',
 'ordinary-marker':'返回正常文字条件未通过审核规则',
 'empty-list':'返回了符合列表结构的空结果',
 'filtered-list':'返回有记录，但所有条目均不符合审核筛选条件',
 'response-fields':'返回的预期显示或正文字段不完整',
 'request-reference':'提交的阅读引用已失效或不符合审核规则',
 'response-reference':'返回的书籍或章节标识不符合审核规则',
 'reference-scope':'章节与已授权书籍的引用范围不匹配',
 pagination:'返回分页条件不符合审核规则',
}
const diagnosticFailure=(c:Context<Env>,reason:PrivateReadFailure)=>page(c,'私有阅读未获确认','<p role="status" data-private-diagnostic="'+esc(reason)+'">定位：'+esc(diagnosticLabels[reason])+'。</p><p>此页仅显示固定失败类别，不保存响应或凭据。不会自动重试。</p><p><a href="'+portal+'">返回个人书源</a></p>',403)
const privateAdmin=(c:Context<Env>)=>validPrivateReaderAdmin(c.env.DB,c.env.BOOK_PRIVATE_READER_ADMIN_SESSION_KEY??'',getCookie(c,adminCookie))
const defaultTransport=(url:URL,env:Bindings)=>validPublicOrigin(env.BOOK_PRIVATE_PUBLIC_ORIGIN)&&validPublicOrigin(env.BOOK_PRIVATE_READER_ORIGIN)&&env.BOOK_PRIVATE_PUBLIC_ORIGIN!==env.BOOK_PRIVATE_READER_ORIGIN&&url.origin===env.BOOK_PRIVATE_READER_ORIGIN
const registryScope=(env:Bindings)=>JSON.stringify(['private-reader-origin-v1',env.BOOK_PRIVATE_READER_ORIGIN,env.BOOK_PRIVATE_CONTENT_PROVIDERS])
async function registry(env:Bindings){
 const key=await importPrivateBookKey(env.BOOK_PRIVATE_SESSION_KEY),scope=env.BOOK_PRIVATE_CONTENT_PROVIDERS??''
 if(!key||!scope)return null
 const profiles=await reviewedPrivateBookProviders(env.BOOK_PRIVATE_PROVIDERS,env.BOOK_PRIVATE_SESSION_KEY??'',registryScope(env))
 if(!profiles)return null
 const specs=privateContentRegistry(scope,profiles)
 return specs?.length?{key,profiles,specs}:null
}
/** The alternate transport is used only by local test entry wrappers.
 * Production default entry below has no test transport or origin bypass. */
export function createPrivateReader(allowTransport=defaultTransport){
 const app=new Hono<Env>()
 app.use('*',async(c,next)=>{
  c.header('Cache-Control','private, no-store');c.header('CDN-Cache-Control','no-store');c.header('X-Content-Type-Options','nosniff')
  c.header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'")
  c.header('X-Frame-Options','DENY');c.header('Cross-Origin-Opener-Policy','noopener-allow-popups');c.header('Cross-Origin-Resource-Policy','same-origin')
  // All UI forms are script-free same-origin navigations. No cross-origin
  // resource or referrer; strict Origin required on every mutation/read POST.
  c.header('Referrer-Policy','same-origin')
  const url=new URL(c.req.url),adminKey=c.env.BOOK_PRIVATE_READER_ADMIN_SESSION_KEY
  if(c.env.BOOK_PRIVATE_READER_ENABLED!=='yes'||c.env.BOOK_PRIVATE_ENABLED!=='yes'||url.protocol!=='https:'||url.search||url.hash||!allowTransport(url,c.env)||
    !adminKey||!/^[A-Za-z0-9_-]{43}$/.test(adminKey)||adminKey===c.env.SESSION_SECRET||adminKey===c.env.BOOK_PRIVATE_SESSION_KEY)return c.text('Private reader unavailable',404)
  if(c.req.method==='POST'&&(c.req.header('Origin')!==url.origin||!navigation(c)))return c.text('Rejected',403)
  await next()
 })
 app.use('/login',rateLimit(10))
 app.use(prefix+'/reading/*',rateLimit(30))
 app.use(prefix+'/book-sessions/*',rateLimit(20))
 app.get('/',async c=>await privateAdmin(c)?c.redirect(portal,303):page(c,'本人私有阅读','<p>此独立入口只供站点所有者使用。</p>'+action('/login','登录本人管理身份','<label>管理员密码 <input type="password" name="password" required maxlength="256" autocomplete="off"></label>')))
 app.post('/login',async c=>{
  const p=await form(c,['password']),password=p?.get('password')
  if(!validCredential(password)||!await verifyPassword(c.env,c.env.DB,password))return failure(c)
  const token=await issuePrivateReaderAdmin(c.env.DB,c.env.BOOK_PRIVATE_READER_ADMIN_SESSION_KEY??'')
  if(!token)return failure(c)
  setCookie(c,adminCookie,token,{...opts,maxAge:1800})
  return c.redirect(portal,303)
 })
 app.use(prefix+'/*',async(c,next)=>{if(!await privateAdmin(c))return failure(c);await next()})
 const sessions=(c:Context<Env>)=>new ReaderSessions(c.env.DB,()=>privateAdmin(c))
 app.post(prefix+'/enable',async c=>{
  if(!await form(c,[]))return failure(c)
  await setReaderEnabled(c.env.DB,true);return c.redirect(portal,303)
 })
 app.post(prefix+'/open',async c=>{
  if(!await form(c,[])||!await readerEnabled(c.env.DB)||await sessions(c).verify(getCookie(c,readerCookie)))return failure(c)
  const issued=await sessions(c).issue();if(!issued)return failure(c)
  setCookie(c,readerCookie,issued.token,{...opts,maxAge:1800})
  return c.redirect(portal,303)
 })
 app.post(prefix+'/exit',async c=>{
  if(!await form(c,[]))return failure(c)
  const r=getCookie(c,readerCookie);if(r&&!await sessions(c).exit(r))return failure(c)
  deleteCookie(c,readerCookie,{...opts,maxAge:0})
  return c.redirect(portal,303)
 })
 app.post(prefix+'/logout',async c=>{
  if(!await form(c,[]))return failure(c)
  const r=getCookie(c,readerCookie);if(r&&!await sessions(c).exit(r))return failure(c)
  deleteCookie(c,readerCookie,{...opts,maxAge:0});deleteCookie(c,adminCookie,{...opts,maxAge:0})
  return c.redirect('/',303)
 })
 app.get(portal,async c=>{
  const reg=await registry(c.env);if(!reg)return failure(c)
  await assertPrivateBookSchema(c.env.DB)
  const enabled=await readerEnabled(c.env.DB),reader=await sessions(c).verify(getCookie(c,readerCookie))
  if(!enabled)return page(c,'个人阅读尚未开启',action(prefix+'/enable','明确开启个人阅读')+action(prefix+'/logout','退出管理身份'))
  if(!reader)return page(c,'开启独立个人会话',action(prefix+'/open','开启本人会话')+action(prefix+'/logout','退出管理身份'))
  const store=new PrivateBookStore(c.env.DB,reg.key)
  let body='<p>仅审核通过的本人书源账号。公开站点不共享此会话。</p>'
  for(const spec of reg.specs){
   const profile=reg.profiles.find(p=>p.sourceId===spec.sourceId)!
   if(await privateBookSourceEligibility(c.env.DB,profile)!=='eligible')continue
   const state=await store.status(reader,profile,now()),name=await c.env.DB.prepare('SELECT name FROM book_sources WHERE id=?').bind(spec.sourceId).first<{name:string}>()
   body+='<section><h2>'+esc(name?.name||'书源')+'</h2><p>账号状态：'+esc(state.state)+'</p>'
   if(state.state==='verified'){
    const options=(spec.search.options??[]).map((option,i)=>'<label>'+esc(option.label)+' <select name="o'+i+'">'+option.choices.map((entry,j)=>'<option value="'+j+'">'+esc(entry.label)+'</option>').join('')+'</select></label>').join('')
    body+='<p>最近验证：'+esc(new Date(state.verifiedAt!*1000).toLocaleString())+'；到期：'+esc(new Date(state.expiresAt!*1000).toLocaleString())+'</p>'+action(prefix+'/reading/'+spec.sourceId+'/search','搜索','<label>书名 <input name="query" type="text" required maxlength="100"></label>'+options)+action(prefix+'/source/'+spec.sourceId+'/verify','明确重新验证账号')+action(prefix+'/source/'+spec.sourceId+'/revoke','退出此书源')
   }else if(['ready','expired','invalid'].includes(state.state))body+='<p><a target="_blank" rel="noopener noreferrer" href="'+prefix+'/book-sessions/'+spec.sourceId+'/login-page">在洁净登录页输入本人源账号</a></p>'
   body+='</section>'
  }
  return page(c,'本人私有阅读',body+'<p><a href="'+portal+'">检查最新状态</a></p>'+action(prefix+'/exit','退出所有个人书源会话')+action(prefix+'/logout','退出管理身份'))
 })
 app.use(prefix+'/book-sessions/*',async(c,next)=>{
  const reg=await registry(c.env),id=Number(c.req.path.split('/')[4])
  if(!reg?.specs.some(s=>s.sourceId===id))return failure(c)
  await next()
 })
 app.route(prefix+'/book-sessions',createPrivateBookAccount({admin:privateAdmin,readerCookie,registryScope}))
 app.post(prefix+'/source/:id/:action',async c=>{
  if(!await form(c,[]))return failure(c)
  const reg=await registry(c.env),id=Number(c.req.param('id')),actionName=c.req.param('action')
  if(!reg||!Number.isSafeInteger(id)||id<1||!['verify','revoke'].includes(actionName??''))return failure(c)
  const profile=reg.profiles.find(p=>p.sourceId===id)
  if(!profile||!reg.specs.some(p=>p.sourceId===id)||await privateBookSourceEligibility(c.env.DB,profile)!=='eligible')return failure(c)
  await assertPrivateBookSchema(c.env.DB)
  const session=sessions(c),cookie=getCookie(c,readerCookie),reader=await session.verify(cookie)
  if(!reader)return failure(c)
  const store=new PrivateBookStore(c.env.DB,reg.key)
  if(actionName==='revoke'){if(!await store.revoke(reader,profile,now()))return failure(c);return c.redirect(portal,303)}
  const claimed=await store.beginCheck(reader,profile,now());if(!claimed)return failure(c)
  const current=async()=>{const live=await session.verify(cookie);return !!live&&live.sessionId===reader.sessionId&&await store.current(reader,profile,claimed.attempt,now())}
  const checked=!!claimed.token&&await recheckPrivateBookAccount(profile.protocol,claimed.token,current)
  await store.finishCheck(reader,profile,claimed.attempt,checked&&await current(),now())
  return c.redirect(portal,303)
 })
 app.post(prefix+'/reading/:id/:operation',async c=>{
  const reg=await registry(c.env),id=Number(c.req.param('id')),op=c.req.param('operation')??''
  if(!reg||!Number.isSafeInteger(id)||id<1||!['search','detail','toc','chapter','search-page','toc-page'].includes(op))return failure(c)
  const spec=reg.specs.find(s=>s.sourceId===id),profile=reg.profiles.find(p=>p.sourceId===id)
  if(!spec||!profile||await privateBookSourceEligibility(c.env.DB,profile)!=='eligible')return failure(c)
  await assertPrivateBookSchema(c.env.DB)
  const session=sessions(c),cookie=getCookie(c,readerCookie),reader=await session.verify(cookie)
  if(!reader)return failure(c)
  const diagnose=async(reason:PrivateReadFailure)=>{
   try{
    const live=await session.verify(cookie)
    if(live&&live.sessionId===reader.sessionId&&live.readerId===reader.readerId)return diagnosticFailure(c,reason)
   }catch{/* No detail if the independent owner/reader check cannot be confirmed. */}
   return failure(c)
  }
  const store=new PrivateBookStore(c.env.DB,reg.key),grant=await store.readGrant(reader,profile,now())
  if(!grant)return failure(c)
  const current=async()=>{const live=await session.verify(cookie);return !!live&&live.sessionId===reader.sessionId&&live.readerId===reader.readerId&&await store.stillRead(reader,profile,grant,now())}
  const p=await form(c,op==='search'?['query',...(spec.search.options??[]).map((_,i)=>'o'+i)]:['handle']);if(!p)return diagnose('request')
  let input:PrivateReadInput,tocPage:number|undefined
  if(op==='search'){
   const query=p.get('query'),rawChoices=(spec.search.options??[]).map((_,i)=>p.get('o'+i))
   if(!validPrivateQuery(query)||rawChoices.some(v=>!v||!/^[0-7]$/.test(v)))return diagnose('request')
   const choices=rawChoices.map(Number)
   if(!searchChoiceValues(spec.search.options,choices))return diagnose('request')
   input={operation:'search',query,choices}
  }
  else{
   const resource=await openPrivateResource(reg.key,reader,profile,grant,p.get('handle'));if(!resource)return diagnose('request-reference')
   if(op==='chapter'){
    if(resource.kind!=='chapter')return diagnose('request-reference')
    input={operation:'chapter',bookId:resource.bookId,chapterId:resource.chapterId,...(resource.tocTitle!==undefined?{tocTitle:resource.tocTitle}:{})};tocPage=resource.tocPage
   }else if(op==='search-page'){
    if(resource.kind!=='search-page'||!spec.search.pagination)return diagnose('request-reference')
    input={operation:'search',query:resource.query,choices:resource.choices,page:resource.page}
   }else if(op==='toc-page'){
    if(resource.kind!=='toc-page'||!spec.toc.pagination)return diagnose('request-reference')
    input={operation:'toc',bookId:resource.bookId,page:resource.page}
   }else{
    if(resource.kind!=='book'||(op!=='detail'&&op!=='toc'))return diagnose('request-reference')
    input=op==='detail'?{operation:'detail',bookId:resource.bookId}:{operation:'toc',bookId:resource.bookId}
   }
  }
  const outcome=await readPrivateBookOperation(profile,spec,input,grant.token,current)
  if(!outcome.ok){await store.invalidateRead(reader,profile,grant,now());return diagnose(outcome.reason)}
  if(!await current()){await store.invalidateRead(reader,profile,grant,now());return diagnose('authorization')}
  const result=outcome.value
  const href=prefix+'/reading/'+id+'/',mint=async(item:Parameters<typeof mintPrivateResource>[4])=>mintPrivateResource(reg.key,reader,profile,grant,item)
  let title='',body=''
  if(result.operation==='search'&&input.operation==='search'){
   title='搜索结果';for(const item of result.items){body+=action(href+'detail',item.title,hidden('handle',await mint({kind:'book',bookId:item.id})))}
   if(result.nextPage!==undefined)body+=action(href+'search-page','下一页搜索结果',hidden('handle',await mint({kind:'search-page',query:input.query,choices:input.choices??[],page:result.nextPage})))
  }else if(result.operation==='detail'&&input.operation==='detail'){
   title=result.title;body='<p>'+esc(result.summary)+'</p>'+action(href+'toc','打开目录',hidden('handle',await mint({kind:'book',bookId:input.bookId})))
  }else if(result.operation==='toc'&&input.operation==='toc'){
   title='章节目录';for(const item of result.items)body+=action(href+'chapter',item.title,hidden('handle',await mint({kind:'chapter',bookId:input.bookId,chapterId:item.id,...(spec.chapter.titleFromToc?{tocTitle:item.title}:{}),...(result.page!==undefined?{tocPage:result.page}:{})})))
   if(result.nextPage!==undefined)body+=action(href+'toc-page','下一页目录',hidden('handle',await mint({kind:'toc-page',bookId:input.bookId,page:result.nextPage})))
  }else if(result.operation==='chapter'&&input.operation==='chapter'){
   title=result.title;body='<article>'+result.text.split(/\r?\n/).map(text=>'<p>'+esc(text)+'</p>').join('')+'</article>'+(tocPage!==undefined?action(href+'toc-page','返回本页目录',hidden('handle',await mint({kind:'toc-page',bookId:input.bookId,page:tocPage}))):action(href+'toc','返回目录',hidden('handle',await mint({kind:'book',bookId:input.bookId}))))
  }else return failure(c)
  if((result.operation==='search'||result.operation==='toc')&&!result.items.length&&!result.unavailable)body+='<p>返回了符合列表结构的空结果。</p>'
  if((result.operation==='search'||result.operation==='toc')&&result.unavailable)body+='<p>有 '+result.unavailable+' 条不符合已审核普通文字条件，未开放阅读；不会读取外部网页或媒体。</p>'
  if((result.operation==='search'||result.operation==='toc')&&result.page!==undefined)body='<p>当前页码：'+result.page+'</p>'+body+(result.limited?'<p>已达本次审核分页上限，剩余内容尚未读取。</p>':'')
  if(!await current())return diagnose('authorization')
  return page(c,title,body+'<p><a href="'+portal+'">返回个人书源</a></p>'+action(prefix+'/exit','退出个人阅读'))
 })
 app.notFound(c=>c.text('Private reader unavailable',404))
 app.onError((_e,c)=>c.text('Private reader unavailable',503))
 return app
}
export default createPrivateReader()
