import { useSearchPages, type SearchMode } from '@/features/reader/useSearchPages'
import { groupResults, searchAuthor } from '@/features/reader/searchGroups'
import { comicLabels } from './comicShelfScan'
import { measure, within } from '@/lib/mediaRuntime'
import { computed, onBeforeUnmount, ref } from 'vue'
import { isAbortError, RequestScope } from '@/lib/abort'
import { callSource, type Comic } from './comicWorker'
import { validatePublicSearch, selectedPublicSearchValues } from './comicPublicSearch'
import { chooseSearchSources, loadSearchLevels } from '@/lib/sourceSearch'
import type { ComicNavigation } from './navigation'
import type { ComicSourcesModel } from './useComicSources'

export function comicAuthors(comic: Comic & { author?: string }) {
  const authors = [searchAuthor(comic.author), searchAuthor(comicLabels(comic).author)].filter(Boolean)
  if (Array.isArray(comic.tags)) {
    for (const tag of comic.tags) {
      if (typeof tag === 'string' && /^(?:作者|author)\s*[:：]/i.test(tag)) authors.push(searchAuthor(tag))
    }
  }
  return [...new Set(authors)].sort()
}

function comicEdition(comic: Comic & { subtitle?: string }) {
  const authors = comicAuthors(comic)
  // 部分源只在副标题里署名。没有明确作者时保留副标题差异，避免把不同版本合并。
  return JSON.stringify(authors.length ? authors : [searchAuthor(comic.subTitle || comic.subtitle)])
}

export function useComicSearch({ stage, err }: ComicNavigation, registry: ComicSourcesModel) {
  const { sources, sourceIds, sourceLoginHints, srcKey, levels, sourceName, searchDefaults, waitForSources } = registry
  const pool = useSearchPages<Comic & { sourceKey: string }>(x => JSON.stringify([x.sourceKey, x.id]), stage, c => c.title)
  const { results, searchPage, searchHasNext, searchIssues, progress } = pool
  const searchScope = new RequestScope()
  const searchedScope = ref('')
  const q = ref('')
  const searching = ref(false)
  const searchNotice = ref('')
  const searchMaxPage = ref(0)
  /* ---------- 搜索结果页 ---------- */

  const resultSort = ref<'default' | 'name'>('default')
  /** 搜索结果按书源过滤 */
  const resultSrcFilter = ref('')
  const searchSourceKeys = computed(() => {
    const seen = new Set<string>()
    for (const c of results.value) seen.add(c.sourceKey)
    return [...seen]
  })

  const grouped = ref(true)
  const resultGroups = computed(() => {
    const all = !resultSrcFilter.value
    const list = all ? results.value : results.value.filter(c => c.sourceKey === resultSrcFilter.value)
    const rows = groupResults(list, {
      enabled: all && grouped.value, namedResults: pool.namedResults,
      title: c => c.title, source: c => c.sourceKey, edition: comicEdition,
    })
    return resultSort.value === 'name'
      ? rows.sort(({ item: a }, { item: b }) => (a.title || a.id).localeCompare(b.title || b.id, 'zh'))
      : rows
  })
  const resultItems = computed(() => resultGroups.value.map(row => row.item))

  function cancelSearch() {
    searchScope.abort()
    searchSeq += 1
    searching.value = false
  }
  onBeforeUnmount(() => searchScope.abort())
  /** 清除搜索筛选，回到原来的首页内容 */
  function clearResults() {
    resetPublicSearch()
    cancelSearch()
    stage.value = 'home'
    q.value = ''
    pool.reset()
    err.value = ''
    resultSrcFilter.value = ''
    resultSort.value = 'default'
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  /** 公开搜索选项只用于当前选中的普通、免登录单源。 */
  const queryOverride = ref<{key:string; keyword:string; values:(string|null)[]}|null>(null)
  const searchOptionsOpen=ref(false)
  const searchDraft=ref<(string|null)[]>([])
  const singleSearchKey=ref('')
  const publicSearchGroups=computed(()=>{
    const key=srcKey.value, id=sourceIds.get(key)
    if(!key || singleSearchKey.value!==key || otherSources.value || id==null ||
       levels.value.get(id)!==false || sourceLoginHints.get(key)!==false) return []
    return sources.value.find(s=>s.key===key)?.publicSearchOptions??[]
  })
  const publicSearchDefaults=computed(()=>{
    const groups=publicSearchGroups.value, configured=searchDefaults.get(srcKey.value)??[]
    return Array.isArray(configured)?validatePublicSearch(groups,configured.length?configured:groups.map(g=>g.value)):null
  })
  function resetPublicSearch(){
    queryOverride.value=null
    searchOptionsOpen.value=false
    searchDraft.value=[]
    singleSearchKey.value=''
  }
  function submitSearch(){resetPublicSearch();void search(1)}
  function openSearchOptions(){
    const defaults=publicSearchDefaults.value
    if(!defaults||searching.value)return
    searchDraft.value=(queryOverride.value?.values??defaults).slice()
    searchOptionsOpen.value=true
  }
  function pickSearchChoice(index:number,value:string|null){
    const group=publicSearchGroups.value[index]
    if(!group||!searchOptionsOpen.value)return
    if(group.type==='multi-select'){
      const selected=selectedPublicSearchValues(group,searchDraft.value[index])
      const set=new Set(selected)
      if(set.has(value))set.delete(value);else set.add(value)
      searchDraft.value[index]=JSON.stringify(group.choices.filter(c=>set.has(c.value)).map(c=>c.value))
    }else searchDraft.value[index]=value
  }
  function applySearchOptions(){
    const values=publicSearchDefaults.value&&validatePublicSearch(publicSearchGroups.value,searchDraft.value)
    if(!values||!searchOptionsOpen.value||searching.value)return
    searchOptionsOpen.value=false
    queryOverride.value={key:srcKey.value,keyword:q.value.trim(),values}
    void search(1)
  }
  function cancelSearchOptions(){searchOptionsOpen.value=false;searchDraft.value=[]}

  let searchSeq = 0
  let lastSearchScope = ''
  const otherSources = ref(false)
  const comicBlocked = ref(false)

  async function search(page = 1, others = false, mode: SearchMode = page === 1 ? 'new' : 'page') {
    const kw = q.value.trim()
    if (!kw || !sources.value.length) return
    const seq = ++searchSeq
    const signal = searchScope.next()
    searching.value = true
    progress.value = null
    searchNotice.value = ''
    if (mode === 'new') {
      pool.reset()
      searchedScope.value = ''
      if(others) resetPublicSearch()
      cancelSearchOptions()
      otherSources.value = others
      comicBlocked.value = false
      searchMaxPage.value = 0
      resultSrcFilter.value = ''
      stage.value = 'results'
      err.value = ''
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    type SearchOut = { comics?: Comic[]; maxPage?: number | null }
    try {
      const latest = await loadSearchLevels('comic', signal)
      if (seq !== searchSeq || signal.aborted) return
      levels.value = latest
      const selected = sourceIds.get(srcKey.value)
      if (otherSources.value || selected == null || !latest.has(selected) ||
          latest.get(selected) || sources.value.find(s => s.key === srcKey.value)?.canSearch === false) await waitForSources()
      if (seq !== searchSeq || signal.aborted) return
      const targets = chooseSearchSources(sources.value.filter(s => s.canSearch !== false), s => sourceIds.get(s.key), latest, selected, {
        exclude: otherSources.value ? sourceIds.get('comicabc') : undefined,
      })
      singleSearchKey.value=targets.length===1&&targets[0].key===srcKey.value&&!others?srcKey.value:''
      const activeOverride=queryOverride.value
      const override=activeOverride&&activeOverride.key===singleSearchKey.value&&activeOverride.keyword===kw&&publicSearchDefaults.value
        ? validatePublicSearch(publicSearchGroups.value,activeOverride.values):null
      if(!override)queryOverride.value=null
      const filtersFor=(key:string)=>override&&key===singleSearchKey.value?override:searchDefaults.get(key)??[]
      const filters=new Map(targets.map(src=>[src.key,filtersFor(src.key).slice()]))
      const signature = JSON.stringify([kw,targets.map(s => [sourceIds.get(s.key),filters.get(s.key)])])
      if (mode !== 'new' && signature !== lastSearchScope) {
        if (mode === 'retry') {
          searchNotice.value = '书源或搜索选项已变化，请重新搜索。'
          return
        }
        pool.reset()
        comicBlocked.value = false
        resultSrcFilter.value = ''
        page = 1
      }
      searchedScope.value = targets.length === 1 ? sourceName(targets[0].key) : '普通书源'
      lastSearchScope = signature
      if (!targets.length) {
        searchHasNext.value = false
        if (stage.value === 'results') err.value = '没有可参与搜索的普通书源。'
        return
      }
      if (mode === 'retry') comicBlocked.value = false
      await pool.read(page, signal, targets.map(({ key }) => ({
        id: sourceIds.get(key)!,
        name: sourceName(key),
        async load(batchNo: number) {
          const value = await measure('漫画', sourceIds.get(key)!, '搜索',
            () => within(signal, 15000, active => callSource<SearchOut>(
              key, 'search', [kw, filters.get(key) ?? [], batchNo], undefined, active,
            )), r => !!r?.comics?.length).catch(error => {
              if (seq === searchSeq && !signal.aborted && key === 'comicabc' && srcKey.value === key &&
                  /浏览器验证|403/.test(String(error))) comicBlocked.value = true
              throw error
            })
          const items = (value?.comics ?? []).filter(item => item.id).map(item => ({ ...item, sourceKey: key }))
          return { items, more: !!items.length && (value?.maxPage == null || batchNo < value.maxPage) }
        },
      })), mode)
      if (seq !== searchSeq || signal.aborted) return

      if (stage.value === 'results') {
        err.value = results.value.length ? '' : comicBlocked.value ? '无限动漫要求浏览器验证，本站未取得搜索结果'
          : searchIssues.value.length === targets.length ? '暂时无法搜索，请稍后重试或切换书源'
          : searchIssues.value.length ? '可用漫画源中没有匹配的漫画' : '这些书源都没搜到相关内容'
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
    void search(page, otherSources.value, 'page')
    if (page !== searchPage.value) window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function retryFailed() {
    if (!searching.value && searchIssues.value.length) return search(searchPage.value, otherSources.value, 'retry')
  }

  return {
    results, namedResults: pool.namedResults, multiSource: pool.multiSource, grouped, resultGroups,
    q, resetPublicSearch, cancelSearch, submitSearch, clearResults,
    searchedScope, searching, searchIssues, progress, searchNotice, retryFailed, searchPage, searchMaxPage, searchHasNext, resultSort,
    resultSrcFilter, searchSourceKeys, resultItems, searchOptionsOpen, searchDraft, publicSearchGroups,
    publicSearchDefaults, openSearchOptions, pickSearchChoice, applySearchOptions, cancelSearchOptions,
    comicBlocked, search, gotoSearchPage, canFillPage: pool.canFillPage,
  }
}

export type ComicSearchModel = ReturnType<typeof useComicSearch>
