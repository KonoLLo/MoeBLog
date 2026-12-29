import { callSource, type Comic, type Chapter } from './comicWorker'
import type { Scanner } from '@/features/reader/shelfUpdates'
import { comicMapTagEntries } from './comicMapTags'
import { chapterNumber } from '@/features/reader/chapterSearch'
import { episodeKey } from './navigation'
import type { ComicSourcesModel } from './useComicSources'

export function comicLabels(info:Comic) {
  const entries=comicMapTagEntries(info.tags)??(Array.isArray(info.tags)?[['',info.tags] as const]:Object.entries(info.tags??{}))
  const authors=new Set<string>(),tags=new Set<string>()
  for (const [key,values] of entries) {
    if (!Array.isArray(values)) continue
    const target=/^(作者|画师|作画|原作|authors?|artists?)$/i.test(key)?authors:tags
    for(const v of values) if(typeof v==='string'&&v.trim()&&target.size<48) target.add(v.trim().slice(0,100))
  }
  return {author:[...authors].join('、'),tags:[...tags]}
}

function order<T>(rows:T[],number:(entry:T)=>number) {
  const nums=rows.map(number).filter(Number.isFinite)
  return nums.length>1 && nums[0]>nums[nums.length-1] && nums.every((x,i)=>!i||x<=nums[i-1])
    ? rows.slice().reverse() : rows
}

function ordinal(value:string|undefined) {
  if (!value) return NaN
  return value.includes('.') ? Number(value) : chapterNumber(value)
}

// Compare within each volume. Keep side stories in source order if they have no numbers.
export function comicOrder(episodes:Chapter[]) {
  const groups=new Map<string,Chapter[]>()
  for(const ep of episodes) {
    const key=ep.group||''
    if (!groups.has(key)) groups.set(key,[])
    groups.get(key)!.push(ep)
  }
  const volumes=order([...groups],([name])=>ordinal(name.normalize('NFKC')
    .match(/(?:第\s*)?(\d+|[零〇一二两三四五六七八九十百千万]+)\s*[卷部册冊]|(?:卷|vol\.?)\s*(\d+|[零〇一二两三四五六七八九十百千万]+)/i)?.slice(1).find(Boolean)))
  return volumes.flatMap(([,eps])=>order(eps,ep=>ordinal(ep.title?.normalize('NFKC').trim()
    .match(/^(?:第\s*)?(\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万]+)\s*(?:[話话章回集]|$)/)?.[1])))
}

export function useComicScan(registry:ComicSourcesModel):Scanner {
  return async (item,signal)=>{
    if (!registry.sources.value.some(x=>x.key===item.source)) await registry.waitForSources()
    if (!registry.sources.value.some(x=>x.key===item.source)) throw Error('书源不可用')
    const ctx={sourceKey:item.source,comicId:item.id}
    const info=await callSource<Comic>(item.source,'loadComicDetails',[item.id],undefined,signal,{fresh:true})
    const data=await callSource<{episodes:Chapter[];incomplete?:boolean}>(item.source,'loadEpisodes',[item.id],undefined,signal,{fresh:true})
    if (!info || !Array.isArray(data?.episodes) || data.incomplete ||
      data.episodes.some(ep=>ep.single || !(ep.id || ep.url || ep.title))) return {chapters:[],warning:'目录不完整'}
    const chapters=comicOrder(data.episodes).map(ep=>({
      key:episodeKey(ctx,ep),title:[ep.group,ep.title].filter(Boolean).join(' · '),readTitle:ep.title,
    }))
    return {chapters,title:typeof info.title==='string'?info.title:undefined,
      cover:typeof info.cover==='string'?info.cover:undefined,...comicLabels(info)}
  }
}
