/** A closed, reviewed OAuth 2.0 Authorization Code + PKCE client for private
 * reader providers. Neither source JSON nor browser input may supply an URL,
 * client registration, scopes, header or callback. No production registration
 * exists yet. This module has no route, database or browser side effect. */
import { parsePublicHttpUrl } from './net'

export type ReviewedReaderProvider = Readonly<{
  id: string; sourceId: number; clientId: string; issuer: string;
  authorizeEndpoint: string; tokenEndpoint: string; identityEndpoint: string;
  contentEndpoint: string; revokeEndpoint?: string; redirectUri: string;
  scopes: readonly string[];
}>
// Only explicitly reviewed, provider-authorized registrations may be added here.
// First provider must allow a public client with S256 PKCE and the documented
// identity/content response contract below. Never discover arbitrary endpoints.
export const REVIEWED_READER_PROVIDERS: readonly ReviewedReaderProvider[] = Object.freeze([])
const idPattern=/^[a-z][a-z0-9-]{1,63}$/
const secretPattern=/^[A-Za-z0-9_-]{43}$/
const bearerPattern=/^[A-Za-z0-9._~+\/-]+={0,8}$/
const subjectPattern=/^[A-Za-z0-9._:@-]{1,256}$/
const scopePattern=/^[A-Za-z0-9._:/-]{1,64}$/
const chapterPattern=/^[A-Za-z0-9_-]{1,128}$/
const text=new TextEncoder()
const MAX_RESPONSE=128*1024
const MAX_TOKEN=8192
const MAX_TTL=1800
const reviewed=new WeakSet<ReviewedReaderProvider>()
function assertReviewed(provider:ReviewedReaderProvider){if(!reviewed.has(provider))throw Error('OAuth provider not registered')}
export const OAUTH_PENDING_TTL=300

function endpoint(raw:string):URL {
  const u=typeof raw==='string'&&raw.length<=2048?parsePublicHttpUrl(raw):null
  if(!u||u.protocol!=='https:'||u.port||u.hash||u.search||u.href!==raw||/[\x00-\x20\x7f\\]/.test(raw))throw Error('invalid reviewed OAuth endpoint')
  return u
}
export function reviewedReaderRegistry(registrations:readonly ReviewedReaderProvider[]=REVIEWED_READER_PROVIDERS){
  if(registrations.length>16)throw Error('too many reviewed providers')
  const byId=new Map<string,ReviewedReaderProvider>(),bySource=new Set<number>()
  for(const entry of registrations){
    if(!idPattern.test(entry.id)||!Number.isSafeInteger(entry.sourceId)||entry.sourceId<=0||
       !/^[A-Za-z0-9._~-]{1,128}$/.test(entry.clientId)||byId.has(entry.id)||bySource.has(entry.sourceId)||
       !Array.isArray(entry.scopes)||!entry.scopes.length||entry.scopes.length>8||new Set(entry.scopes).size!==entry.scopes.length||
       entry.scopes.some(s=>!scopePattern.test(s)))throw Error('invalid reviewed OAuth registration')
    const issuer=endpoint(entry.issuer),redirect=endpoint(entry.redirectUri)
    if(redirect.pathname!=='/api/reader-private/oauth/callback/'+entry.id)throw Error('invalid reviewed OAuth callback')
    // The issuer and every endpoint are explicit literals in the reviewed
    // registry; never use supplied discovery documents or redirects.
    for(const raw of [entry.authorizeEndpoint,entry.tokenEndpoint,entry.identityEndpoint,entry.contentEndpoint,entry.revokeEndpoint].filter((x):x is string=>x!==undefined)){
      if(endpoint(raw).origin===redirect.origin)throw Error('invalid reviewed OAuth endpoint')
    }
    if(issuer.origin===redirect.origin)throw Error('OAuth provider must be independent of the client')
    const registration=Object.freeze({...entry,scopes:Object.freeze([...entry.scopes])})
    reviewed.add(registration)
    byId.set(entry.id,registration)
    bySource.add(entry.sourceId)
  }
  return Object.freeze({get:(id:string)=>byId.get(id),list:()=>Object.freeze([...byId.values()].map(r=>Object.freeze({id:r.id,sourceId:r.sourceId})))})
}

function base64url(bytes:Uint8Array):string{
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
}
function randomSecret(){return base64url(crypto.getRandomValues(new Uint8Array(32)))}
export async function s256(verifier:string):Promise<string>{
  if(!secretPattern.test(verifier))throw Error('invalid OAuth verifier')
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256',text.encode(verifier))))
}
export async function makeOAuthAttempt(provider:ReviewedReaderProvider){
  // provider must come from the reviewed registry. URL is constructed only
  // from its registered endpoint and fixed OAuth parameters.
  assertReviewed(provider)
  const state=randomSecret(),browser=randomSecret(),verifier=randomSecret()
  const url=endpoint(provider.authorizeEndpoint)
  url.search=new URLSearchParams({response_type:'code',client_id:provider.clientId,redirect_uri:provider.redirectUri,
    scope:provider.scopes.join(' '),state,code_challenge:await s256(verifier),code_challenge_method:'S256'}).toString()
  return Object.freeze({state,browser,verifier,authorizationUrl:url.href})
}
export function parseOAuthCallback(url:URL,provider:ReviewedReaderProvider):Readonly<{state:string;code:string}>|null{
  assertReviewed(provider)
  const registered=endpoint(provider.redirectUri)
  if(url.origin!==registered.origin||url.pathname!==registered.pathname||url.username||url.password||url.hash)return null
  // Reject ambiguity, error responses, unknown parameters and issuer mix-up.
  const params=url.searchParams
  if([...params.keys()].some(k=>!['state','code','iss'].includes(k))||
     params.getAll('state').length!==1||params.getAll('code').length!==1||params.getAll('iss').length>1)return null
  const state=params.get('state')??'',code=params.get('code')??'',iss=params.get('iss')
  if(!secretPattern.test(state)||!code||code.length>2048||/[^\x21-\x7e]/.test(code)||iss!==null&&iss!==provider.issuer)return null
  return Object.freeze({state,code})
}

type Fetcher=(input:string,init:RequestInit)=>Promise<Response>
/** Server-internal credentials only. Never serialize this result in a route,
 * public config, cache or log; store only in the separate sealed token vault. */
export type OAuthAccessGrant=Readonly<{accessToken:string;subject:string;expiresAt:number}>
function validToken(value:unknown):value is string {
  return typeof value==='string'&&value.length>0&&value.length<=MAX_TOKEN&&bearerPattern.test(value)
}
function object(value:unknown):Record<string,unknown>|null{
  return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null
}
async function jsonResponse(response:Response,max=MAX_RESPONSE):Promise<Record<string,unknown>>{
  const len=response.headers.get('content-length')
  if(!response.ok||response.redirected||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??'')||
     len!==null&&(!/^\d+$/.test(len)||Number(len)>max)||!response.body){await response.body?.cancel().catch(()=>{});throw Error('OAuth provider response unavailable')}
  const reader=response.body.getReader();let count=0,body='';const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false})
  try{
    while(true){const chunk=await reader.read();if(chunk.done)break;count+=chunk.value.byteLength
      if(count>max){await reader.cancel();throw Error('OAuth provider response unavailable')}
      body+=decoder.decode(chunk.value,{stream:true})
    }
    body+=decoder.decode()
    const value=object(JSON.parse(body))
    if(!value)throw Error('OAuth provider response unavailable')
    return value
  }catch{await reader.cancel().catch(()=>{});throw Error('OAuth provider response unavailable')}
  finally{reader.releaseLock()}
}
async function withResponse<T>(fetcher:Fetcher,url:string,init:RequestInit,consume:(response:Response)=>Promise<T>):Promise<T>{
  endpoint(url.split('?')[0])
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000)
  try {
    const headers=new Headers(init.headers);headers.set('Cache-Control','no-store')
    const response=await fetcher(url,{...init,headers,redirect:'manual',signal:controller.signal,cf:{cacheEverything:false,cacheTtl:0}})
    return await consume(response)
  }catch{throw Error('OAuth provider request unavailable')}
  finally{clearTimeout(timer)}
}

/** An adapter implements only this reviewed narrow JSON resource API. Different
 * vendor schemas need reviewed typed mapping, never a caller-supplied URL. */
export class ReaderOAuthClient {
  constructor(private readonly provider:ReviewedReaderProvider,private readonly send:Fetcher=(url,init)=>fetch(url,init)){assertReviewed(provider)}
  async exchange(code:string,verifier:string,now:number):Promise<OAuthAccessGrant>{
    if(!code||code.length>2048||/[^\x21-\x7e]/.test(code)||!secretPattern.test(verifier)||!Number.isSafeInteger(now)||now<0)throw Error('invalid OAuth code exchange')
    const body=new URLSearchParams({grant_type:'authorization_code',client_id:this.provider.clientId,
      redirect_uri:this.provider.redirectUri,code,code_verifier:verifier})
    const token=await withResponse(this.send,this.provider.tokenEndpoint,
      {method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'},body:body.toString()},
      r=>jsonResponse(r,32*1024))
    const received=token.scope===undefined?this.provider.scopes:typeof token.scope==='string'?token.scope.split(' '):[]
    if(!validToken(token.access_token)||String(token.token_type).toLowerCase()!=='bearer'||
       typeof token.expires_in!=='number'||!Number.isSafeInteger(token.expires_in)||token.expires_in<=0||token.expires_in>MAX_TTL||
       received.length!==this.provider.scopes.length||new Set(received).size!==received.length||
       this.provider.scopes.some(scope=>!received.includes(scope)))throw Error('OAuth grant invalid')
    // This initial implementation never stores refresh tokens. Identity comes
    // from the fixed authenticated resource API, not unverified JWT claims.
    try{
      const identity=await withResponse(this.send,this.provider.identityEndpoint,
        {method:'GET',headers:{Authorization:'Bearer '+token.access_token,Accept:'application/json'}},r=>jsonResponse(r,16*1024))
      if(typeof identity.sub!=='string'||!subjectPattern.test(identity.sub))throw Error('OAuth provider identity unavailable')
      return Object.freeze({accessToken:token.access_token,subject:identity.sub,expiresAt:now+token.expires_in})
    }catch{await this.revokeAccessToken(token.access_token);throw Error('OAuth provider identity unavailable')}
  }
  async chapter(grant:OAuthAccessGrant,chapterId:string,now:number):Promise<Readonly<{title:string;content:string}>>{
    if(!validToken(grant.accessToken)||!subjectPattern.test(grant.subject)||!chapterPattern.test(chapterId)||
       !Number.isSafeInteger(grant.expiresAt)||!Number.isSafeInteger(now)||now>=grant.expiresAt)throw Error('OAuth grant unavailable')
    const url=endpoint(this.provider.contentEndpoint)
    url.searchParams.set('chapter_id',chapterId)
    const data=await withResponse(this.send,url.href,{method:'GET',headers:{Authorization:'Bearer '+grant.accessToken,Accept:'application/json'}},r=>jsonResponse(r))
    // Only the response schema explicitly authorized by provider registration;
    // no media URL, HTML execution, arbitrary upstream redirect or raw response.
    if(data.chapter_id!==chapterId||typeof data.title!=='string'||data.title.length>256||
       typeof data.content!=='string'||!data.content.trim()||text.encode(data.content).length>MAX_RESPONSE)throw Error('OAuth chapter unavailable')
    return Object.freeze({title:data.title,content:data.content})
  }
  async revoke(grant:OAuthAccessGrant):Promise<boolean>{return this.revokeAccessToken(grant.accessToken)}
  private async revokeAccessToken(accessToken:string):Promise<boolean>{
    if(!this.provider.revokeEndpoint||!validToken(accessToken))return false
    try{return await withResponse(this.send,this.provider.revokeEndpoint,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({token:accessToken,token_type_hint:'access_token',client_id:this.provider.clientId}).toString()},async r=>{
       await r.body?.cancel().catch(()=>{});return r.ok&&!r.redirected
      })}catch{return false}
  }
}
