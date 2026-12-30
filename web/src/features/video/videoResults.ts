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
  fallbackPics?: string[]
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
export function groupResults(items: RawVideoItem[], merge = true): GroupedVideo[] {
  const map = new Map<string, GroupedVideo>()

  // 先看完所有批次中的已知年份，避免按返回顺序把无年份结果并进某个翻拍版。
  const years = new Map<string, string>()
  const rows = items.filter(it => it.vodId && it.name && it.name !== '未命名')
    .map(it => ({ it, title: searchKey(it.name), year: yearKey(it) }))
  for (const { title, year } of rows) {
    if (year) years.set(title, (years.get(title) ?? year) === year ? year : '')
  }
  for (const { it, title, year } of rows) {
    const key = title && JSON.stringify(merge ? [title, year || years.get(title) || ''] : [it.siteId, it.vodId])
    if (!key) continue

    const src = { siteId: it.siteId, siteName: it.siteName, vodId: it.vodId }
    const hit = map.get(key)

    if (hit) {
      // 同一个站可能返回多条同名结果，播放时只需要一个入口
      if (!hit.sources.some((s) => s.siteId === src.siteId)) hit.sources.push(src)
      if (it.pic && !hit.pic) hit.pic = it.pic
      else if (it.pic && it.pic !== hit.pic) {
        const backups = hit.fallbackPics ??= []
        if (backups.length < 2 && !backups.includes(it.pic)) backups.push(it.pic)
      }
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

export interface ResultFilters {
  year: string
  category: string
  site: number | ''
  merge: boolean
}

export function resultOptions(items: RawVideoItem[]) {
  const years = new Set<string>()
  const categories = new Set<string>()
  const sites = new Map<number, string>()
  for (const item of items) {
    const year = yearKey(item)
    if (year) years.add(year)
    if (item.category) categories.add(item.category)
    sites.set(item.siteId, item.siteName)
  }
  const option = (value: string) => ({ label: value, value })
  return {
    years: [{ label: '全部年份', value: '' }, ...[...years].sort().reverse().map(option)],
    categories: [{ label: '全部类型', value: '' }, ...[...categories].sort().map(option)],
    sites: [{ label: '全部来源', value: '' }, ...[...sites].map(([value, label]) => ({ value, label }))],
  }
}

// 在合并前筛选，避免甲站的分类、海报或入口被带到乙站。
export function filterResults(items: RawVideoItem[], keyword: string, filters: ResultFilters) {
  const want = searchKey(keyword)
  const matches = items.filter(it => (!filters.year || yearKey(it) === filters.year)
    && (!filters.category || it.category === filters.category)
    && (!filters.site || it.siteId === filters.site))
  return groupResults(matches, filters.merge).sort((a, b) =>
    Number(searchKey(b.name) === want) - Number(searchKey(a.name) === want))
}
