/** A projection of the canonical source directory. Never rewrite IDs or reorder reading. */
export interface ChapterGroup {
  name: string | null
  indices: number[]
}
export interface ChapterDirectory {
  groups: ChapterGroup[]
  locations: {group:number;offset:number}[]
}
export function chapterDirectory<T extends {group?:string}>(chapters:readonly T[]):ChapterDirectory {
  const groups:ChapterGroup[]=[], locations:ChapterDirectory['locations']=[], byName=new Map<string|null,number>()
  for(let index=0;index<chapters.length;index++){
    const name=typeof chapters[index].group==='string'&&chapters[index].group?chapters[index].group!:null
    let group=byName.get(name)
    if(group===undefined){
      group=groups.length
      byName.set(name,group)
      groups.push({name,indices:[]})
    }
    const indices=groups[group].indices
    locations.push({group,offset:indices.length})
    indices.push(index)
  }
  return {groups,locations}
}
export function chapterGroupPages(directory:ChapterDirectory,group:number,size:number){
  return Math.ceil((directory.groups[group]?.indices.length??0)/size)
}
export function chapterGroupSlice(directory:ChapterDirectory,group:number,page:number,size:number,reverse=false):number[]{
  return chapterPageSlice(directory.groups[group]?.indices ?? [], page, size, reverse)
}
export function chapterPageSlice(rows: readonly number[], page: number, size: number, reverse = false): number[] {
  if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(size)||size<1||page>Math.ceil(rows.length/size))return []
  const start=(page-1)*size
  const end=rows.length-start
  return reverse?rows.slice(Math.max(0,end-size),end).reverse():rows.slice(start,start+size)
}
export function chapterLocation(directory:ChapterDirectory,index:number,size:number,reverse=false){
  const location=directory.locations[index]
  if(!location)return {group:0,page:1}
  const offset=reverse?directory.groups[location.group].indices.length-1-location.offset:location.offset
  return {group:location.group,page:1+Math.floor(offset/size)}
}
export const CHAPTER_GROUP_WINDOW=80
export function chapterGroupOptions(groups:readonly ChapterGroup[],selected:number) {
  const start=Math.max(0,Math.floor(selected/CHAPTER_GROUP_WINDOW)*CHAPTER_GROUP_WINDOW)
  return groups.slice(start,start+CHAPTER_GROUP_WINDOW).map((g,index)=>({
    value:start+index,label:`${g.name??'未分卷'} · ${g.indices.length} 话`
  }))
}
