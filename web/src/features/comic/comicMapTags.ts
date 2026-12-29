import { toRaw } from 'vue'
const mapEntries=Map.prototype.entries
const mapNext=Object.getPrototypeOf(new Map().entries()).next
const own=Object.getOwnPropertyDescriptor
/** Structured-cloned Map tags: own, bounded string arrays, not arbitrary objects. */
export function comicMapTagEntries(value:unknown):[string,string[]][]|null{
  if(!(value instanceof Map))return null
  try{
    const iterator=mapEntries.call(toRaw(value))
    const entries:[string,string[]][]=[]
    let chars=0, total=0
    for(;;){
      const item=mapNext.call(iterator)
      if(item.done)return entries
      const [namespace,rows]=item.value
      if(entries.length>=128||typeof namespace!=='string'||namespace.length>512||
         !Array.isArray(rows)||rows.length>256||(total+=rows.length)>4096||
         (chars+=namespace.length)>524288)return []
      const tags:string[]=[]
      for(let i=0;i<rows.length;i++){
        const d=own(rows,i)
        if(!d||!Object.hasOwn(d,'value')||typeof d.value!=='string'||d.value.length>2048||(chars+=d.value.length)>524288)return []
        tags.push(d.value)
      }
      entries.push([namespace,tags])
    }
  }catch{return []}
}
