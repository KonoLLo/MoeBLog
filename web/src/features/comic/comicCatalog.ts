import { callSource, type Comic, type LoadedSource } from './comicWorker'
import { exploreTarget } from './comicExploreTarget'
import { runSources } from '@/lib/mediaTasks'
import { measure, within } from '@/lib/mediaRuntime'
import { raceAbort, throwIfAborted } from '@/lib/abort'
import { featuredOrder } from '@/features/reader/discoveryRows'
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

function groupExplore(parts: (CategoryPart | undefined)[]) {
  const groups: CategoryPart[] = []
  for (const part of parts) {
    if (!part) continue
    const previous = groups.at(-1)
    if (previous && previous.items[0].partIndex == null && part.items[0].partIndex == null) {
      previous.items.push(...part.items)
    } else groups.push({ name: part.name, items: [...part.items] })
  }
  return groups
}

type CatalogEvents = {
  publish: (catalog: Catalog, preview: boolean) => void
  problem: (source: string, error: unknown) => void
  blocked: Set<string>
  feeds: WeakMap<CategoryItem, Feed | null>
  preparing: Map<string, Promise<unknown>>
}

function describe(item: CategoryItem) {
  return {
    title: item.kind === 'ranking' ? item.category + ' · ' + item.label : item.label,
    ranked: item.kind === 'ranking',
  }
}

async function readCatalog(src: LoadedSource, signal: AbortSignal, fresh: boolean, events: CatalogEvents) {
  const problem = (error: unknown) => events.problem(src.key, error)
  let categories: { title: string; parts: CategoryPart[] } | undefined
  const parts: (CategoryPart | undefined)[] = []
  function publish(preview = false) {
    throwIfAborted(signal)
    const groups = [...groupExplore(parts), ...(categories?.parts ?? [])]
    if (groups.length) events.publish({ src, title: categories?.title ?? '', parts: groups }, preview)
  }
  const multipart: ExplorePage[] = []
  function entry(page: ExplorePage): CategoryItem {
    return { kind: 'explore', label: page.title, category: page.title, param: String(page.index) }
  }
  await Promise.all([
    callSource<{ title: string; parts: CategoryPart[]; failure?: string }>(
      src.key, '__categoryParts', [], undefined, signal, { fresh },
    ).then(result => {
      categories = result
      if (result?.failure) problem(result.failure)
      publish()
    }, problem),
    callSource<ExplorePage[]>(src.key, '__explorePages', [], undefined, signal, { fresh }).then(pages => {
      for (const page of pages) {
        if (['multiPartPage', 'singlePageWithMultiPart'].includes(page.type)) multipart.push(page)
        else parts[page.index] = { name: '探索', items: [entry(page)] }
      }
      publish()
    }, problem),
  ])
  // 已知标题优先级更高的探索页先入队，其余情况让静态分类先发出实际取数请求。
  const firstPage = multipart[0] && entry(multipart[0])
  const declared = [...parts.flatMap(part => part?.items ?? []), ...(categories?.parts.flatMap(part => part.items) ?? [])]
  const first = firstPage && featuredOrder([...declared, firstPage], describe).regular[0]
  const exploreFirst = first && first.entry === firstPage && first.priority > 0
  if (!exploreFirst) publish(true)

  // Worker 按源串行执行。逐页提交，避免整批探索排在用户刚选的分类前面。
  for (const page of multipart) {
    // 仅等待默认选项，分类结果和多分区响应独立发布。
    await events.preparing.get(src.key)?.catch(() => {})
    throwIfAborted(signal)
    let data: Feed | null = null
    if (!events.blocked.has(src.key)) {
      try {
        const request = within(signal, 12000, active =>
          callSource<Feed>(src.key, '__loadExplore', [page.index, 1], undefined, active, { fresh }))
        if (exploreFirst && page === multipart[0]) publish(true)
        data = await request
      } catch (error) {
        throwIfAborted(signal)
        problem(error)
      }
    }
    const items = data?.parts?.flatMap((part, partIndex) => {
      if (!part?.comics?.some(c => c?.id != null)) return []
      const target = exploreTarget(part.viewMore)
      return [{ ...entry(page), label: part.title || page.title, partIndex, ...(target ? { moreTarget: target } : {}) }]
    })
    // 空页和失败页保留手动入口，不为自动预览重发同一请求。
    const group = items?.length ? { name: page.title, items } : { name: '探索', items: [entry(page)] }
    for (const item of group.items) events.feeds.set(item, data)
    parts[page.index] = group
    publish(true)
  }
}

export async function readBatch(
  src: LoadedSource, item: CategoryItem, page: number, signal: AbortSignal, filters?: string[], fresh = false,
) {
  const [method, args] = categoryRequest(item, page, filters)
  const data = await callSource<Feed>(src.key, method, args, undefined, signal, { fresh })
  return listBatch(src, item, page, data)
}

function listBatch(src: LoadedSource, item: CategoryItem, page: number, data?: Feed | null) {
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

async function previewRow(
  src: LoadedSource, sourceId: number, item: CategoryItem, signal: AbortSignal, fresh: boolean, events: CatalogEvents,
) {
  const batch = events.feeds.has(item) ? listBatch(src, item, 1, events.feeds.get(item))
    : await measure('漫画', sourceId, '分区', () => within(signal, 12000, async active => {
      let filters: string[] | undefined
      if (!item.kind) {
        // 与点进分类时使用相同的默认选项和页面缓存键，避免重复执行动态筛选和首页请求。
        const options = callSource<{ value: string }[]>(src.key, '__categoryOptions', [item.category, item.param], undefined, active, { fresh })
        events.preparing.set(src.key, options)
        try { filters = (await options).map(option => option.value) }
        finally { events.preparing.delete(src.key) }
        if (events.blocked.has(src.key)) return { items: [], more: false }
      }
      return readBatch(src, item, 1, active, filters, fresh)
    }))
  const unique = new Map<string, ListedComic>()
  for (const comic of batch.items) {
    if (!unique.has(String(comic.id))) unique.set(String(comic.id), comic)
    if (unique.size === 6) break
  }
  return unique.size ? { item, items: [...unique.values()] } : null
}

interface DiscoveryOptions {
  sources: () => LoadedSource[]
  remaining?: Promise<void>
  sourceIds: Map<string, number>
  signal: AbortSignal
  fresh: boolean
  publishCatalogs: (catalogs: Catalog[]) => void
  publishRows: (rows: SectionRow[]) => void
}

// 目录随各源返回，所有源共用两个精选位置和最多六次尝试。
export async function discoverComics(options: DiscoveryOptions) {
  const { sources, remaining, sourceIds, signal, fresh, publishCatalogs, publishRows } = options
  const catalogs = new Map<string, Catalog>()
  const candidates = new Map<string, Catalog>()
  const feeds: CatalogEvents['feeds'] = new WeakMap()
  const requested = new Set<string>()
  const active = new Map<string, Promise<void>>()
  const rows: SectionRow[] = []
  const seen = new Set<string>()
  const blocked = new Set<string>()
  let limit = 6
  let complete = false
  let failed = false
  let verification = false
  function problem(source: string, error: unknown) {
    failed = true
    const message = String(error)
    if (message.includes('浏览器验证')) verification = true
    if (/浏览器验证|\b429\b|限流/.test(message)) blocked.add(source)
  }

  function fill() {
    if (signal.aborted || rows.length + active.size >= 2 || requested.size >= limit) return
    const jobs = [...candidates.values()].flatMap(({ src, parts }) => parts.flatMap(part => part.items.map(item => ({
      src, item, ...describe(item),
      key: JSON.stringify([src.key, ...categoryRequest(item, 1), item.partIndex]),
    }))))
    const { regular, charts } = featuredOrder(jobs.filter(job => !requested.has(job.key)), job => job)
    // 同源只能串行执行。另一源就绪时仍有空位，先返回的结果可以立即展示。
    const ordered = rows.some(row => !row.ranked) ? [...charts, ...regular] : [...regular, ...charts]
    for (const { entry: { src, item, title, key }, ranked } of ordered) {
      if (requested.size >= limit || rows.length + active.size >= 2) break
      if (active.has(src.key) || requested.has(key) || (blocked.has(src.key) && !feeds.get(item))) continue
      if (!complete && rows.some(row => row.src.key === src.key) && !feeds.has(item)) continue
      requested.add(key)
      const attempt = requested.size
      const rowKey = JSON.stringify([src.key, attempt])
      const task = previewRow(src, sourceIds.get(src.key) ?? 0, item, signal, fresh, events).then(result => {
        if (!result || signal.aborted) return
        const signature = JSON.stringify([src.key, result.items.map(x => x.id)])
        if (seen.has(signature)) return
        seen.add(signature)
        // 沿用三轮选栏预算。首轮已有一栏时，后两轮各只补试一个候选。
        if (!rows.length) limit = 3 + Math.ceil(attempt / 2)
        rows.push({ ...result, title, ranked, key: rowKey, src, sourceName: src.name })
        publishRows([...rows])
      }, error => problem(src.key, error)).finally(() => {
        active.delete(src.key)
        fill()
      })
      active.set(src.key, task)
    }
  }
  const events: CatalogEvents = {
    feeds, problem, blocked, preparing: new Map(),
    publish(entry, preview) {
      catalogs.set(entry.src.key, entry)
      publishCatalogs(sources().flatMap(src => catalogs.get(src.key) ?? []))
      if (preview) {
        candidates.set(entry.src.key, entry)
        fill()
      }
    },
  }
  const load = (targets: LoadedSource[]) => runSources(targets, signal, src =>
    readCatalog(src, signal, fresh, events).catch(error => problem(src.key, error)))
  const initial = sources()
  const first = load(initial)
  if (remaining) {
    await raceAbort(remaining, signal)
    const started = new Set(initial.map(src => src.key))
    await load(sources().filter(src => !started.has(src.key)))
  }
  await first
  throwIfAborted(signal)
  complete = true
  fill()
  while (active.size) await Promise.all(active.values())
  throwIfAborted(signal)
  return { failed, verification, hasCatalog: catalogs.size > 0 }
}
