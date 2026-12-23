/** Administrator-only reviewed login, account status, logout and fixed
 * reading operations. Never invokes the public signer or source scripts. */
import {Hono,type Context} from 'hono'
import type {Bindings} from '../../lib/types'
import {requireAdmin,isAdmin} from '../../lib/auth'
import {privateBookSourceEligibility} from '../../lib/privateBookStore'
import {adminBookKey} from '../../lib/adminBookKey'
import {LOGIN_PREVIEW_MAX_BYTES,readerCredentialLayout} from '../../lib/readerLoginPreview'
import {initializeAdminBookSchema,AdminBookStore,type AdminBookIdentity} from '../../lib/adminBookStore'
import {privateContentRegistry,readPrivateBookOperation,validPrivateQuery,type PrivateReadInput,type PrivateReadFailure} from '../../lib/privateBookContent'
import {searchChoiceValues} from '../../lib/privateBookPagination'
import {mintAdminBookResource,openAdminBookResource} from '../../lib/adminBookHandles'
import {reviewedPrivateBookProviders,validCredential,loginPrivateBookAccount,recheckPrivateBookAccount} from '../../lib/privateBookProvider'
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
// Fixed local reader chrome, pinned in CSP; source text cannot supply CSS.
const accountStyle='html{color-scheme:light dark;font-family:system-ui,-apple-system,sans-serif}body{margin:0;color:#172033;background:#f4f5f7}main{box-sizing:border-box;max-width:46rem;margin:0 auto;padding:clamp(16px,4vw,32px);min-height:100vh;background:#fff}h1{font-size:1.5rem;line-height:1.3;margin:0 0 1rem}p,article{line-height:1.8;overflow-wrap:anywhere}form{margin:.7rem 0}label{display:block;margin:.4rem 0}input,select,button,a{font:inherit}input:not([type=hidden]):not([type=checkbox]),select{box-sizing:border-box;width:100%;min-height:44px;padding:.5rem;border:1px solid #8c96a7;border-radius:8px;background:transparent;color:inherit}button,a{display:inline-block;box-sizing:border-box;min-height:44px;padding:.6rem .85rem;border-radius:8px;color:#1558b0;background:transparent}button{border:1px solid #8c96a7}a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #1462cf;outline-offset:2px}article{font-size:1.05rem}article p{margin:.8em 0}nav{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;margin:1rem 0}nav form{margin:0}@media(prefers-color-scheme:dark){body{color:#edf0f7;background:#151923}main{background:#1d2431}a,button{color:#a8ceff;border-color:#78879d}}'
function cleanPage(c:Context<Env>,title:string,body:string,initial=false,status:200|403=200){
 c.header('Content-Security-Policy',"default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'; style-src 'sha256-1asQ+ES9dPgl26T8mnalINY7d6LQlwWXyOZlRZ8+N7E='")
 c.header('Cross-Origin-Opener-Policy','noopener-allow-popups')
 c.header('X-Frame-Options','DENY')
 // Form navigation must retain the real same-origin Origin header.
 // No cross-origin referrer or resources; result uses no-referrer.
 c.header('Referrer-Policy',initial?'same-origin':'no-referrer')
 return c.html('<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+title+'</title><style>'+accountStyle+'</style><main><h1>'+title+'</h1>'+body+'</main></html>',status)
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
const esc=(v:string)=>v.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')
const action=(url:string,label:string,fields='')=>'<form method="post" action="'+esc(url)+'">'+fields+'<button>'+esc(label)+'</button></form>'
const accountPath=(id:number)=>'/api/read/admin/account/'+id
const accountLink=(id:number,path:string,label:string)=>'<a href="'+accountPath(id)+path+'">'+esc(label)+'</a>'
const accountNav=(id:number,reading=false)=>'<nav>'+accountLink(id,'/login-result','账号状态')+(reading?accountLink(id,'/parse','返回书源阅读'):'')+'</nav>'
const hidden=(key:string,value:string)=>'<input type="hidden" name="'+esc(key)+'" value="'+esc(value)+'">'
async function form(c:Context<Env>,keys:string[]){
 if(!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(c.req.header('Content-Type')||'')||Number(c.req.header('Content-Length')||0)>4096)return null
 const r=c.req.raw.body?.getReader();if(!r)return keys.length===0?new URLSearchParams():null
 let bytes=0,text='';const d=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false})
 try{while(true){const v=await r.read();if(v.done)break;bytes+=v.value.byteLength;if(bytes>4096){await r.cancel();return null}text+=d.decode(v.value,{stream:true})}text+=d.decode()
 const p=new URLSearchParams(text);return p.size===keys.length&&keys.every(k=>p.getAll(k).length===1)?p:null
 }catch{return null}finally{r.releaseLock()}
}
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
export function createAdminBookAccount(){
 const app=new Hono<Env>()
 app.use('*',async(c,next)=>{
  c.header('Cache-Control','private, no-store');c.header('CDN-Cache-Control','no-store');c.header('X-Content-Type-Options','nosniff');c.header('Referrer-Policy','no-referrer')
  const url=new URL(c.req.url)
  if(url.protocol!=='https:'||url.search||url.hash||c.req.method==='POST'&&c.req.header('Origin')!==url.origin)return c.json({state:'rejected'},403)
  await next()
 })
 app.use('*',requireAdmin())
 async function epoch(c:Context<Env>){
  const result=await c.env.DB.prepare("SELECT COALESCE((SELECT value FROM site_config WHERE key='session_epoch'),'0') AS value").first<{value:string}>()
  return typeof result?.value==='string'&&/^(0|[1-9][0-9]*)$/.test(result.value)&&Number.isSafeInteger(Number(result.value))?result.value:null
 }
 async function context(c:Context<Env>){
  if(c.env.BOOK_ADMIN_ENABLED!=='yes')return {state:'disabled'} as const
  const id=sourceId(c.req.param('id'));if(id===null)return {state:'unsupported'} as const
  const selected=await adminBookKey(c.env)
  if(!selected)return {state:'unavailable',reason:'key-required'} as const
  const {material,key}=selected
  const providers=await reviewedPrivateBookProviders(c.env.BOOK_PRIVATE_PROVIDERS,material,'admin-book-v1:'+ (c.env.BOOK_PRIVATE_CONTENT_PROVIDERS??''))
  if(!key||!providers)return {state:'unavailable',reason:'login-config'} as const
  const provider=providers.find(x=>x.sourceId===id)
  if(!provider)return {state:'unconfigured'} as const
  const eligible=await privateBookSourceEligibility(c.env.DB,provider)
  if(eligible!=='eligible')return {state:eligible} as const
  const initial=await epoch(c)
  if(initial===null||!await isAdmin(c)||await epoch(c)!==initial)return {state:'unavailable'} as const
  const identity:AdminBookIdentity=Object.freeze({epoch:initial})
  const trusted=async()=>await epoch(c)===initial&&await isAdmin(c)&&await epoch(c)===initial
  await initializeAdminBookSchema(c.env.DB,trusted)
  const rawContent=c.env.BOOK_PRIVATE_CONTENT_PROVIDERS
  const specs=privateContentRegistry(rawContent,providers),spec=specs?.find(s=>s.sourceId===id)
  const parseState=spec?'available':rawContent?.trim()&&!specs?'invalid-config':'not-configured'
  return {state:'context',destination:provider.protocol.origin,provider,identity,store:new AdminBookStore(c.env.DB,key),trusted,key,spec,parseState} as const
 }
 app.get('/:id/status',async c=>{
  const x=await context(c)
  if(x.state!=='context')return c.json(x)
  return c.json({destination:x.destination,canParse:!!x.spec,parseState:x.parseState,...await x.store.status(x.identity,x.provider,now())})
 })
 app.get('/:id/login-page',async c=>{
  if(!navigation(c,true))return c.json({state:'rejected'},403)
  const x=await context(c)
  if(x.state!=='context')return cleanPage(c,'书源账号登录尚不可用','<p>请返回后台确认已审核配置与管理员账号。</p>')
  const status=await x.store.status(x.identity,x.provider,now())
  if(!['ready','expired','invalid'].includes(status.state))return cleanPage(c,'书源账号登录尚不可用','<p>已有会话或操作正在进行。</p>'+accountNav(x.provider.sourceId))
  // Read only the bounded static login declaration. Any dynamic code,
  // unsupported controls, arbitrary labels and source defaults are ignored.
  // All actual input names and the action below remain server-owned.
  const declaration=await c.env.DB.prepare(
   `SELECT CASE WHEN json_valid(rule_json) THEN CASE
     WHEN length(CAST(json_extract(rule_json,'$.loginUi') AS BLOB))<=?
     THEN json_extract(rule_json,'$.loginUi') ELSE NULL END ELSE NULL END AS layout
    FROM book_sources WHERE id=?`
  ).bind(LOGIN_PREVIEW_MAX_BYTES,x.provider.sourceId).first<{layout:string|null}>()
  if(!await x.trusted())return c.json({state:'rejected'},403)
  const fields=readerCredentialLayout(declaration?.layout,declaration?.layout!=null).map(row=>
   '<p><label>'+row.label+' <input name="'+row.role+'" type="'+(row.role==='password'?'password':'text')+'" maxlength="256" required autocomplete="off"></label></p>'
  ).join('')
  // This is a separate script-free top-level document, not a Vue component
  // or an iframe of the ordinary site shell. The operator must still trust
  // the same-origin hosting and their browser.
  return cleanPage(c,'书源账号登录','<p>提交目的：'+x.destination+'。仅正常登录、账号状态检查；不保存密码，不读取正文。</p><p>静态登录声明仅影响账号和密码的显示顺序与标签。不会执行源的登录脚本、按钮动作或验证码流程；实际提交仍使用已审核的普通登录协议。</p><form autocomplete="off" method="post" action="/api/read/admin/account/'+x.provider.sourceId+'/login"><input type="hidden" name="destination" value="'+x.destination+'">'+fields+'<p><label><input name="consent" value="yes" type="checkbox" required> 我确认仅本人账号并向上述目的站点提交</label></p><button>正常登录并验证账号状态</button></form>',true)
 })
 app.post('/:id/login',async c=>{
  if(!navigation(c,true))return c.json({state:'rejected'},403)
  const x=await context(c)
  if(x.state!=='context')return c.json(x,403)
  const input=await credentialForm(c),username=input?.get('username'),password=input?.get('password')
  if(!validCredential(username)||!validCredential(password)||input?.get('consent')!=='yes'||input.get('destination')!==x.destination)return c.json({state:'rejected'},400)
  const attempt=await x.store.begin(x.identity,x.provider,now())
  if(!attempt)return c.json({state:'busy'},409)
  const current=async()=>await x.trusted()&&await x.store.current(x.identity,x.provider,attempt,now())
  let token:string|null=null
  try{token=await loginPrivateBookAccount(x.provider.protocol,username,password,current)}catch{/* no private exception or log */}
  if(!await x.trusted())await x.store.invalidate(x.identity,x.provider,attempt,now())
  else await x.store.finishLogin(x.identity,x.provider,attempt,token,now())
  // Post/redirect/get prevents ordinary refresh from resubmitting credentials.
  // No upstream redirect, no query, no provider data in the fixed result URL.
  return c.redirect('/api/read/admin/account/'+x.provider.sourceId+'/login-result',303)
 })
 app.get('/:id/login-result',async c=>{
  if(!navigation(c))return c.json({state:'rejected'},403)
  const x=await context(c)
  if(x.state!=='context')return cleanPage(c,'书源账号暂不可用','<p>请返回小说源设置检查功能开关、会话密钥及已审核登录配置。不会自动重试。</p>',false,403)
  const status=await x.store.status(x.identity,x.provider,now())
  if(!await x.trusted())return c.json({state:'rejected'},403)
  const id=x.provider.sourceId
  let title='书源账号状态',body=''
  if(status.state==='verified'){
   title='账号状态已验证'
   const remaining=Math.max(0,Math.ceil(((status.expiresAt??now())-now())/60))
   body='<p>已正常验证账号。本站只保留短期加密会话，约剩余 '+remaining+' 分钟；不代表源站持续授权。</p>'+
    (x.spec?'<nav>'+accountLink(id,'/parse','继续认证书源阅读')+'</nav>':'<p>账号已验证，但本站尚无可用的已审核普通文字阅读配置；暂不可解析正文。不会执行原生源脚本。</p>')
  }else if(status.state==='pending'){
   body='<p>正在验证或等待状态确认。可以检查状态或在本站退出，不会自动重试。</p>'
  }else{
   body='<p>本站暂无有效账号会话。可使用审核后的正常登录协议重新登录。</p><nav>'+accountLink(id,'/login-page','登录书源账号')+'</nav>'
  }
  body+='<nav>'+accountLink(id,'/login-result','检查本站状态')
  if(status.state==='verified'||status.state==='pending')body+=action(accountPath(id)+'/revoke','退出此书源（本站）',hidden('confirm','yes'))
  body+='</nav><p>此操作只撤销本站书源会话，不保证源站远程注销。</p><p>可返回原来的后台标签页，普通公开阅读不受影响。</p>'
  // Same-site top-level form needs a real Origin; this fixed result path
  // contains neither credentials nor query parameters.
  return cleanPage(c,title,body,true)
 })
 app.post('/:id/verify',async c=>{
  const x=await context(c)
  if(x.state!=='context')return c.json(x,403)
  if(!await json(c,[]))return c.json({state:'rejected'},400)
  const claimed=await x.store.beginCheck(x.identity,x.provider,now())
  if(!claimed)return c.json({state:'busy'},409)
  const current=async()=>await x.trusted()&&await x.store.current(x.identity,x.provider,claimed.attempt,now())
  let verified=false
  try{verified=!!claimed.token&&await recheckPrivateBookAccount(x.provider.protocol,claimed.token,current)}catch{/* no private exception or log */}
  const finished=await x.store.finishCheck(x.identity,x.provider,claimed.attempt,verified&&await x.trusted(),now())
  return c.json(finished?{destination:x.destination,canParse:!!x.spec,parseState:x.parseState,...await x.store.status(x.identity,x.provider,now())}:{state:'invalid',destination:x.destination},finished?200:409)
 })
 app.post('/:id/revoke',async c=>{
  const x=await context(c)
  if(x.state!=='context')return c.json(x,403)
  const pageForm=/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(c.req.header('Content-Type')||'')
  if(pageForm){
   if(!navigation(c,true)||(await form(c,['confirm']))?.get('confirm')!=='yes')return c.json({state:'rejected'},403)
  }else if(!await json(c,[]))return c.json({state:'rejected'},400)
  if(!await x.store.revoke(x.identity,x.provider,now())||!await x.trusted())return c.json({state:'invalid'},409)
  return pageForm?c.redirect(accountPath(x.provider.sourceId)+'/login-result',303):c.json({state:'ready',destination:x.destination})
 })
 app.get('/:id/parse',async c=>{
  if(!navigation(c,true))return c.json({state:'rejected'},403)
  const x=await context(c)
  if(x.state!=='context'||!x.spec||!await x.store.readGrant(x.identity,x.provider,now())||!await x.trusted())return cleanPage(c,'认证书源不可用','<p>请先在后台登录并审核正常文字解析配置。</p>',false,403)
  const options=(x.spec.search.options??[]).map((option,i)=>'<label>'+esc(option.label)+' <select name="o'+i+'">'+option.choices.map((entry,j)=>'<option value="'+j+'">'+esc(entry.label)+'</option>').join('')+'</select></label>').join('')
  return cleanPage(c,'认证书源阅读',accountNav(x.provider.sourceId)+action('/api/read/admin/account/'+x.provider.sourceId+'/read/search','搜索','<label>书名 <input name="query" type="text" required maxlength="100"></label>'+options),true)
 })
 app.post('/:id/read/:operation',async c=>{
  const reject=()=>c.json({state:'unavailable'},403)
  if(!navigation(c,true))return reject()
  const x=await context(c),op=c.req.param('operation')??''
  if(x.state!=='context'||!x.spec||!['search','detail','toc','chapter','search-page','toc-page'].includes(op))return reject()
  const {provider:profile,spec,store}=x,id=profile.sourceId
  const grant=await store.readGrant(x.identity,profile,now());if(!grant)return reject()
  const current=async()=>await x.trusted()&&await store.stillRead(x.identity,profile,grant,now())
  const diagnose=async(reason:PrivateReadFailure)=>await x.trusted()?cleanPage(c,'认证解析未获确认','<p>'+esc(diagnosticLabels[reason])+'</p><p>不会自动重试，请返回后台检查状态。</p>',false,403):reject()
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
   const resource=await openAdminBookResource(x.key,x.identity,profile,grant,p.get('handle'));if(!resource)return diagnose('request-reference')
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
  if(!outcome.ok){await store.invalidateRead(x.identity,profile,grant,now());return diagnose(outcome.reason)}
  if(!await current()){await store.invalidateRead(x.identity,profile,grant,now());return diagnose('authorization')}
  const result=outcome.value
  const href='/api/read/admin/account/'+id+'/read/',mint=async(item:Parameters<typeof mintAdminBookResource>[4])=>mintAdminBookResource(x.key,x.identity,profile,grant,item)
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
  }else return reject()
  if((result.operation==='search'||result.operation==='toc')&&!result.items.length&&!result.unavailable)body+='<p>返回了符合列表结构的空结果。</p>'
  if((result.operation==='search'||result.operation==='toc')&&result.unavailable)body+='<p>有 '+result.unavailable+' 条不符合已审核普通文字条件，未开放阅读；不会读取外部网页或媒体。</p>'
  if((result.operation==='search'||result.operation==='toc')&&result.page!==undefined)body='<p>当前页码：'+result.page+'</p>'+body+(result.limited?'<p>已达本次审核分页上限，剩余内容尚未读取。</p>':'')
  if(!await current())return diagnose('authorization')
  return cleanPage(c,esc(title),accountNav(id,true)+body+accountNav(id,true),true)
 })
 // Do not use the outer logging handler for private-provider or vault errors.
 app.onError((_error,c)=>c.json({state:'unavailable',reason:'local-session'},503))
 return app
}
