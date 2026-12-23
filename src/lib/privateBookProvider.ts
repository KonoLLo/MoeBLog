/** Private, deployment-time configuration for a single reviewed normal login.
 * No source script, runtime URL override, browser credential forwarding,
 * device impersonation, token disclosure or content retrieval. */
export type JsonPrimitive=string|number|boolean
type Check={path:string[];equals:JsonPrimitive}
export type PrivateBookProtocol={
 origin:string;loginPath:string;statusPath:string;usernameField:string;passwordField:string
 emptyFields:string[];tokenCookie:string;emptyCookie?:string;sendEmptyCookiesOnLogin:boolean
 loginSuccess:Check;tokenPath:string[];accountSuccess?:Check;accountIdentityPath:string[]
}
const plain=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype
const own=(x:Record<string,unknown>,key:string)=>Object.prototype.hasOwnProperty.call(x,key)
const name=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x)
const path=(x:unknown):x is string[]=>Array.isArray(x)&&x.length>=1&&x.length<=5&&x.every(name)
const route=(x:unknown):x is string=>typeof x==='string'&&x.length<=200&&/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)*\/?$/.test(x)&&x.split('/').every(s=>s!=='.'&&s!=='..')
const cookieName=(x:unknown):x is string=>name(x)
const safeToken=(x:unknown):x is string=>typeof x==='string'&&x.length>=1&&x.length<=2048&&/^[A-Za-z0-9_.~+\/=-]+$/.test(x)
const primitive=(x:unknown):x is JsonPrimitive=>typeof x==='boolean'||typeof x==='number'&&Number.isFinite(x)||typeof x==='string'&&x.length<=64
function check(x:unknown):x is Check{return plain(x)&&Object.keys(x).length===2&&path(x.path)&&primitive(x.equals)}
export function validPublicOrigin(value:unknown):value is string{
 if(typeof value!=='string'||value.length>253)return false
 try{
  const u=new URL(value),host=u.hostname
  if(u.origin!==value||u.protocol!=='https:'||u.username||u.password||u.port||!host.includes('.')||host.endsWith('.'))return false
  const labels=host.split('.')
  if(!labels.every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))||!/^[a-z]{2,63}$/.test(labels.at(-1)!))return false
  // Literal IPv4, IPv6 and alternative numeric forms have been normalized
  // by URL. Reject local/reserved suffixes too. The operator must separately
  // verify DNS/public origin and official approval before installing config.
  return !['localhost','local','internal','lan','home','test','invalid','example','onion'].includes(labels.at(-1)!)
 }catch{return false}
}
export function parseProvider(raw:unknown):PrivateBookProtocol|null{
 if(typeof raw!=='string'||raw.length>4096)return null
 try{
  const x:unknown=JSON.parse(raw)
  if(!plain(x))return null
  const required=['origin','loginPath','statusPath','usernameField','passwordField','emptyFields','tokenCookie','sendEmptyCookiesOnLogin','loginSuccess','tokenPath','accountIdentityPath']
  const allowed=[...required,'emptyCookie','accountSuccess']
  if(!required.every(k=>own(x,k))||Object.keys(x).some(k=>!allowed.includes(k)))return null
  if(!validPublicOrigin(x.origin)||!route(x.loginPath)||!route(x.statusPath)||x.loginPath===x.statusPath||!name(x.usernameField)||!name(x.passwordField)||x.usernameField===x.passwordField)return null
  if(!Array.isArray(x.emptyFields)||x.emptyFields.length>2||!x.emptyFields.every(name)||new Set([x.usernameField,x.passwordField,...x.emptyFields]).size!==2+x.emptyFields.length)return null
  if(!cookieName(x.tokenCookie)||x.emptyCookie!==undefined&&(!cookieName(x.emptyCookie)||x.emptyCookie===x.tokenCookie)||typeof x.sendEmptyCookiesOnLogin!=='boolean')return null
  if(!check(x.loginSuccess)||!path(x.tokenPath)||!path(x.accountIdentityPath)||x.accountSuccess!==undefined&&!check(x.accountSuccess))return null
  return x as unknown as PrivateBookProtocol
 }catch{return null}
}
const get=(value:unknown,keys:string[]):unknown=>{
 for(const key of keys){if(!plain(value)||!own(value,key))return undefined;value=value[key]}
 return value
}
const matches=(value:unknown,check:Check)=>get(value,check.path)===check.equals
const identityPresent=(value:unknown)=>typeof value==='string'&&value.trim().length>0&&value.length<=256&&!/[\x00-\x1f\x7f]/.test(value)||typeof value==='number'&&Number.isFinite(value)
function bounded(value:unknown,depth=0,budget={nodes:0}):boolean{
 if(++budget.nodes>512||depth>8)return false
 if(value===null||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value))return true
 if(typeof value==='string')return value.length<=8192
 if(Array.isArray(value))return value.length<=128&&value.every(v=>bounded(v,depth+1,budget))
 return plain(value)&&Object.keys(value).length<=64&&Object.entries(value).every(([k,v])=>k.length<=64&&!['__proto__','constructor','prototype'].includes(k)&&bounded(v,depth+1,budget))
}
const LIMIT=32768
async function postJson(provider:PrivateBookProtocol,pathname:string,body:Record<string,string>,cookie?:string):Promise<unknown>{
 const url=provider.origin+pathname
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000)
 try{
  // Manual redirect mode explicitly rejects every 3xx. Workerd has not
  // historically supported redirect:error uniformly. Never forward a token
  // or password on a redirect, even to the configured origin.
  const headers=new Headers({'Content-Type':'application/json','Accept':'application/json','Cache-Control':'no-store, no-cache'})
  if(cookie)headers.set('Cookie',cookie)
  const response=await fetch(url,{method:'POST',headers,body:JSON.stringify(body),redirect:'manual',signal:controller.signal,cf:{cacheTtl:0}})
  if(response.status!==200||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('Content-Type')||'')||
    Number(response.headers.get('Content-Length')||0)>LIMIT){await response.body?.cancel();return null}
  const stream=response.body?.getReader();if(!stream)return null
  const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false});let text='',size=0
  try{while(true){const r=await stream.read();if(r.done)break;size+=r.value.byteLength;if(size>LIMIT){await stream.cancel();return null}text+=decoder.decode(r.value,{stream:true})}text+=decoder.decode()}finally{stream.releaseLock()}
  const parsed:unknown=JSON.parse(text)
  return bounded(parsed)&&plain(parsed)?parsed:null
 }catch{return null}finally{clearTimeout(timer)}
}
export function validCredential(value:unknown):value is string{
 return typeof value==='string'&&value.length>0&&value.length<=256&&!/[\x00-\x1f\x7f]/.test(value)&&new TextEncoder().encode(value).length<=512
}
export type ReviewedPrivateBookProvider={sourceId:number;sourceUrl:string;protocol:PrivateBookProtocol;fingerprint:string}
const b64url=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
const hash=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('')
/** Private deployment-only registry. Neither imported rule metadata nor client
 * request can define any destination, credential field or cookie name. */
export async function reviewedPrivateBookProviders(raw:unknown,keyMaterial:string,scope=''):Promise<ReviewedPrivateBookProvider[]|null>{
 if(typeof raw!=='string'||raw.length>16384)return null
 try{
  const list:unknown=JSON.parse(raw)
  if(!Array.isArray(list)||list.length>4)return null
  const providers:ReviewedPrivateBookProvider[]=[],seen=new Set<number>()
  for(const item of list){
   if(!plain(item)||Object.keys(item).length!==3||!own(item,'sourceId')||!own(item,'sourceUrl')||!own(item,'protocol')||typeof item.sourceId!=='number'||!Number.isSafeInteger(item.sourceId)||item.sourceId<=0||seen.has(item.sourceId)||typeof item.sourceUrl!=='string'||!item.sourceUrl||item.sourceUrl.length>1024||/[\x00-\x1f\x7f]/.test(item.sourceUrl))return null
   const protocol=parseProvider(JSON.stringify(item.protocol));if(!protocol)return null
   // Key rotation or any exact protocol/registration change invalidates
   // previous sealed grants; neither fingerprint nor registry leaves server.
   const fingerprint=await hash(JSON.stringify(['moe-private-book-profile-v1',item.sourceId,item.sourceUrl,protocol,await hash(keyMaterial),...(scope?[await hash(scope)]:[])]))
   providers.push({sourceId:item.sourceId,sourceUrl:item.sourceUrl,protocol,fingerprint})
   seen.add(item.sourceId)
  }
  return providers
 }catch{return null}
}
export async function importPrivateBookKey(value:unknown):Promise<CryptoKey|null>{
 if(typeof value!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(value))return null
 try{
  const bytes=Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')+'='),c=>c.charCodeAt(0))
  if(bytes.length!==32||b64url(bytes)!==value)return null
  return await crypto.subtle.importKey('raw',bytes,{name:'AES-GCM'},false,['encrypt','decrypt'])
 }catch{return null}
}
export const validPrivateBookToken=safeToken
/** A fixed status request only; never invokes any book/source script. */
export async function recheckPrivateBookAccount(provider:PrivateBookProtocol,token:string,stillAuthorized:()=>Promise<boolean>):Promise<boolean>{
 if(!safeToken(token)||!await stillAuthorized())return false
 const emptyCookie=provider.emptyCookie?'; '+provider.emptyCookie+'=':''
 const account=await postJson(provider,provider.statusPath,{},provider.tokenCookie+'='+token+emptyCookie)
 if(!account||provider.accountSuccess&&!matches(account,provider.accountSuccess))return false
 return identityPresent(get(account,provider.accountIdentityPath))&&await stillAuthorized()
}
/** Exactly one normal login then one fixed same-origin status check.
 * Only the validated token leaves this internal server-only function for
 * immediate sealing into a reader-bound store. No identity/password stored. */
export async function loginPrivateBookAccount(provider:PrivateBookProtocol,username:string,password:string,stillAuthorized:()=>Promise<boolean>):Promise<string|null>{
 if(!validCredential(username)||!validCredential(password)||!await stillAuthorized())return null
 const initial:Record<string,string>={[provider.usernameField]:username,[provider.passwordField]:password}
 for(const key of provider.emptyFields)initial[key]=''
 const emptyCookie=provider.emptyCookie?'; '+provider.emptyCookie+'=':''
 const login=await postJson(provider,provider.loginPath,initial,provider.sendEmptyCookiesOnLogin?provider.tokenCookie+'='+emptyCookie:undefined)
 if(!login||!matches(login,provider.loginSuccess))return null
 const token=get(login,provider.tokenPath)
 return safeToken(token)&&await recheckPrivateBookAccount(provider,token,stillAuthorized)?token:null
}
