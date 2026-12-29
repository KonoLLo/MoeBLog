// Independent, explicit local reader overrides. Only a digest and UI values
// are stored; the digest is a lookup key, not an anonymity guarantee.
export const COMIC_SPECIFIC_KEY = 'moe.comic.reader.overrides.v1'
export const COMIC_SPECIFIC_LIMIT = 50
export const COMIC_SPECIFIC_BYTES = 32 * 1024
export type ComicSpecificValues = {
  pages:number; rtl:boolean; zoom:number; width:number; gap:number
  continuous:boolean; lowMemory:boolean; splitWide:boolean; dim:number
  immersivePageNumber:boolean; tapToTurnPages:boolean; reverseTapToTurnPages:boolean; singleCover:boolean; verticalSinglePage:boolean
}
export type ComicSpecificPatch = Partial<ComicSpecificValues>
export type ComicSpecificField = keyof ComicSpecificValues
type Entry = {key:string; patch:ComicSpecificPatch}
type ReaderStorage = Pick<Storage,'getItem'|'setItem'>

const validKey = (value:unknown):value is string => typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
export async function comicSpecificKey(source:string,comic:string,ordinary:boolean,withoutCredentials:boolean) {
  if(!ordinary||!withoutCredentials||typeof source!=='string'||typeof comic!=='string'||
    !source||source.length>128||!comic||comic.length>512||/[\u0000-\u001f\u007f]/.test(source+comic))return null
  try{
    const bytes=new TextEncoder().encode(JSON.stringify([source,comic]))
    const digest=await crypto.subtle.digest('SHA-256',bytes)
    return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
  }catch{return null}
}
function valid(field:string,value:unknown) {
  switch(field){
    case 'pages': return value===0||value===1||value===2
    case 'zoom': return typeof value==='number'&&Number.isInteger(value)&&value>=100&&value<=250&&value%10===0
    case 'width': return value===720||value===900||value===1100
    case 'gap': return value===0||value===6||value===16
    case 'dim': return typeof value==='number' && Number.isInteger(value) && value>=0 && value<=75
    case 'continuous': case 'lowMemory': case 'splitWide':
    case 'rtl': case 'immersivePageNumber': case 'tapToTurnPages': case 'reverseTapToTurnPages': case 'singleCover': case 'verticalSinglePage':
      return typeof value==='boolean'
    default:return false
  }
}
function patchOf(value:unknown):ComicSpecificPatch {
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid local reader preferences')
  const patch:ComicSpecificPatch={}
  for(const [field,item] of Object.entries(value)){
    if(!valid(field,item))throw Error('Invalid local reader preference field')
    Object.defineProperty(patch,field,{value:item,enumerable:true,writable:true,configurable:true})
  }
  return patch
}
function rows(storage:ReaderStorage):Entry[]{
  const raw=storage.getItem(COMIC_SPECIFIC_KEY)
  if(raw===null)return []
  if(raw.length>COMIC_SPECIFIC_BYTES||new TextEncoder().encode(raw).length>COMIC_SPECIFIC_BYTES)throw Error('Local reader preferences too large')
  const parsed:unknown=JSON.parse(raw)
  if(!Array.isArray(parsed)||parsed.length>COMIC_SPECIFIC_LIMIT)throw Error('Invalid local reader preferences')
  const keys=new Set<string>()
  return parsed.map(item=>{
    if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).length!==2||
        !Object.hasOwn(item,'key')||!Object.hasOwn(item,'patch')||!validKey(item.key)||keys.has(item.key))throw Error('Invalid local reader preference entry')
    keys.add(item.key)
    return {key:item.key,patch:patchOf(item.patch)}
  })
}
export function getComicSpecific(storage:ReaderStorage,key:string) {
  if(!validKey(key))throw Error('Invalid lookup')
  return rows(storage).find(row=>row.key===key)?.patch
}
export function setComicSpecific(storage:ReaderStorage,key:string,patch:ComicSpecificPatch|null) {
  if(!validKey(key))throw Error('Invalid lookup')
  const current=rows(storage)
  const previous=current.find(row=>row.key===key)
  const next=current.filter(row=>row.key!==key)
  if(patch!==null)next.push({key,patch:{...previous?.patch,...patchOf(patch)}})
  if(next.length>COMIC_SPECIFIC_LIMIT)throw Error('Local reader preference limit')
  const json=JSON.stringify(next)
  if(new TextEncoder().encode(json).length>COMIC_SPECIFIC_BYTES)throw Error('Local reader preference limit')
  storage.setItem(COMIC_SPECIFIC_KEY,json)
}
