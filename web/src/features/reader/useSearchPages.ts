import { computed, ref, shallowRef, triggerRef, watch, type Ref } from 'vue'
import { throwIfAborted } from '@/lib/abort'
import { mediaPageBuffer, PAGE_SIZE } from '@/lib/mediaPages'
import { problem } from '@/lib/mediaRuntime'
import { runSources } from '@/lib/mediaTasks'
import { searchTitle } from './searchGroups'

interface SearchTarget<T> {
  id: number
  name: string
  load: (page: number) => Promise<{ items: T[]; more: boolean }>
}

export type SearchMode = 'new' | 'page' | 'retry'
export type SearchProgress = { round: number; completed: number; total: number; retry: boolean }

/** 每个源单独记页码。失败时暂停这个源，重试只补失败的那一页，始终向末尾追加。 */
export function useSearchPages<T>(key: (item: T) => string, stage: Readonly<Ref<string>>, title?: (item: T) => string) {
  const results = ref([]) as Ref<T[]>
  // 索引只收录本次搜索已经返回并去重的条目，不参与页长、补页和重试判断。
  const byTitle = shallowRef(new Map<string, T[]>())
  function index(item: T) {
    const name = title && searchTitle(title(item))
    if (!name) return
    const versions = byTitle.value.get(name)
    if (versions) versions.push(item)
    else byTitle.value.set(name, [item])
  }
  function namedResults(value: string): readonly T[] {
    const name = searchTitle(value)
    if (!name || !title) return []
    return byTitle.value.get(name) ?? results.value.filter(item => searchTitle(title(item)) === name)
  }
  const searchPage = ref(1)
  const multiSource = ref(false)
  const searchHasNext = ref(false)
  const canFillPage = computed(() => searchHasNext.value && results.value.length < PAGE_SIZE)
  const searchIssues = ref<string[]>([])
  const progress = ref<SearchProgress | null>(null)
  let buffer = mediaPageBuffer(key)
  const failures = new Map<number, string>()
  const cursors = new Map<number, { next: number; more: boolean; empty: number }>()
  // 进入详情时只等当前批次收尾。即使很快返回，也要等用户点击后才继续补页。
  let paused = false
  watch(() => stage.value, value => {
    if (value !== 'results') paused = true
  }, { flush: 'sync' })

  function reset() {
    buffer = mediaPageBuffer(key)
    byTitle.value = new Map()
    failures.clear()
    cursors.clear()
    results.value = []
    searchPage.value = 1
    multiSource.value = false
    searchHasNext.value = false
    searchIssues.value = []
    progress.value = null
  }

  async function read(page: number, signal: AbortSignal, targets: SearchTarget<T>[], mode: SearchMode) {
    throwIfAborted(signal)
    multiSource.value = targets.length > 1
    paused = stage.value !== 'results'
    // 重试只发一个上游页。恢复的源还有数据时，先补足展示页，不能跳过这部分结果。
    if (page > searchPage.value && canFillPage.value) page = searchPage.value
    const active = buffer
    const retry = mode === 'retry'
    for (const { id } of targets) {
      if (!cursors.has(id)) cursors.set(id, { next: 1, more: true, empty: 0 })
    }
    const available = ({ id }: SearchTarget<T>) => cursors.get(id)!.more && !failures.has(id)
    function publish() {
      const batch = active.read(page, targets.some(available))
      searchHasNext.value = batch.more
      // 翻过头时保留上一页。缓存里已有的溢出项无需等本轮请求。
      if (!batch.items.length) return
      if (searchPage.value !== page || results.value.length !== batch.items.length) {
        results.value = batch.items
        searchPage.value = page
      }
    }
    publish()
    let round = 0
    while (retry || active.length < page * PAGE_SIZE) {
      const batch = targets.filter(retry ? src => failures.has(src.id) : available)
      if (!batch.length) break
      progress.value = { round: ++round, completed: 0, total: batch.length, retry }
      await runSources(batch, signal, async src => {
        const cursor = cursors.get(src.id)!
        try {
          const value = await src.load(cursor.next)
          if (signal.aborted || active !== buffer) return
          cursor.next++
          const added = active.append(value.items, index)
          if (added) triggerRef(byTitle)
          cursor.empty = added ? 0 : cursor.empty + 1
          cursor.more = value.more && cursor.empty < 2
          failures.delete(src.id)
        } catch (error) {
          // 只有整轮取消才静默退出。源内部的 AbortError 也要暂停，避免不断重取同一页。
          if (signal.aborted || active !== buffer) return
          const reason = problem(error)
          failures.set(src.id, src.name + ' · ' + (reason === '访问被拒' ? '源站限制访问' : reason))
        } finally {
          if (!signal.aborted && active === buffer) {
            searchIssues.value = [...failures.values()]
            progress.value!.completed++
            publish()
          }
        }
      })
      throwIfAborted(signal)
      if (active !== buffer || retry || paused || stage.value !== 'results') break
    }
  }

  return { results, namedResults, multiSource, searchPage, searchHasNext, canFillPage, searchIssues, progress, reset, read }
}
