import type {Bindings} from './types'
import {importPrivateBookKey} from './privateBookProvider'
const b64=(bytes:Uint8Array)=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
const encoder=new TextEncoder()
function explicitBytes(material:string){
 try{
  const bytes=/^[a-fA-F0-9]{64}$/.test(material)?Uint8Array.from(material.match(/../g)!,v=>parseInt(v,16)):
   /^[A-Za-z0-9_-]{43}$/.test(material)?Uint8Array.from(atob(material.replace(/-/g,'+').replace(/_/g,'/')+'='),v=>v.charCodeAt(0)):null
  if(!bytes||bytes.length!==32||material.length===43&&b64(bytes)!==material)return null
  // Length/format and an obvious-pattern check cannot establish entropy.
  // The operator must have provisioned a random 32-byte server secret.
  return new Set(bytes).size>=16?bytes:null
 }catch{return null}
}
/** Prefer a distinct dedicated secret. Only a directly configured 32-byte
 * session secret can be a derivation root; never call getSecret()/D1 fallback.
 * No public signer key, placeholder, or invalid explicit key is substituted. */
export async function adminBookKey(env:Bindings){
 const other=[env.STREAM_SECRET,env.BOOK_PRIVATE_SESSION_KEY,env.BOOK_PRIVATE_READER_ADMIN_SESSION_KEY]
 const explicit=env.BOOK_ADMIN_SESSION_KEY
 try{
  if(explicit!==undefined){
   if(!explicitBytes(explicit)||[env.SESSION_SECRET,...other].includes(explicit))return null
   const key=await importPrivateBookKey(explicit)
   return key?{key,material:explicit}:null
  }
  const session=env.SESSION_SECRET
  if(!session||other.includes(session))return null
  const bytes=explicitBytes(session);if(!bytes)return null
  const root=await crypto.subtle.importKey('raw',bytes,'HKDF',false,['deriveBits'])
  const derived=new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt:encoder.encode('MoeBLog admin book account v1'),info:encoder.encode('admin-book-session-and-resource-aead')},root,256))
  const material=b64(derived),key=await importPrivateBookKey(material)
  return key?{key,material}:null
 }catch{return null}
}
