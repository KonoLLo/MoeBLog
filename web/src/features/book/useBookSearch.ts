import { useSearchPages, type SearchMode } from '@/features/reader/useSearchPages'
import { groupResults, searchAuthor } from '@/features/reader/searchGroups'
import { measure, within } from '@/lib/mediaRuntime'
import { computed, ref, watch } from 'vue'
import { isAbortError } from '@/lib/abort'
import { search as searchBooks, type BookItem } from './source'
import { canSearchBook, hasSearchPagination } from './source/search'
import { chooseSearchSources, loadSearchLevels } from '@/lib/sourceSearch'
import type { BookNavigation } from './useBookNavigation'
import type { BookSources } from './useBookSources'
import type { BookCategories } from './useBookCategories'

// 搜索、跨书源聚合与结果筛选。保留分批拉取和失效请求的序号校验。
export function useBookSearch(nav: BookNavigation, registry: BookSources, catalog: BookCategories) {
  const { stage, err, searchScope } = nav
  const { sources, srcIndex, levels, sourceName, fillMissingCovers } = registry
  const { resetCategory } = catalog

  const pool = useSearchPages<BookItem & { srcIndex: number }>(x => JSON.stringify([x.srcIndex, x.url]), stage, b => b.name)
  const { results, searchPage, searchHasNext, searchIssues, progress } = pool

  const searchedScope = ref('')

  const q = ref('')

  const searching = ref(false)
  const searchNotice = ref('')
  const resultQuery = ref('')
  function repeatSearch() {
    if (!resultQuery.value.trim()) return
    q.value = resultQuery.value.trim()
    void search(1, excludedSource.value)
  }

  let searchSeq = 0
  let lastSearchScope = ''

  const excludedSource = ref(-1)
  async function search(page = 1, exclude = -1, mode: SearchMode = page === 1 ? 'new' : 'page') {
    const kw = q.value.trim()
    if (!kw || !sources.value.length) return
    // 在等待分级清单时，用户仍可从上一页打开详情，详情会临时切换当前书源。
    const selected = sources.value[srcIndex.value]?.sourceId
    const seq = ++searchSeq
    const signal = searchScope.next()
    searching.value = true
    progress.value = null
    searchNotice.value = ''
    if (mode === 'new') {
      pool.reset()
      searchedScope.value = ''
      excludedSource.value = exclude
      resultQuery.value = kw
      resultSrcFilter.value = -1
      stage.value = 'results'
      err.value = ''
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    try {
      const latest = await loadSearchLevels('read', signal)
      if (seq !== searchSeq || signal.aborted) return
      levels.value = latest
      const targets = chooseSearchSources(sources.value.filter(canSearchBook), s => s.sourceId, latest, selected, {
        exclude: sources.value[excludedSource.value]?.sourceId,
      })
      const signature = JSON.stringify([kw, targets.map(s => s.sourceId)])
      if (mode !== 'new' && signature !== lastSearchScope) {
        if (mode === 'retry') {
          searchNotice.value = '书源范围已变化，请重新搜索。'
          return
        }
        pool.reset()
        resultSrcFilter.value = -1
        page = 1
      }
      searchedScope.value = targets.length === 1 ? sourceName(sources.value.indexOf(targets[0])) : '普通书源'
      lastSearchScope = signature
      if (!targets.length) {
        searchHasNext.value = false
        if (stage.value === 'results') err.value = '没有可参与搜索的普通书源。'
        return
      }
      await pool.read(page, signal, targets.map(src => {
        const idx = sources.value.indexOf(src)
        return {
          id: src.sourceId!,
          name: sourceName(idx) || '书源 ' + (idx + 1),
          async load(batchNo: number) {
            const books = await measure('小说', src.sourceId!, '搜索',
              () => within(signal, 15000, active => searchBooks(src, kw, batchNo, { signal: active })),
              items => items.length > 0)
            const items = books.filter(b => b.name).map(b => ({ ...b, srcIndex: idx }))
            return { items, more: !!items.length && hasSearchPagination(src) }
          },
        }
      }), mode)
      if (seq !== searchSeq || signal.aborted) return

      if (stage.value === 'results') {
        err.value = results.value.length ? '' : searchIssues.value.length === targets.length
          ? '暂时无法搜索，请稍后重试或切换书源'
          : searchIssues.value.length ? '可用书源中没有匹配的书籍' : '这些书源都没搜到相关内容'
      }
    } catch (error) {
      if (seq === searchSeq && !signal.aborted && stage.value === 'results' && !isAbortError(error)) {
        searchNotice.value = '暂时无法搜索，请稍后重试。'
      }
    } finally {
      if (seq === searchSeq) searching.value = false
    }
  }

  function gotoSearchPage(page: number) {
    void search(page, excludedSource.value, 'page')
    if (page !== searchPage.value) window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function retryFailed() {
    if (!searching.value && searchIssues.value.length) return search(searchPage.value, excludedSource.value, 'retry')
  }

  /* ---------- 搜索结果页 ---------- */

  const resultSort = ref<'default' | 'name'>('default')
  const SORT_OPTIONS = [
    { value: 'default', label: '默认排序' },
    { value: 'name', label: '按书名' },
  ]

  /** 搜索结果按书源过滤 */
  const resultSrcFilter = ref(-1)
  const searchSourceIdxs = computed(() => {
    const seen = new Set<number>()
    for (const b of results.value) seen.add(b.srcIndex)
    return [...seen]
  })

  // 只在已经按书名分出的候选组内比较，详情快捷换源和搜索卡片使用一致的标准。
  function editionKey(b:BookItem) {
    return JSON.stringify([searchAuthor(b.author), b.mediaKind ?? 'text'])
  }
  const grouped = ref(true)
  const resultGroups = computed(() => {
    const all = resultSrcFilter.value === -1
    const list = all ? results.value : results.value.filter(b => b.srcIndex === resultSrcFilter.value)
    const rows = groupResults(list, {
      enabled: all && grouped.value, namedResults: pool.namedResults,
      title: b => b.name, source: b => b.srcIndex,
      edition: editionKey,
    })
    return resultSort.value === 'name' ? rows.sort((a, b) => a.item.name.localeCompare(b.item.name, 'zh')) : rows
  })
  const resultItems = computed(() => resultGroups.value.map(row => row.item))

  // 缺封面的书可能要逐本请求详情。只为当前展示的版本补图，切换筛选或离开结果页时取消。
  watch([() => stage.value, searching, results, resultSrcFilter, grouped], (_, __, onCleanup) => {
    if (stage.value !== 'results' || searching.value || !resultItems.value.length) return
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    void fillMissingCovers(resultItems.value, controller.signal)
  })

  /** 清除搜索筛选，回到原来的首页内容 */
  function clearResults() {
    invalidateSearch()
    resetCategory()
    stage.value = 'home'
    q.value = ''
    pool.reset()
    err.value = ''
    resultSrcFilter.value = -1
    resultSort.value = 'default'
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function invalidateSearch() {
    searchScope.abort()
    searchSeq += 1
    searching.value = false
  }

  return {
    q, results, searchedScope, searching, searchIssues, progress, searchNotice, retryFailed, searchPage, searchHasNext, resultQuery,
    repeatSearch, search, gotoSearchPage, resultSort, SORT_OPTIONS, resultSrcFilter,
    searchSourceIdxs, grouped, resultGroups, resultItems, namedResults: pool.namedResults, multiSource: pool.multiSource, excludedSource, clearResults, editionKey,
    invalidateSearch, canFillPage: pool.canFillPage,
  }
}

export type BookSearch = ReturnType<typeof useBookSearch>
