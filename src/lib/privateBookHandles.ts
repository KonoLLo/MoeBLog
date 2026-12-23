import type {TrustedReaderIdentity} from './readerAccount'
import type {ReviewedPrivateBookProvider} from './privateBookProvider'
import type {PrivateReadGrant} from './privateBookStore'
import {validReference,type PrivateReference} from './privateBookReference'
type Resource={kind:'book';bookId:PrivateReference}|{kind:'chapter';bookId:PrivateReference;chapterId:PrivateReference}
const encoder=new TextEncoder(),b64=(v:Uint8Array)=>btoa(String.fromCharCode(...v)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
const unb64=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0))
const aad=(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,g:PrivateReadGrant)=>encoder.encode(JSON.stringify(['moe-private-reader-resource-v1',r.readerId,r.sessionId,p.sourceId,p.fingerprint,g.id,g.version,g.expiresAt]))
function resource(x:unknown):x is Resource{
 if(!x||typeof x!=='object'||Array.isArray(x))return false
 const v=x as Record<string,unknown>
 return validReference(v.bookId)&&(v.kind==='book'&&Object.keys(v).length===2||v.kind==='chapter'&&Object.keys(v).length===3&&validReference(v.chapterId))
}
/** A resource handle is minted only from a reviewed response, bound to
 * this grant/current version. It contains no upstream cookie or URL. */
export async function mintPrivateResource(key:CryptoKey,r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,g:PrivateReadGrant,item:Resource){
 if(!resource(item))throw Error('private resource unavailable')
 const iv=crypto.getRandomValues(new Uint8Array(12)),cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(r,p,g)},key,encoder.encode(JSON.stringify(item)))
 return 'v1.'+b64(iv)+'.'+b64(new Uint8Array(cipher))
}
export async function openPrivateResource(key:CryptoKey,r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,g:PrivateReadGrant,handle:unknown):Promise<Resource|null>{
 if(typeof handle!=='string'||handle.length>2048)return null
 const m=/^v1\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,2027})$/.exec(handle);if(!m)return null
 try{const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:false}).decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(m[1]),additionalData:aad(r,p,g)},key,unb64(m[2]))));return resource(value)?value:null}catch{return null}
}
