import type { BookMediaKind } from './source/legadoAddress'

export interface Chapter {
  name: string
  url: string
  alternate?: string
  bookUrl?: string
  /** Zero-based index in the resolved directory. */
  index?: number
  mediaKind?: BookMediaKind
  isVip?: boolean
  isPay?: boolean
  isVolume?: boolean
  /** Directory-only identity, never a network address. */
  volumeKey?: string
}

export const isReadableChapter=(ch:Chapter)=>!ch.isVolume&&!!ch.url
export const chapterKey=(ch:Chapter)=>ch.isVolume?'v:'+String(ch.volumeKey??ch.index??''):'u:'+ch.url
export function chapterUrls(ch: Chapter) {
  if(!isReadableChapter(ch))return []
  return ch.alternate ? [ch.url, ch.alternate] : [ch.url]
}

// 只在源站的原始顺序里配对，避免排序后把不同分卷的同名章节合并。
function adjacent(a: Chapter, b: Chapter) {
  const name = a.name.trim()
  if (a.mediaKind && a.mediaKind !== 'text' || b.mediaKind && b.mediaKind !== 'text' || a.isVolume || b.isVolume || a.isVip || b.isVip || a.isPay || b.isPay) return false
  if (name !== b.name.trim() || !/^第\s*\d+\s*章\s*\S/.test(name)) return false
  const left = a.url.match(/^(.*\/)(\d+)(\.\w+)?$/)
  const right = b.url.match(/^(.*\/)(\d+)(\.\w+)?$/)
  return !!left && !!right && left[1] === right[1] && left[3] === right[3] &&
    Math.abs(Number(left[2]) - Number(right[2])) === 1
}

export function pairChapters(list: Chapter[]) {
  const result: Chapter[] = []
  for (const chapter of list) {
    const prev = result[result.length - 1]
    if (prev && !prev.alternate && adjacent(prev, chapter)) {
      result[result.length - 1] = { ...prev, alternate: chapter.url }
    } else result.push(chapter)
  }
  return result
}

export function findChapter(list: Chapter[], name: string, url?: string) {
  list=list.filter(isReadableChapter)
  if (url) {
    const exact = list.find(item => item.url === url || item.alternate === url)
    if (exact) return exact
  }
  const matches = list.filter(item => item.name.trim() === name.trim())
  return matches.length === 1 ? matches[0] : null
}

/** Reverse source groups and their readable rows, retaining each heading first. */
export function reverseChapterGroups(list:Chapter[]):Chapter[]{
  if(!list.some(c=>c.isVolume))return list.slice().reverse()
  const groups:Chapter[][]=[]
  let group:Chapter[]=[]
  for(const c of list){
    if(c.isVolume&&group.length){groups.push(group);group=[]}
    group.push(c)
  }
  if(group.length)groups.push(group)
  return groups.reverse().flatMap(rows=>rows[0]?.isVolume?[rows[0],...rows.slice(1).reverse()]:rows.reverse())
}

export function nextReadableChapter(list:Chapter[],from:number,dir:-1|1):Chapter|undefined{
  if(from<0||from>=list.length)return undefined
  for(let i=from+dir;i>=0&&i<list.length;i+=dir)if(isReadableChapter(list[i]))return list[i]
  return undefined
}

/** Ordinary chapter boundary comparison only. URL options/data/credentials
 * are deliberately not interpreted; this value can never be a fetch target.
 * Preserve exact origin/path/query and ignore the browser-only fragment. */
export function plainChapterBoundary(raw: string): string {
  if(typeof raw!=='string'||!raw||raw.length>4096||/[\x00-\x20\x7f\\]/.test(raw)||/,\s*\{/.test(raw))return ''
  try {
    const url=new URL(raw)
    if(!/^https?:$/.test(url.protocol)||url.username||url.password)return ''
    url.hash=''
    return url.href
  } catch { return '' }
}
export function chapterBoundaryUrls(raw: readonly string[] | undefined): string[] {
  // 排序会把备用地址误作脚本的 nextChapterUrl。去重时保留主地址优先。
  return [...new Set((raw??[]).slice(0,2).map(plainChapterBoundary).filter(Boolean))]
}
/** Next known resolved chapter, excluding directory-only volume headings.
 * The alternate belongs to the same known next chapter. */
export function nextChapterBoundary(list: Chapter[], chapter: Chapter): string[] {
  // Prefer a unique exact directory object; a detached chapter can match
  // by URL only when that URL occurs once. Never guess an ambiguous row.
  let exact=-1,exactCount=0,matched=-1,matchCount=0
  for(let i=0;i<list.length;i++){
    const item=list[i]
    if(!isReadableChapter(item)||item.url!==chapter.url)continue
    matched=i;matchCount++
    if(item===chapter){exact=i;exactCount++}
  }
  const index=exactCount===1?exact:matchCount===1?matched:-1
  if(index<0)return []
  const next=nextReadableChapter(list,index,1)
  return next?chapterBoundaryUrls(chapterUrls(next)):[]
}
/** Memory-only prefetch identity; don't reuse text resolved under a changed
 * boundary (e.g. directory refresh). The reading-position key stays intact. */
export function chapterPrefetchKey(key:string,boundary:readonly string[]):string{
  return boundary.length?JSON.stringify([key,boundary]):key
}

export function readable(html: string) {
  return !!html.replace(/<[^>]*>|&(?:nbsp|#160|#xa0);|[\s\u200b\ufeff]/gi, '') ||
    /<img\b[^>]*\bsrc=["'][^"']+["']/i.test(html)
}

export async function loadChapter(ch: Chapter, load: (url: string) => Promise<string>, signal?: AbortSignal) {
  for (const url of chapterUrls(ch)) {
    signal?.throwIfAborted()
    try {
      const html = await load(url)
      signal?.throwIfAborted()
      if (readable(html)) return html
    } catch (error) {
      signal?.throwIfAborted()
      if ((error as Error)?.name === 'AbortError' || !ch.alternate || url === ch.alternate) throw error
    }
  }
  return ''
}
