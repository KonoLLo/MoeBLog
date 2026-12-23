/** Pure reviewed reference projection. No URL, header, credential or JS
 * expression may be carried. The existing ASCII ID path remains unchanged. */
import {decodeLegadoDataCarrier} from './legadoDataCarrier'
type Atom=string|number|boolean
export type PrivateReference=string|number|Record<string,Atom>
export type ScalarReferenceKind='string-or-integer'
type FieldKind='id'|'integer'|'boolean'|'id-or-integer'|'tag-id'
export type ReferenceSpec={type:string;fields:Record<string,FieldKind>}
const plain=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype
const own=(x:Record<string,unknown>,k:string)=>Object.hasOwn(x,k)
const sensitive=/url|uri|href|path|header|cookie|token|auth|session|password|secret|credential|account|device|signature|sign|ticket|proxy|referer|host|origin|script|method|query|body|key/i
export const safeReferenceField=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x)&&!sensitive.test(x)
export const validOpaqueBookId=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(x)
const integer=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<=65535
const numericId=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0
const tagId=(x:unknown):x is string=>typeof x==='string'&&/^[\p{L}\p{N}_-]{1,32}$/u.test(x)
const atom=(x:unknown):x is Atom=>id(x)||tagId(x)||numericId(x)||typeof x==='boolean'
export function validReference(x:unknown):x is PrivateReference{
 if(validOpaqueBookId(x)||numericId(x))return true
 return plain(x)&&Object.keys(x).length>=1&&Object.keys(x).length<=4&&Object.entries(x).every(([k,v])=>safeReferenceField(k)&&atom(v))
}
export function validReferenceSpec(x:unknown):x is ReferenceSpec{
 return plain(x)&&Object.keys(x).length===2&&own(x,'type')&&own(x,'fields')&&safeReferenceField(x.type)&&plain(x.fields)&&Object.keys(x.fields).length>=1&&Object.keys(x.fields).length<=4&&Object.entries(x.fields).every(([k,v])=>safeReferenceField(k)&&typeof v==='string'&&['id','integer','boolean','id-or-integer','tag-id'].includes(v))
}
export function matchesReference(x:unknown,spec?:ReferenceSpec,scalarKind?:ScalarReferenceKind):x is PrivateReference{
 if(!spec)return validOpaqueBookId(x)||scalarKind==='string-or-integer'&&numericId(x)
 if(!plain(x)||!validReference(x)||Object.keys(x).length!==Object.keys(spec.fields).length)return false
 return Object.entries(spec.fields).every(([k,v])=>own(x,k)&&(v==='id'?id(x[k]):v==='integer'?integer(x[k]):v==='id-or-integer'?id(x[k])||numericId(x[k]):v==='tag-id'?tagId(x[k]):typeof x[k]==='boolean'))
}
/** Accept structured JSON fields or the existing inert typed data format only
 * from an authorized upstream result, with exact declared keys and types. */
export function projectReference(value:unknown,spec?:ReferenceSpec,scalarKind?:ScalarReferenceKind):PrivateReference|null{
 if(!spec)return matchesReference(value,undefined,scalarKind)?value:null
 if(typeof value==='string'){
  const carrier=decodeLegadoDataCarrier(value,512)
  if(!carrier||carrier.type!==spec.type||carrier.options.replace(/\s/g,'')!==JSON.stringify({type:spec.type}))return null
  try{
   const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(Uint8Array.from(carrier.bytes,c=>c.charCodeAt(0)))
   value=JSON.parse(raw)
   // Exact primitive JSON, not escaped keys/values, duplicate fields or
   // alternate lexical spellings. Allowed atoms contain no whitespace.
   if(raw.replace(/\s/g,'')!==JSON.stringify(value))return null
  }catch{return null}
 }
 if(!matchesReference(value,spec)||typeof value!=='object')return null
 // Normalize to declaration order; deterministic identity for deduplication.
 return Object.fromEntries(Object.keys(spec.fields).map(k=>[k,value[k]])) as Record<string,Atom>
}
export type ReferenceFields=Record<string,string>
export function validReferenceFields(x:unknown,spec?:ReferenceSpec,partial=false):x is ReferenceFields{
 return !!spec&&plain(x)&&(partial||Object.keys(x).length===Object.keys(spec.fields).length)&&Object.keys(x).every(k=>own(spec.fields,k)&&safeReferenceField(x[k]))&&new Set(Object.values(x)).size===Object.keys(x).length
}
export function putReference(body:Record<string,PrivateReference|Atom>,value:PrivateReference,spec:ReferenceSpec|undefined,container:string,fields?:ReferenceFields,scalarKind?:ScalarReferenceKind,partial=false):boolean{
 if(!matchesReference(value,spec,scalarKind))return false
 if(fields){
  if(typeof value!=='object'||!validReferenceFields(fields,spec,partial))return false
  for(const [key,target] of Object.entries(fields)){
   if(Object.hasOwn(body,target))return false
   body[target]=value[key]
  }
 }else{
  if(Object.hasOwn(body,container))return false
  body[container]=value
 }
 return true
}

/** Optional static projection from the already authorized result row. The
 * declared reference fields, and only those fields, are copied. */
export type ReferenceProjection=Record<string,string[]>
export function validReferenceProjection(x:unknown,spec:ReferenceSpec|undefined):x is ReferenceProjection{
 return !!spec&&plain(x)&&Object.keys(x).length===Object.keys(spec.fields).length&&Object.keys(spec.fields).every(k=>own(x,k)&&Array.isArray(x[k])&&(x[k] as unknown[]).length>=1&&(x[k] as unknown[]).length<=5&&(x[k] as unknown[]).every(safeReferenceField))
}
export function projectRowReference(row:unknown,spec:ReferenceSpec,projection:ReferenceProjection):PrivateReference|null{
 if(!validReferenceProjection(projection,spec))return null
 const value:Record<string,unknown>={}
 for(const [field,path] of Object.entries(projection)){
  let current=row
  for(const key of path){
   if(!plain(current)||!own(current,key))return null
   current=current[key]
  }
  value[field]=current
 }
 return projectReference(value,spec)
}

/** A chapter result may share ordinary scope identifiers with its authorized
 * book reference. Check those exact declared fields both before handle
 * minting and before use; it does not change provider authorization. */
export function validReferenceMatch(x:unknown,chapter:ReferenceSpec|undefined,book:ReferenceSpec|undefined):x is ReferenceFields{
 return !!chapter&&!!book&&plain(x)&&Object.keys(x).length>=1&&Object.keys(x).length<=4&&Object.entries(x).every(([k,v])=>own(chapter.fields,k)&&typeof v==='string'&&own(book.fields,v)&&chapter.fields[k]===book.fields[v])&&new Set(Object.values(x)).size===Object.keys(x).length
}
export function referencesMatch(chapter:PrivateReference,book:PrivateReference,fields:ReferenceFields|undefined):boolean{
 return !fields||typeof chapter==='object'&&typeof book==='object'&&Object.entries(fields).every(([k,v])=>Object.hasOwn(chapter,k)&&Object.hasOwn(book,v)&&chapter[k]===book[v])
}
