/** Reviewed finite search choices and explicit page-number contract.
 * No raw page supplied by the browser, cursor/token, URL or automatic fetch. */
import {safeReferenceField,validReference} from './privateBookReference'
type Atom=string|number|boolean
export type SearchOption={field:string;label:string;choices:{value:Atom;label:string}[]}
export type PrivatePagination={field:string;start:0|1;maxPages:number;hasMorePath:string[]}
const plain=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype
const exact=(x:unknown,keys:string[]):x is Record<string,unknown>=>plain(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k))
const label=(x:unknown):x is string=>typeof x==='string'&&x.trim().length>0&&x.length<=64&&!/[\x00-\x1f\x7f<>]/.test(x)
const choice=(x:unknown):x is Atom=>typeof x==='boolean'||typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<=65535||typeof x==='string'&&x.length<=64&&validReference(x)
export function validSearchOptions(x:unknown):x is SearchOption[]{
 if(!Array.isArray(x)||x.length<1||x.length>3)return false
 const fields=new Set<string>()
 for(const item of x){
  if(!exact(item,['field','label','choices'])||!safeReferenceField(item.field)||fields.has(item.field)||!label(item.label)||!Array.isArray(item.choices)||item.choices.length<1||item.choices.length>8)return false
  fields.add(item.field)
  const values=new Set<string>()
  for(const entry of item.choices){
   if(!exact(entry,['value','label'])||!choice(entry.value)||!label(entry.label)||values.has(JSON.stringify(entry.value)))return false
   values.add(JSON.stringify(entry.value))
  }
 }
 return true
}
export function validPagination(x:unknown):x is PrivatePagination{
 return exact(x,['field','start','maxPages','hasMorePath'])&&safeReferenceField(x.field)&&(x.start===0||x.start===1)&&typeof x.maxPages==='number'&&Number.isSafeInteger(x.maxPages)&&x.maxPages>=1&&x.maxPages<=20&&Array.isArray(x.hasMorePath)&&x.hasMorePath.length>=1&&x.hasMorePath.length<=5&&x.hasMorePath.every(safeReferenceField)
}
export const validChoiceIndexes=(x:unknown):x is number[]=>Array.isArray(x)&&x.length<=3&&x.every(i=>typeof i==='number'&&Number.isSafeInteger(i)&&i>=0&&i<8)
export const validPageNumber=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=20
export function pageNumber(p:PrivatePagination|undefined,n:unknown){
 if(!p)return n===undefined?undefined:null
 if(n===undefined)return p.start
 return validPageNumber(n)&&n>=p.start&&n<p.start+p.maxPages?n:null
}
export function searchChoiceValues(options:SearchOption[]|undefined,indexes:unknown):Record<string,Atom>|null{
 const selected=indexes===undefined?[]:indexes
 if(!validChoiceIndexes(selected)||selected.length!==(options?.length??0))return null
 const values:Record<string,Atom>={}
 for(const [i,option] of (options??[]).entries()){
  const entry=option.choices[selected[i]]
  if(!entry)return null
  values[option.field]=entry.value
 }
 return values
}
export function pageOutcome(p:PrivatePagination|undefined,n:number|undefined,hasMore:unknown,count:number):{page?:number;nextPage?:number;limited?:true}|null{
 if(!p)return n===undefined?{}:null
 if(pageNumber(p,n)!==n||n===undefined||typeof hasMore!=='boolean'||(hasMore&&count===0))return null
 if(!hasMore)return {page:n}
 if(n+1>=p.start+p.maxPages)return {page:n,limited:true}
 return {page:n,nextPage:n+1}
}
