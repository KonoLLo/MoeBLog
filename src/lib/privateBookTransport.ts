/** Reviewed static HTTP request forms and ordinary-branch requirements.
 * This module receives only approved fixed route metadata and derived ordinary
 * values. It never handles credentials, provider URLs, headers or scripts. */
import type {PrivateReference} from './privateBookReference'
type Atom=string|number|boolean
type InputValue=PrivateReference|number|boolean
export type TransportSpec={method:'GET'|'POST';queryFields:string[];queryLiterals?:Record<string,Atom>;bodyLiterals?:Record<string,Atom|null>}
export type BranchRequirement={path:string[];kind:'empty'}|{path:string[];kind:'equals';value:Atom|null}|{path:string[];kind:'optional-equals';value:string|number}
const plain=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype
const own=(o:Record<string,unknown>,k:string)=>Object.hasOwn(o,k)
const poison=(x:string)=>['__proto__','prototype','constructor'].includes(x.toLowerCase())
const sensitive=/cookie|token|auth|session|password|credential|secret|device|fingerprint|signature|sign(?:ature)?|header|referer|useragent|user_agent|platform|environment|proxy|origin|host|endpoint|redirect|script|url|uri|webview|sync|progress/i
const name=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(x)&&!poison(x)&&!sensitive.test(x)&&!/^(?:method|action|command|operation|callback|upload|delete|write)$/i.test(x)
const literalName=(x:unknown):x is string=>name(x)&&!/key|account|client/i.test(x)
const literal=(x:unknown):x is Atom=>typeof x==='string'&&(/^[A-Za-z0-9_.-]{0,64}$/.test(x)||/^[\p{L}\p{N}_-]{1,32}$/u.test(x))||typeof x==='boolean'||typeof x==='number'&&Number.isSafeInteger(x)&&x>=-65535&&x<=65535
const atom=(x:unknown):x is Atom=>typeof x==='string'&&x.length<=128&&!/[\x00-\x1f\x7f]/.test(x)||typeof x==='number'&&Number.isSafeInteger(x)||typeof x==='boolean'
function canonicalJsonString(x:unknown):x is string{
 if(typeof x!=='string'||x.length>512||!['{','['].includes(x[0]))return false
 try{
  const parsed:unknown=JSON.parse(x)
  const value=(v:unknown)=>v===null||literal(v)
  return JSON.stringify(parsed)===x&&(Array.isArray(parsed)?parsed.length<=8&&parsed.every(value):plain(parsed)&&Object.keys(parsed).length<=8&&Object.entries(parsed).every(([k,v])=>literalName(k)&&value(v)))
 }catch{return false}
}
const literalMap=(x:unknown,bodyOnly=false):x is Record<string,Atom|null>=>plain(x)&&Object.keys(x).length<=8&&Object.entries(x).every(([k,v])=>literalName(k)&&(literal(v)||canonicalJsonString(v)||bodyOnly&&v===null))
type DerivedField={name:string;primitive:boolean}
export function validTransport(x:unknown,derived:DerivedField[]):x is TransportSpec{
 if(!plain(x)||Object.keys(x).some(k=>!['method','queryFields','queryLiterals','bodyLiterals'].includes(k))||!own(x,'method')||!own(x,'queryFields')||(x.method!=='GET'&&x.method!=='POST')||!Array.isArray(x.queryFields)||x.queryFields.length>12||x.queryFields.some(k=>!name(k))||new Set(x.queryFields).size!==x.queryFields.length)return false
 if(x.queryLiterals!==undefined&&!literalMap(x.queryLiterals)||x.bodyLiterals!==undefined&&!literalMap(x.bodyLiterals,true))return false
 const queryLiterals=Object.keys(x.queryLiterals??{}),bodyLiterals=Object.keys(x.bodyLiterals??{}),all=[...derived.map(d=>d.name),...queryLiterals,...bodyLiterals]
 if(all.length>16||all.some(k=>!name(k))||new Set(all).size!==all.length)return false
 if(x.queryFields.some(k=>!derived.some(d=>d.name===k&&d.primitive)))return false
 if(x.method==='GET'&&(bodyLiterals.length||x.queryFields.length!==derived.length))return false
 return true
}
export function prepareTransport(spec:TransportSpec|undefined,values:Record<string,InputValue>):{method:'GET'|'POST';query:URLSearchParams;json?:string}|null{
 if(!spec)return {method:'POST',query:new URLSearchParams(),json:JSON.stringify(values)}
 if(!validTransport(spec,Object.entries(values).map(([name,v])=>({name,primitive:atom(v)}))))return null
 const query=new URLSearchParams(),body:Record<string,InputValue|null>={}
 for(const [key,value] of Object.entries(spec.queryLiterals??{}))query.set(key,String(value))
 for(const [key,value] of Object.entries(spec.bodyLiterals??{}))body[key]=value
 for(const [key,value] of Object.entries(values)){
  if(spec.queryFields.includes(key)){if(!atom(value))return null;query.set(key,String(value))}
  else body[key]=value
 }
 if(query.toString().length>2048||spec.method==='GET'&&Object.keys(body).length)return null
 const json=spec.method==='POST'?JSON.stringify(body):undefined
 return json!==undefined&&new TextEncoder().encode(json).length>4096?null:{method:spec.method,query,json}
}
const markerPath=(x:unknown):x is string[]=>Array.isArray(x)&&x.length>=1&&x.length<=5&&x.every(k=>typeof k==='string'&&/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(k)&&!poison(k)&&!/token|cookie|authorization|password|credential|secret|session|header|device/i.test(k))
export function validRequirements(x:unknown):x is BranchRequirement[]{
 if(!Array.isArray(x)||!x.length||x.length>4)return false
 return x.every(r=>plain(r)&&markerPath(r.path)&&(!r.path.some(k=>/url|uri|href|link/i.test(k))||r.kind==='empty')&&(r.kind==='empty'&&Object.keys(r).length===2||r.kind==='equals'&&Object.keys(r).length===3&&own(r,'value')&&(literal(r.value)||r.value===null)||r.kind==='optional-equals'&&Object.keys(r).length===3&&own(r,'value')&&/^(?:tab|category)$/i.test(r.path.at(-1)??'')&&literal(r.value)&&(typeof r.value==='number'||typeof r.value==='string'&&r.value.length>0)))&&x.filter(r=>r.path.some((k:string)=>/url|uri|href|link/i.test(k))).length<=1&&new Set(x.map(r=>JSON.stringify(r.path))).size===x.length
}
/** Distinguish an absent optional marker from malformed intermediate values. */
function marker(root:unknown,path:string[]):{present:boolean;value?:unknown}|null{
 let current=root
 for(const k of path){
  if(!plain(current))return null
  if(!own(current,k))return {present:false}
  current=current[k]
 }
 return {present:true,value:current}
}
function isErrorMarker(r:BranchRequirement):boolean{
 return r.kind==='empty'&&/^(?:err|error|msg|message|errorMsg|errorMessage|errorCode|exception|fault|error_info|error_msg|error_message|error_code)$/i.test(r.path.at(-1)??'')
}
/** Fixed reason only; never return marker names or values. Same predicates
 * and short-circuit order as ordinaryBranch. */
export function ordinaryBranchFailure(root:unknown,rules?:BranchRequirement[]):'error-marker'|'ordinary-marker'|null{
 for(const rule of rules??[]){
  const result=marker(root,rule.path)
  const absent=!!result&&(!result.present||result.value===null||result.value==='')
  const ok=!!result&&(rule.kind==='empty'?absent:rule.kind==='optional-equals'?absent||result.value===rule.value:result.present&&result.value===rule.value)
  if(!ok)return isErrorMarker(rule)?'error-marker':'ordinary-marker'
 }
 return null
}
export function ordinaryBranch(root:unknown,rules?:BranchRequirement[]):boolean{
 return ordinaryBranchFailure(root,rules)===null
}

/** Schema-only normal content operations still require a reviewed empty error
 * marker; ordinary branch-only URL checks cannot substitute for it. */
export function hasSchemaErrorRequirement(rules:BranchRequirement[]|undefined):boolean{
 return !!rules?.some(isErrorMarker)
}
