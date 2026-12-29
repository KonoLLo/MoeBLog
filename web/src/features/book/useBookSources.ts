import { within } from '@/lib/mediaRuntime'
import { computed, nextTick, ref, watch, type ObjectDirective } from 'vue'
import { api } from '@/lib/api'
import { onAbort } from '@/lib/abort'
import { observeVisibleOnce } from '@/lib/observeVisibleOnce'
import { bookLoadFailure, doNotRetryBookLoad } from './bookLoadStatus'
import { cached, TTL } from '@/lib/sessionCache'
import { shencouCover } from './source/shencouCover'
import { bookInfo as loadBookInfo, sourceMediaKind, type BookItem, type BookSource } from './source'
import { sourceLabel, type SourceLevels } from '@/lib/sourceSearch'
import { canSearchBook } from './source/search'
import { bookSourceFromRow, type SourceRow } from './source/fromRow'

// 书源列表、选中项、分级和列表缺失封面的补全。
export function useBookSources() {
  const sources = ref<BookSource[]>([])
  /** -1 表示不限定书源，全部一起搜 */
  const srcIndex = ref(-1)
  const levels = ref<SourceLevels>(new Map())

  const curSource = computed(() => sources.value[srcIndex.value])

  const sourceOptions = computed(() =>
    sources.value.length
      ? [
          { value: -1, label: '全部书源（搜索普通源）' },
          ...sources.value.map((s, i) => ({
            value: i,
            browseOnly: !canSearchBook(s) || levels.value.get(s.sourceId ?? 0) === true,
            label: sourceLabel(s.bookSourceName || s.name || `书源 ${i + 1}`, levels.value.get(s.sourceId ?? 0)),
          })),
        ]
      : [],
  )

  /** 书源名：结果卡片右上角标出处 */
  function sourceName(idx: number) {
    const s = sources.value[idx]
    return s?.bookSourceName || s?.name || ''
  }

  let skipPick = false

  function selectSource(index: number) {
    if (srcIndex.value === index) return
    skipPick = true
    srcIndex.value = index
  }

  function onSourceChange(pick: () => void) {
    watch(srcIndex, () => {
      if (skipPick) {
        skipPick = false
        return
      }
      pick()
    })
  }

  /** 小说书源列表走会话缓存，切页回来不再重复请求和解析 */
  function loadSourceList(signal?: AbortSignal) {
    return cached<BookSource[]>(
      'book:sources:v3',
      TTL.sources,
      async (runSignal) => {
        const d = await api<{ sources: SourceRow[] }>('/api/read/sources?v=2', { signal: runSignal })
        return (d.sources || []).map(s => bookSourceFromRow(s)).filter(s => sourceMediaKind(s) !== 'audio')
      },
      signal,
      (list) => list.length > 0,
    )
  }

  // 缺图时可能需要逐本代理请求详情。让搜索、分类页只为接近视口的卡片补图。
  const cards = new WeakMap<BookItem, Element>()
  const coverCard: ObjectDirective<Element, BookItem> = {
    mounted(el, { value }) { cards.set(value, el) },
    updated(el, { value, oldValue }) {
      if (oldValue && oldValue !== value) cards.delete(oldValue)
      cards.set(value, el)
    },
    beforeUnmount(_, { value }) { cards.delete(value) },
  }

  async function fillMissingCovers(items: (BookItem & { srcIndex: number })[], signal: AbortSignal) {
    const missing = items.filter((b) => {
      if (b.staticListOnly || b.cover || !/^https?:\/\//i.test(b.url) || shencouCover(b.url)) return false
      const src = sources.value[b.srcIndex]
      return !!src?.ruleBookInfo?.coverUrl && !src.ruleExplore?.coverUrl && !src.ruleSearch?.coverUrl
    })
    if (!missing.length) return
    await nextTick()
    if (signal.aborted) return
    const blocked = new Set<number>()
    const queue: typeof missing = []
    let running = 0
    async function worker() {
      running++
      while (queue.length && !signal.aborted) {
        const b = queue.shift()!
        const src = sources.value[b.srcIndex]
        if (!src || b.cover || blocked.has(b.srcIndex)) continue
        try {
          const info = await within(signal, 12000, (active) => loadBookInfo(src, b.url, { signal: active }))
          if (signal.aborted || !info?.cover) continue
          b.cover = info.cover
        } catch (e) {
          if (doNotRetryBookLoad(bookLoadFailure(e))) blocked.add(b.srcIndex)
        }
      }
      running--
    }
    const stops: Array<() => void> = []
    for (const book of missing) {
      const enqueue = () => {
        queue.push(book)
        if (running < 4) void worker()
      }
      const card = cards.get(book)
      if (card && typeof IntersectionObserver !== 'undefined') {
        stops.push(observeVisibleOnce(card, '240px', enqueue))
      } else enqueue()
    }
    if (stops.length) onAbort(signal, () => stops.forEach(stop => stop()))
  }

  return {
    sources, srcIndex, levels, curSource, sourceOptions, sourceName, selectSource,
    onSourceChange, loadSourceList, fillMissingCovers, coverCard,
  }
}

export type BookSources = ReturnType<typeof useBookSources>
