import { callSource, type Comic, type LoadedSource } from '@/lib/comicWorker'
import { exploreTarget } from '@/lib/comicExploreTarget'
import { runSources } from '@/lib/mediaTasks'
import { measure, within } from '@/lib/mediaRuntime'
import { throwIfAborted } from '@/lib/abort'
import { categoryRequest, type CategoryItem } from './category'

interface ExplorePage {
  index: number
  title: string
  type: string
}
interface Feed {
  comics?: Comic[]
  parts?: { title?: string; comics?: Comic[]; viewMore?: unknown }[]
  maxPage?: number | null
}
interface CategoryPart {
  name: string
  items: CategoryItem[]
}
export interface Catalog {
  src: LoadedSource
  title: string
  parts: CategoryPart[]
}
export type ListedComic = Comic & { sourceKey: string }

export async function readCatalog(src: LoadedSource, signal: AbortSignal, fresh: boolean): Promise<Catalog> {
  const [categories, pages] = await Promise.all([
    callSource<{ title: string; parts: CategoryPart[] }>(src.key, '__categoryParts', [], undefined, signal, { fresh }).catch(() => null),
    callSource<ExplorePage[]>(src.key, '__explorePages', [], undefined, signal, { fresh }).catch((): ExplorePage[] => []),
  ])
  throwIfAborted(signal)
  const parts: CategoryPart[] = pages.map(page => ({
    name: '探索',
    items: [{ kind: 'explore', label: page.title, category: page.title, param: String(page.index) }],
  }))
  // 单页分区按原下标定位，同名也可独立跳转。混合页分区随页变化，需保留整条分页流。
  const multipart = pages.filter(page => ['multiPartPage', 'singlePageWithMultiPart'].includes(page.type))
  await runSources(multipart, signal, page =>
    within(signal, 12000, active => callSource<Feed>(src.key, '__loadExplore', [page.index, 1], undefined, active, { fresh })),
    (data, page) => {
      const group = parts[pages.indexOf(page)]
      const items = data?.parts?.flatMap((part, partIndex) => {
        if (!part?.comics?.some(c => c?.id != null)) return []
        const target = exploreTarget(part.viewMore)
        return [{ ...group.items[0], label: part.title || page.title, partIndex, ...(target ? { moreTarget: target } : {}) }]
      })
      if (items?.length) {
        group.name = page.title
        group.items = items
      }
    })
  throwIfAborted(signal)
  // 相邻的普通探索页共用一行入口，独立分区保留父级标题。
  const groups: CategoryPart[] = []
  for (const part of parts) {
    const previous = groups.at(-1)
    if (previous && previous.items[0].partIndex == null && part.items[0].partIndex == null) {
      previous.items.push(...part.items)
    } else groups.push(part)
  }
  return { src, title: categories?.title ?? '', parts: [...groups, ...(categories?.parts ?? [])] }
}

export async function readBatch(
  src: LoadedSource, item: CategoryItem, page: number, signal: AbortSignal, filters?: string[], fresh = false,
) {
  const [method, args] = categoryRequest(item, page, filters)
  const data = await callSource<Feed>(src.key, method, args, undefined, signal, { fresh })
  const comics = item.partIndex == null
    ? data?.comics ?? data?.parts?.flatMap(part => part?.comics ?? [])
    : data?.parts?.[item.partIndex]?.comics
  const items = (comics ?? []).filter(c => c?.id != null && String(c.id).trim()).map(c => ({ ...c, sourceKey: src.key }))
  return { items, more: data?.maxPage == null || page < data.maxPage }
}

export interface SectionRow {
  key: string
  title: string
  src: LoadedSource
  sourceName: string
  ranked: boolean
  items: ListedComic[]
  item: CategoryItem
}

// 探索分区分别预览。每个榜单预览首个可用周期，分类树只试读少量入口。
export function previewGroups(catalog: Catalog, aggregate: boolean) {
  const explore: CategoryItem[][] = [], categories: CategoryItem[][] = [], rankings: CategoryItem[][] = []
  for (const part of catalog.parts) {
    const kind = part.items[0]?.kind
    if (kind === 'explore') explore.push(...part.items.map(item => [item]))
    else if (kind === 'ranking') rankings.push(part.items)
    else categories.push(part.items)
  }
  if (aggregate) return [[...explore.flat(), ...rankings.flat(), ...categories.flat()].slice(0, 3)]
  return [...explore, ...categories.slice(0, 2), ...rankings]
}

export async function previewRow(
  src: LoadedSource, sourceId: number, choices: CategoryItem[], signal: AbortSignal, fresh: boolean,
) {
  let lastError: unknown
  for (const item of choices.slice(0, 3)) {
    throwIfAborted(signal)
    try {
      const batch = await measure('漫画', sourceId, '分区', () => within(signal, 12000, active =>
        readBatch(src, item, 1, active, undefined, fresh && item.partIndex == null)))
      const unique = new Map<string, ListedComic>()
      for (const comic of batch.items) {
        if (!unique.has(String(comic.id))) unique.set(String(comic.id), comic)
        if (unique.size === 6) break
      }
      if (unique.size) return { item, items: [...unique.values()] }
    } catch (error) { lastError = error }
  }
  if (lastError) throw lastError
  return null
}
