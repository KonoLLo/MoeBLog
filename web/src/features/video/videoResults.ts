import { titleKey } from './videoEdition.ts'
/** 采集站返回的原始条目，一个站一条 */
export interface RawVideoItem {
  siteId: number
  siteName: string
  vodId: string
  name: string
  pic: string | null
  remarks: string | null
  year: string | null
  category: string | null
}

/** 聚合后的一条：同一个片子在多个采集站上的入口 */
export interface GroupedVideo {
  name: string
  pic: string | null
  remarks: string | null
  year: string | null
  category: string | null
  sources: { siteId: number; siteName: string; vodId: string }[]
}

// 只用于检索。自动换源仍由 sameEdition 校验年份、演员、语言和集数。
export function searchKey(name: string) {
  const compact = name.normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]/gu, '')
  return titleKey(compact) || compact.toLowerCase() || name.trim()
}

export function searchAlternative(q: string) {
  const compact = q.normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]/gu, '')
  return compact !== q && [...compact].length >= 2 ? compact : ''
}

function yearKey(item: RawVideoItem) {
  return String(item.year ?? '').match(/\b(?:19|20)\d{2}\b/)?.[0] ?? ''
}

/** 同名结果合并成一条，源多的排前面（能播的概率更高） */
export function groupResults(items: RawVideoItem[]): GroupedVideo[] {
  const map = new Map<string, GroupedVideo>()

  // 先看完所有批次中的已知年份，避免按返回顺序把无年份结果并进某个翻拍版。
  const years = new Map<string, string>()
  const rows = items.filter(it => it.vodId && it.name && it.name !== '未命名')
    .map(it => ({ it, title: searchKey(it.name), year: yearKey(it) }))
  for (const { title, year } of rows) {
    if (year) years.set(title, (years.get(title) ?? year) === year ? year : '')
  }
  for (const { it, title, year } of rows) {
    const key = title && JSON.stringify([title, year || years.get(title) || ''])
    if (!key) continue

    const src = { siteId: it.siteId, siteName: it.siteName, vodId: it.vodId }
    const hit = map.get(key)

    if (hit) {
      // 同一个站可能返回多条同名结果，播放时只需要一个入口
      if (!hit.sources.some((s) => s.siteId === src.siteId)) hit.sources.push(src)
      if (!hit.pic && it.pic) hit.pic = it.pic
      if (!hit.remarks && it.remarks) hit.remarks = it.remarks
      if (!hit.year && year) hit.year = year
      if (!hit.category && it.category) hit.category = it.category
    } else {
      map.set(key, {
        name: it.name,
        pic: it.pic,
        remarks: it.remarks,
        year: year || null,
        category: it.category,
        sources: [src],
      })
    }
  }

  return [...map.values()].sort((a, b) => b.sources.length - a.sources.length)
}
