/** Dedicated host-only private admin assertion, not a public admin token.
 * Normal password verification still uses existing single-owner DB policy.
 * Private token expires server-side after 30 minutes and follows admin epoch. */
import {safeEqual} from './net'
const encoder=new TextEncoder()
const base64url=(v:Uint8Array)=>btoa(String.fromCharCode(...v)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
async function key(secret:string){
 if(!/^[A-Za-z0-9_-]{43}$/.test(secret))return null
 try{const raw=Uint8Array.from(atob(secret.replace(/-/g,'+').replace(/_/g,'/')+'='),c=>c.charCodeAt(0));if(raw.length!==32||base64url(raw)!==secret)return null;return crypto.subtle.importKey('raw',raw,{name:'HMAC',hash:'SHA-256'},false,['sign'])}catch{return null}
}
async function epoch(db:D1Database){
 const row=await db.prepare("SELECT value FROM site_config WHERE key='session_epoch'").first<{value:string}>()
 const value=row?.value??'0'
 return /^(0|[1-9][0-9]*)$/.test(value)&&Number.isSafeInteger(Number(value))?value:null
}
async function signature(k:CryptoKey,data:string){return base64url(new Uint8Array(await crypto.subtle.sign('HMAC',k,encoder.encode(data))))}
export async function issuePrivateReaderAdmin(db:D1Database,secret:string,now=Math.floor(Date.now()/1000)):Promise<string|null>{
 const k=await key(secret),e=await epoch(db)
 if(!k||e===null)return null
 const data='p1.'+(now+1800)+'.'+e+'.'+base64url(crypto.getRandomValues(new Uint8Array(24)))
 return data+'.'+await signature(k,data)
}
export async function validPrivateReaderAdmin(db:D1Database,secret:string,value:unknown,now=Math.floor(Date.now()/1000)):Promise<boolean>{
 if(typeof value!=='string'||value.length>160)return false
 const m=/^p1\.([0-9]+)\.(0|[1-9][0-9]*)\.([A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{43})$/.exec(value)
 if(!m||!Number.isSafeInteger(Number(m[1]))||Number(m[1])<=now||Number(m[1])>now+1800||!Number.isSafeInteger(Number(m[2])))return false
 try{const k=await key(secret);if(!k||!safeEqual(await signature(k,value.slice(0,value.lastIndexOf('.'))),m[4]))return false;return await epoch(db)===m[2]}catch{return false}
}
