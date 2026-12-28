import { mediaPages } from '@/lib/mediaPages'
import { measure, within } from '@/lib/mediaRuntime'
import { runSources } from '@/lib/mediaTasks'
import { computed, onBeforeUnmount, ref } from 'vue'
import { isAbortError, RequestScope } from '@/lib/abort'
import { callSource, type Comic } from '@/lib/comicWorker'
import { validatePublicSearch, selectedPublicSearchValues } from '@/lib/comicPublicSearch'
import { chooseSearchSources, loadSearchLevels } from '@/lib/sourceSearch'
import type { ComicNavigation } from './navigation'
import type { ComicSourcesModel } from './useComicSources'

export function useComicSearch({ stage, err }: ComicNavigation, registry: ComicSourcesModel) {
  const { sources, sourceIds, sourceLoginHints, srcKey, levels, sourceName, searchDefaults, waitForSources } = registry
  const searchPool=mediaPages<Comic & {sourceKey:string}>(x=>JSON.stringify([x.sourceKey,x.id]))
  const searchScope = new RequestScope()
  const searchedScope = ref('')
  const q = ref('')
  const searching = ref(false)
  const results = ref<(Comic & { sourceKey: string })[]>([])
  const searchPage = ref(1)
  const searchMaxPage = ref(0)
  const searchHasNext = ref(false)
  /* ---------- 搜索结果页 ---------- */

  const resultSort = ref<'default' | 'name'>('default')
  /** 搜索结果按书源过滤 */
  const resultSrcFilter = ref('')
  const searchSourceKeys = computed(() => {
    const seen = new Set<string>()
    for (const c of results.value) seen.add(c.sourceKey)
    return [...seen]
  })

  const resultItems = computed(() => {
    let list: (Comic & { sourceKey: string })[] = results.value
    if (resultSrcFilter.value) {
      list = list.filter((c) => c.sourceKey === resultSrcFilter.value)
    }
    return resultSort.value === 'name'
      ? [...list].sort((a, b) => (a.title || a.id).localeCompare(b.title || b.id, 'zh'))
      : list
  })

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
    results.value = []
    err.value = ''
    resultSrcFilter.value = ''
    resultSort.value = 'default'
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  /**
   * 搜索。默认所有书源一起搜——不少书源压根没实现 search，
   * 只试一个源的话经常什么都搜不到。分批并发，失败或没结果的源直接跳过。
   * 翻页时每个源各取自己的第 N 页。
   */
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

  async function search(page = 1, others = false) {
    const kw = q.value.trim()
    if (!kw || !sources.value.length) return
    const seq = ++searchSeq
    const signal = searchScope.next()
    searching.value = true
    if (page === 1) {
      if(others) resetPublicSearch()
      cancelSearchOptions()
      otherSources.value = others
      comicBlocked.value = false
      searchPage.value = 1
      searchHasNext.value = false
      searchMaxPage.value = 0
      resultSrcFilter.value = ''
      stage.value = 'results'
      err.value = ''
      results.value = []
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    type SearchOut = { comics?: Comic[]; maxPage?: number | null }
    try {
      const latest = await loadSearchLevels('comic', signal)
      if (seq !== searchSeq || signal.aborted) return
      levels.value = latest
      const selected = sourceIds.get(srcKey.value)
      if (otherSources.value || selected == null || !latest.has(selected) ||
          latest.get(selected)) await waitForSources()
      if (seq !== searchSeq || signal.aborted) return
      const targets = chooseSearchSources(sources.value, s => sourceIds.get(s.key), latest, selected, {
        exclude: otherSources.value ? sourceIds.get('comicabc') : undefined,
      })
      searchedScope.value = targets.length === 1 ? sourceName(targets[0].key) : '普通书源'
      singleSearchKey.value=targets.length===1&&targets[0].key===srcKey.value&&!others?srcKey.value:''
      const activeOverride=queryOverride.value
      const override=activeOverride&&activeOverride.key===singleSearchKey.value&&activeOverride.keyword===kw&&publicSearchDefaults.value
        ? validatePublicSearch(publicSearchGroups.value,activeOverride.values):null
      if(!override)queryOverride.value=null
      const filtersFor=(key:string)=>override&&key===singleSearchKey.value?override:searchDefaults.get(key)??[]
      const filters=new Map(targets.map(src=>[src.key,filtersFor(src.key).slice()]))
      const signature = JSON.stringify([kw,targets.map(s => [sourceIds.get(s.key),filters.get(s.key)])])
      if (page > 1 && signature !== lastSearchScope) { void search(1, otherSources.value); return }
      lastSearchScope = signature
      if (!targets.length) {
        searchHasNext.value = false
        err.value = '没有可参与搜索的普通书源。'
        return
      }
      const {items:list,more}=await searchPool(page,signal,async batchNo=>{
        const list: (Comic & { sourceKey: string })[] = []
        let anyMore = false
        await runSources(targets, signal, (src) =>
          measure('漫画',sourceIds.get(src.key)??0,'搜索',()=>within(signal,15000,active=>callSource<SearchOut>(src.key, 'search', [kw, filters.get(src.key)??[], batchNo], undefined, active)),r=>!!r?.comics?.length).catch(e=>{
            if(seq===searchSeq && !signal.aborted && src.key==='comicabc' && srcKey.value==='comicabc' && /浏览器验证|403/.test(String(e)))
              comicBlocked.value=true
            throw e
          }),
        (value, src) => {
          const got = (value?.comics ?? []).filter((item) => item.id)
          for (const item of got) list.push({ ...item, sourceKey: src.key })
          const mp = value?.maxPage
          if (got.length && (mp == null || batchNo < mp)) anyMore = true
        })
        return {items:list,more:anyMore}
      })
      if (seq !== searchSeq || signal.aborted) return

      // 翻过头了：结果留着，只是不再给下一页
      if (!list.length && page > 1) {
        searchHasNext.value = false
        return
      }

      results.value = list
      searchPage.value = page
      searchMaxPage.value = 0
      searchHasNext.value = more
      if (stage.value === 'results') err.value = list.length ? '' : comicBlocked.value ? '无限动漫要求浏览器验证，本站未取得搜索结果' : '这些书源都没搜到相关内容'
    } catch (error) {
      if (seq === searchSeq && !signal.aborted && !isAbortError(error)) err.value = '搜索失败，请重试：' + (error instanceof Error ? error.message : String(error))
    } finally {
      if (seq === searchSeq) searching.value = false
    }
  }

  function gotoSearchPage(page: number) {
    search(page, otherSources.value)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return {
    q, resetPublicSearch, cancelSearch, submitSearch, clearResults,
    searchedScope, searching, searchPage, searchMaxPage, searchHasNext, resultSort,
    resultSrcFilter, searchSourceKeys, resultItems, searchOptionsOpen, searchDraft, publicSearchGroups,
    publicSearchDefaults, openSearchOptions, pickSearchChoice, applySearchOptions, cancelSearchOptions,
    comicBlocked, search, gotoSearchPage,
  }
}

export type ComicSearchModel = ReturnType<typeof useComicSearch>
