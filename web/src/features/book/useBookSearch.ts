import { mediaPages } from '@/lib/mediaPages'
import { measure, within, problem } from '@/lib/mediaRuntime'
import { runSources } from '@/lib/mediaTasks'
import { computed, ref, watch } from 'vue'
import { isAbortError } from '@/lib/abort'
import { search as searchBooks, type BookItem } from './source'
import { chooseSearchSources, loadSearchLevels } from '@/lib/sourceSearch'
import type { BookNavigation } from './useBookNavigation'
import type { BookSources } from './useBookSources'
import type { BookCategories } from './useBookCategories'

// 搜索、跨书源聚合与结果筛选。保留分批拉取和失效请求的序号校验。
export function useBookSearch(nav: BookNavigation, registry: BookSources, catalog: BookCategories) {
  const { stage, err, searchScope } = nav
  const { sources, srcIndex, levels, sourceName, fillMissingCovers } = registry
  const { resetCategory } = catalog

  const searchPool=mediaPages<BookItem & {srcIndex:number}>(x=>JSON.stringify([x.srcIndex,x.url]))

  const searchedScope = ref('')

  const q = ref('')

  const searching = ref(false)
  const searchIssues = ref<string[]>([])

  const results = ref<(BookItem & { srcIndex: number })[]>([])

  const searchPage = ref(1)
  const searchHasNext = ref(false)

  /**
   * 搜索。默认所有书源一起搜——不少书源压根没实现 search，或者搜索规则是 JS，
   * 只试一个源的话经常什么都搜不到。分批并发，失败或没结果的源直接跳过。
   */
  const resultQuery = ref('')
  function repeatSearch() {
    if (!resultQuery.value.trim()) return
    q.value = resultQuery.value.trim()
    void search(1, excludedSource.value)
  }

  let searchSeq = 0
  let lastSearchScope = ''

  const excludedSource = ref(-1)
  async function search(page = 1, exclude = -1) {
    const kw = q.value.trim()
    if (!kw || !sources.value.length) return
    const seq = ++searchSeq
    const signal = searchScope.next()
    searching.value = true
    searchIssues.value = []
    if (page === 1) {
      excludedSource.value = exclude
      resultQuery.value = kw
      searchPage.value = 1
      searchHasNext.value = false
      resultSrcFilter.value = -1
      stage.value = 'results'
      err.value = ''
      results.value = []
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    try {
      const latest = await loadSearchLevels('read', signal)
      if (seq !== searchSeq || signal.aborted) return
      levels.value = latest
      const selected = sources.value[srcIndex.value]?.sourceId
      const targets = chooseSearchSources(sources.value, s => s.sourceId, latest, selected, {
        exclude: sources.value[excludedSource.value]?.sourceId,
      })
      searchedScope.value = targets.length === 1 ? sourceName(sources.value.indexOf(targets[0])) : '普通书源'
      const signature = JSON.stringify(targets.map(s => s.sourceId))
      if (page > 1 && signature !== lastSearchScope) { void search(1, excludedSource.value); return }
      lastSearchScope = signature
      if (!targets.length) {
        searchHasNext.value = false
        err.value = '没有可参与搜索的普通书源。'
        return
      }
      const {items:list,more}=await searchPool(page,signal,async batchNo=>{
      const list: (BookItem & { srcIndex: number })[] = []
      await runSources(targets, signal, async src => {
        try {
          return await measure('小说', src.sourceId ?? 0, '搜索',
            () => within(signal, 15000, active => searchBooks(src, kw, batchNo, { signal: active })),
            items => items.length > 0)
        } catch (error) {
          if (!signal.aborted && seq === searchSeq && !isAbortError(error)) {
            const reason = problem(error)
            searchIssues.value.push(sourceName(sources.value.indexOf(src)) + ' · ' +
              (reason === '访问被拒' ? '源站限制访问' : reason))
          }
          throw error
        }
      }, (books, src) => {
        const idx = sources.value.indexOf(src)
        for (const item of books) if (item.name) list.push({ ...item, srcIndex: idx })
      })
        return {items:list,more:list.length>0}
      })
      if (seq !== searchSeq || signal.aborted) return

      // 翻过头了：结果留着，只是不再给下一页
      if (!list.length && page > 1) {
        searchHasNext.value = false
        return
      }

      results.value = list
      searchPage.value = page
      searchHasNext.value = more
      if (stage.value === 'results') {
        err.value = list.length ? '' : searchIssues.value.length === targets.length
          ? '暂时无法搜索，请稍后重试或切换书源'
          : searchIssues.value.length ? '可用书源中没有匹配的书籍' : '这些书源都没搜到相关内容'
      }
    } catch (error) {
      if (seq === searchSeq && !signal.aborted && !isAbortError(error)) err.value = '搜索失败，请重试：' + (error instanceof Error ? error.message : String(error))
    } finally {
      if (seq === searchSeq) searching.value = false
    }
  }

  function gotoSearchPage(page: number) {
    search(page, excludedSource.value)
    window.scrollTo({ top: 0, behavior: 'smooth' })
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

  function workKey(b:BookItem) {
    return JSON.stringify([b.name.trim(),b.author?.trim()||''])
  }
  const grouped=ref(true)

  const resultItems = computed(() => {
    let list: (BookItem & { srcIndex: number })[] = results.value
    if (resultSrcFilter.value !== -1) {
      list = list.filter((b) => b.srcIndex === resultSrcFilter.value)
    } else if(grouped.value) {
      const seen=new Set<string>()
      list=list.filter(b=>{const k=workKey(b);if(!b.author)return true;if(seen.has(k))return false;seen.add(k);return true})
    }
    return resultSort.value === 'name' ? [...list].sort((a, b) => a.name.localeCompare(b.name, 'zh')) : list
  })

  // 缺封面的书可能要逐本请求详情。只为当前展示的版本补图，切换筛选或离开结果页时取消。
  watch([() => stage.value, searching, results, resultSrcFilter, grouped], (_, __, onCleanup) => {
    if (stage.value !== 'results' || searching.value || !resultItems.value.length) return
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    void fillMissingCovers(resultItems.value, controller.signal)
  })

  /** 清除搜索筛选，回到原来的首页内容 */
  function clearResults() {
    searchScope.abort()
    invalidateSearch()
    resetCategory()
    stage.value = 'home'
    q.value = ''
    results.value = []
    err.value = ''
    resultSrcFilter.value = -1
    resultSort.value = 'default'
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function invalidateSearch() {
    searchSeq += 1
    searching.value = false
  }

  return {
    q, results, searchedScope, searching, searchIssues, searchPage, searchHasNext, resultQuery,
    repeatSearch, search, gotoSearchPage, resultSort, SORT_OPTIONS, resultSrcFilter,
    searchSourceIdxs, grouped, resultItems, excludedSource, clearResults, workKey,
    invalidateSearch,
  }
}

export type BookSearch = ReturnType<typeof useBookSearch>
