import { chapterUrls, isReadableChapter, type Chapter } from '@/lib/chapterChoice'
import { ruleKeys } from './cleanupRules'
import { volumeNames, matchEdition } from './editionMatch'
import type { TextAnchor } from './textAnchor'

export type Annotation = {
  id: string
  kind: 'bookmark'|'highlight'
  books: string[]
  title: string
  chapter: string
  chapterId: string
  volume: string
  unique: boolean
  source: string
  position: number
  anchor: TextAnchor
  fingerprint: string
  note: string
  created: number
  updated: number
}

export const annotationKey=(owner:boolean)=>'moe.book.annotations.v1.'+(owner?'owner':'guest')
export const workId=(source:number|undefined,url:string)=>ruleKeys(source,url,undefined).book
// Keep raw chapter addresses (including data URLs) out of the notebook.
const chapterId=(source:number|undefined,url:string)=>workId(source,url)

export function readAnnotations(key:string):Annotation[] {
  const raw=JSON.parse(localStorage.getItem(key)??'[]')
  if (!Array.isArray(raw) || !raw.every((a:Annotation)=>a && typeof a.id==='string' &&
    ['bookmark','highlight'].includes(a.kind) && Array.isArray(a.books) && a.books.every(k=>typeof k==='string') &&
    [a.note,a.title,a.chapter,a.source,a.chapterId,a.volume,a.fingerprint,a.anchor?.quote,a.anchor?.before,a.anchor?.after]
      .every(x=>typeof x==='string') && a.anchor.quote.trim() && Number.isSafeInteger(a.anchor.start) &&
    Number.isFinite(a.position) && Number.isFinite(a.created) && Number.isFinite(a.updated)))
    throw Error('本机笔记格式异常')
  return raw
}

export function storeAnnotations(key:string,rows:Annotation[]) {
  localStorage.setItem(key,JSON.stringify(rows))
}

// Only an explicitly confirmed edition change can link two works. The current
// book title or a common chapter name is insufficient to identify a work.
export function linkEditions(owner:boolean,from:string,to:string) {
  if (!from || !to || from===to) return
  const key=annotationKey(owner)
  const all=readAnnotations(key)
  const linked=all.filter(a=>a.books.includes(from)||a.books.includes(to))
  if (!linked.length) return
  const books=[...new Set([from,to,...linked.flatMap(a=>a.books)])]
  for (const item of linked) item.books=books
  storeAnnotations(key,all)
}

const normalize=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/g,'')
export function noteDirectory(list:Chapter[],sourceId:(chapter:Chapter)=>number|undefined) {
  const volumes=volumeNames(list)
  const byTitle=new Map<string,Chapter[]>()
  const volumeByRow=new Map<Chapter,string>()
  for (const ch of list) {
    if (!isReadableChapter(ch)) continue
    const title=normalize(ch.name)
    if (!byTitle.has(title)) byTitle.set(title,[])
    byTitle.get(title)!.push(ch)
  }
  list.forEach((ch,i)=>volumeByRow.set(ch,volumes[i]))
  const volume=(ch:Chapter)=>volumeByRow.get(ch)||''
  function describe(ch:Chapter) {
    return {chapter:ch.name,chapterId:chapterId(sourceId(ch),ch.url),volume:volume(ch),
      unique:byTitle.get(normalize(ch.name))?.length===1}
  }
  // Hashing all chapter URLs is only necessary when opening a stored mark.
  let ids:Map<string,Chapter|null>|undefined
  function resolve(mark:Annotation) {
    if (!ids) {
      ids=new Map()
      for (const ch of list) for (const url of chapterUrls(ch)) {
        const id=chapterId(sourceId(ch),url)
        ids.set(id,ids.has(id)?null:ch)
      }
    }
    const exact=ids.get(mark.chapterId)
    if (exact) return exact
    const candidates=byTitle.get(normalize(mark.chapter))??[]
    if (mark.volume) {
      const same=candidates.filter(ch=>normalize(volume(ch))===normalize(mark.volume))
      if (same.length===1) return same[0]
    }
    if (!mark.unique) return
    if (candidates.length===1 && (!mark.volume||!volume(candidates[0]))) return candidates[0]
    const original={name:mark.chapter,url:'original'}
    const from:Chapter[]=mark.volume?[{isVolume:true,url:'',name:mark.volume},original]:[original]
    const match=matchEdition(from,original,list)
    if (match.certain) return list[match.index]
  }
  return {describe,resolve}
}
