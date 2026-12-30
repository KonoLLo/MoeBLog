import { computed, onBeforeUnmount, reactive, ref, shallowRef, triggerRef, watch } from 'vue'
import { isAbortError, RequestScope } from '@/lib/abort'
import type { SourceLevels } from '@/lib/sourceSearch'
import { aggregateSearch, loadVideoSearchScope, type VideoSearchIssue } from './videoSearch'
import { filterResults, resultOptions, type RawVideoItem, type ResultFilters } from './videoResults'
import { readKeywords, updateKeywords } from './videoKeywords'

export function useVideoResults(onScope?: (levels: SourceLevels) => void) {
  const scope = new RequestScope()
  const keywords = ref(readKeywords())
  const keyword = ref('')
  const running = ref(false)
  const searchError = ref('')
  const remaining = ref(0)
  const issues = shallowRef<VideoSearchIssue[]>([])
  const failures = computed(() => issues.value.filter(i => i.reason !== 'empty'))
  const raw = shallowRef<RawVideoItem[]>([])
  const resultPage = ref(1)
  const filters = reactive<ResultFilters>({ year: '', category: '', site: '', merge: true })
  const options = computed(() => resultOptions(raw.value))
  const results = computed(() => filterResults(raw.value, keyword.value, filters))
  const searching = computed(() => running.value && !raw.value.length)
  let scopeKey = ''

  watch(filters, () => { resultPage.value = 1 })
  function clearFilters() {
    filters.year = filters.category = filters.site = ''
    resultPage.value = 1
  }
  function removeKeyword(word: string) {
    keywords.value = updateKeywords(keywords.value, word, true)
  }

  async function runSearch(query: string, retryIds?: number[]) {
    if (!query || (retryIds && (!retryIds.length || running.value))) return
    const signal = scope.next()
    running.value = true
    searchError.value = ''
    remaining.value = 0
    function reset() {
      clearFilters()
      raw.value = []
      issues.value = []
    }
    if (!retryIds) {
      keyword.value = query
      keywords.value = updateKeywords(keywords.value, query)
      reset()
    }
    try {
      const { ids, version, levels } = await loadVideoSearchScope(signal)
      if (signal.aborted) return
      onScope?.(levels)
      const key = JSON.stringify([version, ids])
      // 配置变化时旧结果可能指向已停用或已更换的站点，重新按当前范围检索。
      const retry = !!retryIds && key === scopeKey
      if (retryIds && !retry) reset()
      scopeKey = key
      if (!ids.length) {
        searchError.value = levels.size ? '没有可参与搜索的普通视频源。' : '还没有启用任何采集站，去后台「视频源」里添加'
        return
      }
      const targets = retry ? ids.filter(id => retryIds.includes(id)) : ids
      const keep = raw.value.filter(row => !targets.includes(row.siteId))
      const keepIssues = issues.value.filter(row => !targets.includes(row.siteId))
      remaining.value = targets.length
      await aggregateSearch(query, targets, undefined, signal, {
        version, retry,
        onRows(rows, done, total) {
          if (signal.aborted) return
          raw.value = keep.concat(rows)
          remaining.value = Math.max(0, total - done)
        },
        onIssues(list) {
          if (!signal.aborted) issues.value = keepIssues.concat(list)
        },
      })
    } catch (e) {
      if (!signal.aborted && !isAbortError(e)) searchError.value = e instanceof Error ? e.message : '搜索失败'
    } finally {
      if (!signal.aborted) {
        remaining.value = 0
        running.value = false
      }
    }
  }
  // 部分站点只在详情中提供海报。复用已打开的详情，同一次搜索的后续批次也沿用它。
  function rememberPoster(siteId: number, vodId: string, url: string) {
    const row = raw.value.find(item => item.siteId === siteId && item.vodId === vodId)
    if (row && row.pic !== url) {
      row.pic = url
      triggerRef(raw)
    }
  }
  function retrySearch(one?: VideoSearchIssue) {
    return runSearch(keyword.value, one ? [one.siteId] : failures.value.map(i => i.siteId))
  }
  function abortSearch() {
    scope.abort()
    running.value = false
    remaining.value = 0
  }
  onBeforeUnmount(abortSearch)
  return {
    keywords, keyword, removeKeyword, running, searching, searchError, remaining, failures, issues,
    resultPage, filters, options, results, clearFilters, runSearch, retrySearch, abortSearch, rememberPoster,
  }
}
