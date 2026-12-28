import { within } from '@/lib/mediaRuntime'
import { computed, ref, watch } from 'vue'
import { api } from '@/lib/api'
import { isAbortError } from '@/lib/abort'
import { cached, TTL } from '@/lib/sessionCache'
import { shencouCover } from '@/lib/shencouCover'
import { bookInfo as loadBookInfo, sourceMediaKind, type BookItem, type BookSource } from '@/lib/bookSource'
import { sourceLabel, type SourceLevels } from '@/lib/sourceSearch'

interface SourceRow {
  id: number
  name: string
  source_url?: string
  rule_json: string
  is_special?: number
}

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
        return (d.sources || []).map((s) => {
          let rule: Record<string, unknown> = {}
          try {
            rule = JSON.parse(s.rule_json) as Record<string, unknown>
          } catch {
            /* 规则损坏就当空规则 */
          }
          // The site's /top/lastupdate page returns the same data as allvisit.
          if(s.source_url==='https://www.sudugu.cc'&&typeof rule.exploreUrl==='string')
            rule.exploreUrl=rule.exploreUrl.replace('/top/lastupdate/{{page}}.html','/')
          if(s.source_url==='https://m.shencou.com'&&typeof rule.exploreUrl==='string')
            rule.exploreUrl=rule.exploreUrl.replaceAll('http://m.shencou.com/','https://m.shencou.com/')
          return {
            ...rule,
            bookSourceName: (rule.bookSourceName as string) || s.name,
            bookSourceUrl: String(rule.bookSourceUrl || s.source_url || ''),
            sourceId: s.id,
            isSpecial: s.is_special === 1,
          } as BookSource
        }).filter(s=>sourceMediaKind(s)!=='audio')
      },
      signal,
      (list) => list.length > 0,
    )
  }

  /** 列表页完全不提供封面字段时（例如台湾小说网），逐本进详情页按 ruleBookInfo.coverUrl 补封面 */
  async function fillMissingCovers(items: (BookItem & { srcIndex: number })[], signal: AbortSignal) {
    const queue = items.filter((b) => {
      if (b.staticListOnly || b.cover || !/^https?:\/\//i.test(b.url) || shencouCover(b.url)) return false
      const src = sources.value[b.srcIndex]
      return !!src?.ruleBookInfo?.coverUrl && !src.ruleExplore?.coverUrl && !src.ruleSearch?.coverUrl
    })
    if (!queue.length) return
    let next = 0
    const worker = async () => {
      while (next < queue.length) {
        if (signal.aborted) return
        const b = queue[next++]
        const src = sources.value[b.srcIndex]
        if (!src) continue
        try {
          const info = await within(signal, 12000, (active) => loadBookInfo(src, b.url, { signal: active }))
          if (signal.aborted || !info?.cover) continue
          b.cover = info.cover
        } catch (e) {
          if (isAbortError(e) || signal.aborted) return
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, () => worker()))
  }

  return {
    sources, srcIndex, levels, curSource, sourceOptions, sourceName, selectSource,
    onSourceChange, loadSourceList, fillMissingCovers,
  }
}

export type BookSources = ReturnType<typeof useBookSources>
