import type {TrustedReaderIdentity} from './readerAccount'
import type {ReviewedPrivateBookProvider} from './privateBookProvider'
import type {PrivateReadGrant} from './privateBookStore'
import {validReference,type PrivateReference} from './privateBookReference'
import {validPrivateQuery,validPrivateTitle} from './privateBookContent'
import {validChoiceIndexes,validPageNumber} from './privateBookPagination'
type Resource={kind:'book';bookId:PrivateReference}|{kind:'chapter';bookId:PrivateReference;chapterId:PrivateReference;tocPage?:number;tocTitle?:string}|{kind:'search-page';query:string;choices:number[];page:number}|{kind:'toc-page';bookId:PrivateReference;page:number}
const encoder=new TextEncoder(),b64=(v:Uint8Array)=>btoa(String.fromCharCode(...v)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
const unb64=(s:string)=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0))
const aad=(r:TrustedReaderIdentity,p:ReviewedPrivateBookProvider,g:PrivateReadGrant)=>encoder.encode(JSON.stringify(['moe-private-reader-resource-v1',r.readerId,r.sessionId,p.sourceId,p.fingerprint,g.id,g.version,g.expiresAt]))
function resource(x:unknown):x is Resource{
 if(!x||typeof x!=='object'||Array.isArray(x))return false
 const v=x as Record<string,unknown>
 const size=Object.keys(v).length
 if(v.kind==='search-page')return size===4&&validPrivateQuery(v.query)&&validChoiceIndexes(v.choices)&&validPageNumber(v.page)
 if(!validReference(v.bookId))return false
 if(v.kind==='book')return size===2
 if(v.kind==='toc-page')return size===3&&validPageNumber(v.page)
 return v.kind==='chapter'&&validReference(v.chapterId)&&Object.keys(v).every(k=>['kind','bookId','chapterId','tocPage','tocTitle'].includes(k))&&
  (Object.hasOwn(v,'tocPage')?validPageNumber(v.tocPage):true)&&(Object.hasOwn(v,'tocTitle')?validPrivateTitle(v.tocTitle):true)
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
