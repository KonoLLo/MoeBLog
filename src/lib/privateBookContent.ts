/** Narrow reviewed normal JSON text-reading adapter. No URL from source
 * rules or clients, no arbitrary HTTP method, no HTML execution or media. */
import {validPrivateBookToken,type ReviewedPrivateBookProvider} from './privateBookProvider'
import {validReferenceSpec,validReferenceFields,validReferenceProjection,validReferenceMatch,referencesMatch,projectRowReference,projectReference,putReference,safeReferenceField,type PrivateReference,type ReferenceSpec,type ReferenceFields,type ReferenceProjection,type ScalarReferenceKind} from './privateBookReference'
import {validSearchOptions,validPagination,pageNumber,searchChoiceValues,pageOutcome,type SearchOption,type PrivatePagination} from './privateBookPagination'
import {normalizePrivateJsonPath,privateJsonPath} from './legadoJsonPath'
import {validTransport,prepareTransport,validRequirements,ordinaryBranch,ordinaryBranchFailure,hasSchemaErrorRequirement,type TransportSpec,type BranchRequirement} from './privateBookTransport'
type Check={path:string[];equals:string|number|boolean}|{kind:'schema-only'}
type Common={path:string;success:Check;request?:TransportSpec;requirements?:BranchRequirement[]}
type Search=Common&{queryField:string;listPath:string[];idPath?:string[];titlePath:string[];reference?:ReferenceSpec;referenceProjection?:ReferenceProjection;idKind?:ScalarReferenceKind;listSelector?:string;rowRequirements?:BranchRequirement[];options?:SearchOption[];pagination?:PrivatePagination}
type Detail=Common&{bookField:string;titlePath:string[];summaryPath:string[];bookFields?:ReferenceFields}
type Toc=Common&{bookField:string;listPath:string[];idPath?:string[];titlePath:string[];reference?:ReferenceSpec;referenceProjection?:ReferenceProjection;referenceMatchesBook?:ReferenceFields;idKind?:ScalarReferenceKind;listSelector?:string;rowRequirements?:BranchRequirement[];bookFields?:ReferenceFields;pagination?:PrivatePagination}
type Chapter=Common&{bookField:string;chapterField:string;titlePath?:string[];titleFromToc?:true;textPath:string[];textSelector?:string;bookFields?:ReferenceFields;chapterFields?:ReferenceFields}
export type PrivateContentSpec={sourceId:number;search:Search;detail:Detail;toc:Toc;chapter:Chapter}
export type PrivateReadInput={operation:'search';query:string;choices?:number[];page?:number}|{operation:'detail';bookId:PrivateReference}|{operation:'toc';bookId:PrivateReference;page?:number}|{operation:'chapter';bookId:PrivateReference;chapterId:PrivateReference;tocTitle?:string}
export type PrivateReadResult={operation:'search'|'toc';items:{id:PrivateReference;title:string}[];page?:number;nextPage?:number;limited?:true;unavailable?:number}|{operation:'detail';title:string;summary:string}|{operation:'chapter';title:string;text:string}
const plain=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype
const own=(o:Record<string,unknown>,key:string)=>Object.prototype.hasOwnProperty.call(o,key)
const exact=(o:unknown,keys:string[]):o is Record<string,unknown>=>plain(o)&&Object.keys(o).length===keys.length&&keys.every(k=>own(o,k))
const name=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x)
const path=(x:unknown):x is string[]=>Array.isArray(x)&&x.length>=1&&x.length<=5&&x.every(name)
const route=(x:unknown):x is string=>typeof x==='string'&&x.length<=200&&/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)*\/?$/.test(x)&&x.split('/').every(v=>v!=='.'&&v!=='..')
const check=(x:unknown)=>exact(x,['kind'])&&x.kind==='schema-only'||exact(x,['path','equals'])&&path(x.path)&&(typeof x.equals==='boolean'||typeof x.equals==='number'&&Number.isFinite(x.equals)||typeof x.equals==='string'&&x.equals.length<=64)
export const validPrivateQuery=(x:unknown):x is string=>typeof x==='string'&&x.trim().length>0&&x.length<=100&&!/[\x00-\x1f\x7f]/.test(x)&&new TextEncoder().encode(x).length<=300
const responseText=(v:unknown,max:number):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)
export const validPrivateTitle=(v:unknown):v is string=>responseText(v,256)
function op(o:unknown,fields:string[],paths:string[],optional:string[]=[]){
 const keys=['path','success',...fields,...paths];optional=[...optional,'request','requirements']
 return plain(o)&&keys.every(k=>own(o,k))&&Object.keys(o).every(k=>keys.includes(k)||optional.includes(k))&&route(o.path)&&check(o.success)&&fields.every(k=>name(o[k]))&&paths.every(k=>path(o[k]))&&new Set(fields.map(k=>o[k])).size===fields.length
}
export function privateContentRegistry(raw:unknown,profiles:ReviewedPrivateBookProvider[]):PrivateContentSpec[]|null{
 if(typeof raw!=='string'||raw.length>16384)return null
 try{
  const list:unknown=JSON.parse(raw);if(!Array.isArray(list)||list.length>4)return null
  const seen=new Set<number>(),result:PrivateContentSpec[]=[]
  for(const item of list){
   if(!exact(item,['sourceId','search','detail','toc','chapter'])||typeof item.sourceId!=='number'||!Number.isSafeInteger(item.sourceId)||item.sourceId<1||seen.has(item.sourceId))return null
   const profile=profiles.find(p=>p.sourceId===item.sourceId);if(!profile)return null
   if(!op(item.search,['queryField'],['listPath','titlePath'],['idPath','reference','referenceProjection','idKind','options','pagination','listSelector','rowRequirements'])||!op(item.detail,['bookField'],['titlePath','summaryPath'],['bookFields'])||
      !op(item.toc,['bookField'],['listPath','titlePath'],['idPath','reference','referenceProjection','referenceMatchesBook','idKind','bookFields','pagination','listSelector','rowRequirements'])||!op(item.chapter,['bookField','chapterField'],['textPath'],['titlePath','titleFromToc','bookFields','chapterFields','textSelector']))return null
   const spec=item as unknown as PrivateContentSpec
   const book=spec.search.reference,chapter=spec.toc.reference
   if(book!==undefined&&!validReferenceSpec(book)||chapter!==undefined&&!validReferenceSpec(chapter))return null
   for(const rows of [spec.search,spec.toc]){
    if(rows.idKind!==undefined&&(rows.idKind!=='string-or-integer'||rows.reference!==undefined))return null
    if(rows.referenceProjection!==undefined){
     if(rows.idPath!==undefined||!validReferenceProjection(rows.referenceProjection,rows.reference))return null
    }else if(!path(rows.idPath))return null
   }
   if(spec.chapter.titleFromToc!==undefined){
    if(spec.chapter.titleFromToc!==true||spec.chapter.titlePath!==undefined)return null
   }else if(!path(spec.chapter.titlePath))return null
   for(const target of [spec.detail,spec.toc,spec.chapter]){
    if(target.bookFields!==undefined&&!validReferenceFields(target.bookFields,book,target===spec.chapter))return null
    if(book&&!target.bookFields&&!safeReferenceField(target.bookField))return null
   }
   if(spec.toc.referenceMatchesBook!==undefined&&!validReferenceMatch(spec.toc.referenceMatchesBook,chapter,book))return null
   if(spec.chapter.chapterFields!==undefined&&!validReferenceFields(spec.chapter.chapterFields,chapter))return null
   if(chapter&&!spec.chapter.chapterFields&&!safeReferenceField(spec.chapter.chapterField))return null
   const bookTargets=spec.chapter.bookFields?Object.values(spec.chapter.bookFields):[spec.chapter.bookField]
   const chapterTargets=spec.chapter.chapterFields?Object.values(spec.chapter.chapterFields):[spec.chapter.chapterField]
   if(new Set([...bookTargets,...chapterTargets]).size!==bookTargets.length+chapterTargets.length)return null
   if(spec.search.options!==undefined&&!validSearchOptions(spec.search.options)||spec.search.pagination!==undefined&&!validPagination(spec.search.pagination)||spec.toc.pagination!==undefined&&!validPagination(spec.toc.pagination))return null
   const searchFields=[spec.search.queryField,...(spec.search.options??[]).map(o=>o.field),...(spec.search.pagination?[spec.search.pagination.field]:[])]
   const tocFields=spec.toc.bookFields?Object.values(spec.toc.bookFields):[spec.toc.bookField]
   if(spec.toc.pagination)tocFields.push(spec.toc.pagination.field)
   if(new Set(searchFields).size!==searchFields.length||new Set(tocFields).size!==tocFields.length)return null
   for(const selector of [spec.search.listSelector,spec.toc.listSelector,spec.chapter.textSelector])if(selector!==undefined&&!normalizePrivateJsonPath(selector))return null
   const referenceFields=(name:string,mapping:ReferenceFields|undefined,ref:ReferenceSpec|undefined)=>mapping?Object.values(mapping).map(name=>({name,primitive:true})):[{name,primitive:!ref}]
   const derived={
    search:searchFields.map(name=>({name,primitive:true})),
    detail:referenceFields(spec.detail.bookField,spec.detail.bookFields,book),
    toc:[...referenceFields(spec.toc.bookField,spec.toc.bookFields,book),...(spec.toc.pagination?[{name:spec.toc.pagination.field,primitive:true}]:[])],
    chapter:[...referenceFields(spec.chapter.bookField,spec.chapter.bookFields,book),...referenceFields(spec.chapter.chapterField,spec.chapter.chapterFields,chapter)],
   }
   for(const operation of ['search','detail','toc','chapter'] as const){
    const op=spec[operation]
    if(op.request!==undefined&&!validTransport(op.request,derived[operation])||op.requirements!==undefined&&!validRequirements(op.requirements))return null
    if('kind' in op.success&&!hasSchemaErrorRequirement(op.requirements))return null
   }
   for(const rows of [spec.search.rowRequirements,spec.toc.rowRequirements])if(rows!==undefined&&!validRequirements(rows))return null
   const routes=[profile.protocol.loginPath,profile.protocol.statusPath,spec.search.path,spec.detail.path,spec.toc.path,spec.chapter.path]
   if(new Set(routes).size!==6)return null
   seen.add(spec.sourceId);result.push(spec)
  }
  return result
 }catch{return null}
}
function get(value:unknown,keys:string[]):unknown{
 for(const k of keys){if(!plain(value)||!own(value,k))return undefined;value=value[k]}
 return value
}
/** Request-local finite diagnostics only. No source data or exceptions are
 * returned or persisted. Failure and invalidation semantics stay unchanged. */
export type PrivateReadFailure=
 |'request'|'authorization'|'forbidden'|'rate-limit'|'upstream-status'|'network'|'timeout'
 |'response-mime'|'response-json'|'response-byte-limit'|'response-structure-limit'|'response-result-limit'|'response-selector-limit'|'response-shape'|'success-marker'|'error-marker'|'ordinary-marker'
 |'empty-list'|'filtered-list'|'response-fields'|'request-reference'|'response-reference'|'reference-scope'|'pagination'
type Failure={ok:false;reason:PrivateReadFailure}
type Success<T>={ok:true;value:T}
type Outcome<T>=Success<T>|Failure
const failed=(reason:PrivateReadFailure):Failure=>({ok:false,reason})
const passed=<T>(value:T):Success<T>=>({ok:true,value})

// List responses frequently carry large unused descriptions, covers and tags.
// The byte cap bounds aggregate text; only approved fields are projected.
const LIST_RESPONSE_BYTES=256*1024,LIST_MAX_NODES=8192,LIST_MAX_ROWS=256
function boundedFailure(v:unknown,listResponse:boolean,depth=0,budget={nodes:0}):'response-structure-limit'|'response-shape'|null{
 if(++budget.nodes>(listResponse?LIST_MAX_NODES:1024)||depth>8)return 'response-structure-limit'
 if(v===null||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v))return null
 if(typeof v==='string')return (listResponse||v.length<=32768)?null:'response-structure-limit'
 if(Array.isArray(v)){
  if(v.length>(listResponse?LIST_MAX_ROWS:100))return 'response-structure-limit'
  for(const x of v){const failure=boundedFailure(x,listResponse,depth+1,budget);if(failure)return failure}
  return null
 }
 if(!plain(v))return 'response-shape'
 const keys=Object.keys(v)
 if(keys.length>64)return 'response-structure-limit'
 for(const k of keys){
  if(k.length>64)return 'response-structure-limit'
  if(['__proto__','constructor','prototype'].includes(k))return 'response-shape'
  const failure=boundedFailure(v[k],listResponse,depth+1,budget);if(failure)return failure
 }
 return null
}
async function readResponse(response:Response,listResponse:boolean):Promise<Outcome<Record<string,unknown>>>{
 const LIMIT=listResponse?LIST_RESPONSE_BYTES:65536
 const reason=response.status!==200
  ?response.status===403?'forbidden':response.status===429?'rate-limit':'upstream-status'
  :!/^application\/json(?:\s*;|$)/i.test(response.headers.get('Content-Type')||'')?'response-mime'
  :Number(response.headers.get('Content-Length')||0)>LIMIT?'response-byte-limit':null
 if(reason){try{await response.body?.cancel()}catch{/* No response detail or retry. */}return failed(reason)}
 const reader=response.body?.getReader();if(!reader)return failed('response-json')
 let size=0,text='';const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false})
 try{
  while(true){
   const r=await reader.read();if(r.done)break
   size+=r.value.byteLength;if(size>LIMIT){try{await reader.cancel()}catch{/* Already rejected. */}return failed('response-byte-limit')}
   try{text+=decoder.decode(r.value,{stream:true})}catch{return failed('response-json')}
  }
  try{text+=decoder.decode()}catch{return failed('response-json')}
 }finally{reader.releaseLock()}
 let result:unknown
 try{result=JSON.parse(text)}catch{return failed('response-json')}
 if(!plain(result))return failed('response-shape')
 const invalid=boundedFailure(result,listResponse)
 return invalid?failed(invalid):passed(result)
}
type PrivateList={items:{id:PrivateReference;title:string}[];total:number;unavailable:number}
function list(value:unknown,spec:Search|Toc,max:number,budget:{remaining:number}):Outcome<PrivateList>{
 const values=spec.listSelector===undefined?get(value,spec.listPath):privateJsonPath(value,spec.listSelector,budget)
 if(!Array.isArray(values))return failed('response-shape')
 if(values.length>LIST_MAX_ROWS)return failed('response-result-limit')
 const items:{id:PrivateReference;title:string}[]=[],seen=new Set<string>();let unavailable=0
 for(const v of values){
  if(!ordinaryBranch(v,spec.rowRequirements)){unavailable++;continue}
  const id=spec.referenceProjection&&spec.reference?projectRowReference(v,spec.reference,spec.referenceProjection):projectReference(get(v,spec.idPath!),spec.reference,spec.idKind),title=get(v,spec.titlePath)
  if(id===null||seen.has(JSON.stringify(id)))return failed('response-reference')
  if(!responseText(title,256))return failed('response-fields')
  if(items.length>=max)return failed('response-result-limit')
  seen.add(JSON.stringify(id));items.push({id,title})
 }
 return passed({items,total:values.length,unavailable})
}
/** Explicit approved operation only. Caller must mint/recognize ID handles
 * from the previously validated provider responses and verify current grant. */
export async function readPrivateBookOperation(profile:ReviewedPrivateBookProvider,spec:PrivateContentSpec,input:PrivateReadInput,token:string,stillCurrent:()=>Promise<boolean>):Promise<Outcome<PrivateReadResult>>{
 if(spec.sourceId!==profile.sourceId)return failed('request')
 if(!validPrivateBookToken(token))return failed('authorization')
 const op=spec[input.operation],body:Record<string,PrivateReference|number|boolean>={}
 let page:number|undefined
 if(input.operation==='search'){
  if(!validPrivateQuery(input.query))return failed('request')
  const choices=searchChoiceValues(spec.search.options,input.choices),n=pageNumber(spec.search.pagination,input.page)
  if(!choices||n===null)return failed('request')
  page=n;body[spec.search.queryField]=input.query;Object.assign(body,choices)
  if(spec.search.pagination&&n!==undefined)body[spec.search.pagination.field]=n
 }else{
  const op=spec[input.operation]
  if(!putReference(body,input.bookId,spec.search.reference,op.bookField,op.bookFields,spec.search.idKind,input.operation==='chapter'))return failed('request-reference')
  if(input.operation==='toc'){
   const n=pageNumber(spec.toc.pagination,input.page);if(n===null)return failed('request')
   page=n;if(spec.toc.pagination&&n!==undefined)body[spec.toc.pagination.field]=n
  }
  if(input.operation==='chapter'){
   if(spec.chapter.titleFromToc?!validPrivateTitle(input.tocTitle):input.tocTitle!==undefined)return failed('request-reference')
   if(!referencesMatch(input.chapterId,input.bookId,spec.toc.referenceMatchesBook))return failed('reference-scope')
   if(!putReference(body,input.chapterId,spec.toc.reference,spec.chapter.chapterField,spec.chapter.chapterFields,spec.toc.idKind))return failed('request-reference')
  }
 }
 const transport=prepareTransport(op.request,body);if(!transport)return failed('request')
 if(!await stillCurrent())return failed('authorization')
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000)
 const projectionBudget={remaining:4096}
 let stage:'request'|'network'|'authorization'|'projection'='request'
 try{
  const p=profile.protocol,cookie=p.tokenCookie+'='+token+(p.emptyCookie?'; '+p.emptyCookie+'=':'')
  const endpoint=new URL(p.origin+op.path);endpoint.search=transport.query.toString()
  if(endpoint.origin!==p.origin||endpoint.pathname!==op.path)return failed('request')
  stage='network'
  const response=await fetch(endpoint.href,{method:transport.method,headers:{...(transport.json!==undefined?{'Content-Type':'application/json'}:{}),Accept:'application/json',Cookie:cookie,'Cache-Control':'no-store, no-cache'},...(transport.json!==undefined?{body:transport.json}:{}),redirect:'manual',signal:controller.signal,cf:{cacheTtl:0}})
  const checked=await readResponse(response,input.operation==='search'||input.operation==='toc');if(!checked.ok)return checked
  const value=checked.value
  if(!('kind' in op.success)&&get(value,op.success.path)!==op.success.equals)return failed('success-marker')
  const branch=ordinaryBranchFailure(value,op.requirements);if(branch)return failed(branch)
  stage='authorization';if(!await stillCurrent())return failed('authorization')
  stage='projection'
  if(input.operation==='search'||input.operation==='toc'){
   const selected=list(value,input.operation==='search'?spec.search:spec.toc,input.operation==='search'?30:100,projectionBudget)
   if(!selected.ok)return selected
   const items=selected.value,pagination=input.operation==='search'?spec.search.pagination:spec.toc.pagination
   if('kind' in op.success&&!items.items.length)return failed(items.total?'filtered-list':'empty-list')
   if(input.operation==='toc'&&items.items.some(item=>!referencesMatch(item.id,input.bookId,spec.toc.referenceMatchesBook)))return failed('reference-scope')
   const outcome=pageOutcome(pagination,page,pagination?get(value,pagination.hasMorePath):undefined,items.total)
   return outcome?passed({operation:input.operation,items:items.items,...(items.unavailable?{unavailable:items.unavailable}:{}),...outcome}):failed('pagination')
  }
  if(input.operation==='detail'){
   const title=get(value,spec.detail.titlePath),summary=get(value,spec.detail.summaryPath)
   if(!responseText(title,256)||typeof summary!=='string'||summary.length>4096||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(summary))return failed('response-fields')
   return passed({operation:'detail',title,summary})
  }
  const title=spec.chapter.titleFromToc?input.operation==='chapter'?input.tocTitle:undefined:get(value,spec.chapter.titlePath!)
  const selected=spec.chapter.textSelector===undefined?get(value,spec.chapter.textPath):privateJsonPath(value,spec.chapter.textSelector,projectionBudget)
  let text:unknown=selected
  if(spec.chapter.textSelector!==undefined&&Array.isArray(selected)){
   if(selected.length>100)return failed('response-result-limit')
   if(!selected.length||selected.some(v=>typeof v!=='string'||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)))return failed('response-fields')
   const count=selected.reduce((n,v)=>n+v.length,selected.length-1)
   if(count>32768)return failed('response-structure-limit')
   text=selected.join('\n')
  }
  return responseText(title,256)&&responseText(text,32768)?passed({operation:'chapter',title,text}):failed('response-fields')
 }catch{
  if(controller.signal.aborted)return failed('timeout')
  return failed(stage==='projection'?(projectionBudget.remaining<0?'response-selector-limit':'response-shape'):stage)
 }finally{clearTimeout(timer)}
}
