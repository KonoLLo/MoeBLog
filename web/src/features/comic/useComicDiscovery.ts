import { mediaPages } from '@/lib/mediaPages'
import { TTL } from '@/lib/sessionCache'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { toast } from '@/lib/toast'
import { isAbortError, RequestScope, throwIfAborted } from '@/lib/abort'
import { callSource, type LoadedSource } from './comicWorker'
import { comicTagSuggestions } from './comicTagSuggestions'
import { mergeCategoryPreset } from './comicCategoryPreset'
import { loadSearchLevels } from '@/lib/sourceSearch'
import { discoverComics, readBatch, type Catalog, type ListedComic, type SectionRow } from './comicCatalog'
import type { ComicNavigation } from './navigation'
import type { ComicSourcesModel } from './useComicSources'
import type { ComicSearchModel } from './useComicSearch'
import { type CategoryItem } from './category'

interface CategoryFilter {
  label: string
  choices: {value:string; label:string}[]
  value: string
}
export function useComicDiscovery(nav: ComicNavigation, registry: ComicSourcesModel, query: ComicSearchModel) {
  const { stage, fromStage } = nav
  const { sources, srcKey, levels, sourceIds, sourceLoginHints, bootScope, booting, boot, waitForSources } = registry
  const { q, resetPublicSearch, cancelSearch } = query
  const homeScope = new RequestScope()
  const categoryScope = new RequestScope()
  const sections = ref<SectionRow[]>([])
  const loadingHome = ref(false)
  const homeErr = ref('')

  const catFilters = ref<CategoryFilter[]>([])
  const catCatalog = ref<Catalog[]>([])
  const catalog = computed(() => catCatalog.value.find(entry => entry.src.key === catSource.value?.key))
  const catParts = computed(() => catalog.value?.parts ?? [])
  const catalogTitle = computed(() => {
    const item = curCat.value
    if (item?.kind === 'ranking') return item.category
    if (item?.kind === 'explore') return item.category
    return catalog.value?.title || '浏览全部漫画'
  })
  const catSource = ref<LoadedSource | null>(null)
  function switchCatalog(key: string | number) {
    if (catCatalog.value.some(entry => entry.src.key === key)) srcKey.value = String(key)
  }
  const curCat = ref<CategoryItem | null>(null)

  const catItems = ref<ListedComic[]>([])
  const pageError = ref('')
  const loadingPage = ref(false)
  const awaitingCategory = computed(() => !curCat.value && (stage.value === 'browse' || stage.value === 'section'))
  const catError = computed(() => awaitingCategory.value ? homeErr.value : pageError.value)
  const loadingCat = computed(() => awaitingCategory.value ? loadingHome.value : loadingPage.value)
  const catPage = ref(1)
  const catHasNext = ref(false)

  // 只在本次路由、当前书源配置中复用成功结果。底层请求仍由 callSource 按源版本去重。
  type Home = { at: number; catalogs: Catalog[]; rows: SectionRow[]; complete: boolean }
  const recent = new Map<string, Home>()
  let session: AbortSignal | undefined
  let suspended = false
  let pending = false
  let switchTimer: ReturnType<typeof setTimeout> | undefined
  function showCatalogs(entries: Catalog[]) {
    catCatalog.value = entries
    if (!catSource.value || !entries.some(entry => entry.src.key === catSource.value?.key)) {
      catSource.value = entries[0]?.src ?? null
    }
  }

  function showRows(rows: SectionRow[]) {
    sections.value = rows
    // 切源后复用首个可用栏目的默认筛选和第一页。迟到的栏目不能覆盖用户已选的分类。
    if (awaitingCategory.value && rows.length) {
      catSource.value = rows[0].src
      openBrowseCat()
    }
  }

  async function loadHome(signal: AbortSignal, fresh: boolean, key: string) {
    const owner = bootScope.signal
    if (!owner || owner.aborted || signal.aborted) return
    const at = Date.now()
    function remember(complete: boolean) {
      recent.set(key, { at, catalogs: catCatalog.value, rows: sections.value, complete })
    }
    let received = false
    const result = await discoverComics({
      sources: () => key ? sources.value.filter(src => src.key === key) : sources.value,
      remaining: key ? undefined : waitForSources(),
      sourceIds, signal, fresh,
      publishCatalogs(entries) {
        if (!owner.aborted) showCatalogs(entries)
      },
      publishRows(rows) {
        if (owner.aborted) return
        received = true
        showRows(rows)
        loadingHome.value = false
        remember(false)
      },
    })
    throwIfAborted(signal)
    if (owner.aborted || owner !== bootScope.signal) return
    if (!sections.value.length && (result.hasCatalog || result.failed)) {
      homeErr.value = result.verification ? '源站要求浏览器验证，请切换漫画源' : '书源暂未返回可用内容'
    }
    if (received) remember(!result.failed)
  }

  async function retryHome() {
    if (!sources.value.length) await boot(true)
    if (bootScope.signal && !bootScope.signal.aborted) void reloadHome(true)
  }

  function onMore(row: SectionRow) {
    catSource.value = row.src
    browseSort.value = 'default'
    if (row.item.moreTarget && canExploreMore(row.src)) openExploreMore(row.item)
    else {
      stage.value = 'section'
      void loadCategory(row.item)
    }
  }

  const pages = mediaPages<ListedComic>(comic => JSON.stringify([comic.sourceKey, String(comic.id)]), true)
  let catPresetSource: string | null = null
  let catSeq = 0
  let failedPage = 1
  let retryWithPool = false

  function retryCategory() {
    if (!catError.value || loadingCat.value) return
    if (!curCat.value) return retryHome()
    return loadCategory(curCat.value, failedPage, { keepPool: retryWithPool, retainFilters: retryWithPool })
  }

  function canExploreMore(src: LoadedSource | null): boolean {
    const id=src ? sourceIds.get(src.key) : undefined
    return !!src && srcKey.value===src.key && id!=null && levels.value.get(id)===false &&
      sources.value.some(s=>s.key===src.key)
  }

  function openExploreMore(item: CategoryItem) {
    if (!item.moreTarget || !canExploreMore(catSource.value)) return
    void loadCategory({...item.moreTarget,label:item.label+' · 更多',exploreJump:true})
  }

  function canCategoryPreset(src:LoadedSource) {
    const id=sourceIds.get(src.key)
    return srcKey.value===src.key && id!=null && levels.value.get(id)===false &&
      sourceLoginHints.get(src.key)===false && sources.value.some(s=>s.key===src.key)
  }

  async function loadCategory(item: CategoryItem, page = 1, opts?: { keepPool?: boolean; retainFilters?: boolean; explicitPreset?:boolean }) {
    const src = catSource.value
    if (!src) return
    if (catPresetSource && (catPresetSource!==src.key || !canCategoryPreset(src))) {
      const wasSame=catPresetSource===src.key
      catPresetSource=null
      // If known eligibility changed, never carry a preset into another page
      // or retained filter request; revert via the existing category entry.
      if(wasSame && (opts?.keepPool||opts?.retainFilters)){void loadCategory(item,1);return}
    }
    if(page===1&&!opts?.keepPool&&!opts?.retainFilters)catPresetSource=null
    const seq = ++catSeq
    const signal = categoryScope.next()
    if (item.exploreJump) {
      // Only explicit clicks/pages reach this path; refresh the tiny enabled-level
      // list as ordinary search does. Fail closed on missing or changed status.
      const previousStage=stage.value
      try {
        const latest=await loadSearchLevels('comic',signal)
        if (signal.aborted || seq!==catSeq || previousStage!==stage.value || catSource.value?.key!==src.key || srcKey.value!==src.key) return
        levels.value=latest
        if (!canExploreMore(src)) {
          loadingPage.value=false
          toast('此书源当前不可使用查看更多', 'info')
          return
        }
      } catch (error) {
        if (!signal.aborted && seq===catSeq) {
          loadingPage.value=false
          toast('无法确认书源状态，请重试', 'info')
        }
        return
      }
    }
    const reset = !opts?.keepPool || curCat.value !== item
    curCat.value = item
    pageError.value = ''
    if (reset) {
      if (stage.value !== 'section') stage.value = 'browse'
      fromStage.value = 'home'
      if (item.kind === 'ranking') browseSort.value = 'default'
      catPage.value = 1
      catHasNext.value = false
      if (!opts?.retainFilters) catFilters.value = []
      catItems.value = []
      window.scrollTo({ top: 0, behavior: 'instant' })
    }
    loadingPage.value = true
    let started = false
    try {
      if (reset && !opts?.retainFilters && !item.kind) {
        const filters = await callSource<CategoryFilter[]>(src.key, '__categoryOptions', [item.category, item.param], undefined, signal)
        if (seq !== catSeq || signal.aborted) return
        catFilters.value = filters.map(f => ({ ...f }))
        if(opts?.explicitPreset && item.categoryPreset && !item.exploreJump &&
           canCategoryPreset(src) && catSource.value?.key===src.key &&
           catParts.value.some(part=>part.items.includes(item))) {
          const result=mergeCategoryPreset(catFilters.value,item.categoryPreset)
          catFilters.value=result.filters
          if(result.applied)catPresetSource=src.key
          if(result.rejected)toast('此分类的预置筛选未被当前书源选项确认，使用默认筛选','info')
        }
      }
      const filters = catFilters.value.map(f => f.value)
      started = true
      const batch = await pages(page, signal, n => readBatch(src, item, n, signal, filters), reset, items => {
        catItems.value = items
        catPage.value = page
      })
      if (seq !== catSeq || signal.aborted) return
      catHasNext.value = batch.more
      if (!batch.items.length && page > 1) return
      catItems.value = batch.items
      catPage.value = page
    } catch {
      if (signal.aborted) return
      if (seq === catSeq) {
        failedPage = page
        retryWithPool = started
        pageError.value = catItems.value.length ? '部分内容未能加载' : '此栏目暂时不可用，请重试或切换栏目'
      }
    } finally {
      if (seq === catSeq && !signal.aborted) loadingPage.value = false
    }
  }

  /** 翻页后回到顶部，不然人还停在上一页的位置 */
  function gotoCatPage(page: number) {
    if (!curCat.value) return
    void loadCategory(curCat.value, page, { keepPool: true })
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  /* ---------- 浏览页：完整分类筛选 + 网格 ---------- */

  const browseSort = ref<'default' | 'name'>('default')
  const browseShown = computed(() => {
    const list = catItems.value
    return browseSort.value === 'name'
      ? [...list].sort((a, b) => (a.title || a.id).localeCompare(b.title || b.id, 'zh'))
      : list
  })
  const browseEmpty = computed(() => {
    if (!curCat.value && !catCatalog.value.length) return '暂无可浏览的分类，试试搜索作品或切换书源。'
    if (!catItems.value.length) return '这个分类没有内容'
    if (!browseShown.value.length) return '当前筛选下没有内容'
    return ''
  })

  function openBrowseCat() {
    const first = sections.value.find(row => row.src.key === catSource.value?.key)?.item
    const item = first ?? catParts.value[0]?.items[0]
    if (!item) return
    browseSort.value = 'default'
    void loadCategory(item)
  }

  const SORT_OPTIONS = [
    { value: 'default', label: '默认排序' },
    { value: 'name', label: '按名称' },
  ]
  // Suggestions only use the known enabled ordinary source and the current
  // input. They are never gathered from search/shelf history or fetched.
  const localTagSuggestions = computed(() => {
    const key = srcKey.value
    const id = sourceIds.get(key)
    if (!key || booting.value || loadingHome.value || id == null ||
        levels.value.get(id) !== false || sources.value.find(s=>s.key===key)?.tagSuggestions !== true) return undefined
    return comicTagSuggestions(q.value)
  })

  function cancelLists() {
    categoryScope.abort()
    catSeq += 1
    loadingPage.value = false
  }
  function leaveResults() {
    cancelLists()
    catItems.value = []
    curCat.value = null
    query.clearResults()
  }
  // 换源后首页分区和分类都跟着换；旧源的在途请求一并中止
  function reloadHome(fresh = false, switching = false) {
    clearTimeout(switchTimer)
    const signal = homeScope.next()
    const key = srcKey.value
    if (session !== bootScope.signal) {
      recent.clear()
      session = bootScope.signal
    }
    if (switching) {
      cancelLists()
      cancelSearch()
      sections.value = []
      catCatalog.value = []
      catSource.value = null
      catItems.value = []
      curCat.value = null
      catFilters.value = []
      catPage.value = 1
      catHasNext.value = false
      pageError.value = ''
      browseSort.value = 'default'
      catPresetSource = null
    }
    homeErr.value = ''
    pending = suspended = loadingHome.value = false
    for (const [name, home] of recent) {
      if (Date.now() - home.at >= TTL.explore) recent.delete(name)
    }
    const cached = recent.get(key)
    if (!fresh && cached) {
      showCatalogs(cached.catalogs)
      showRows(cached.rows)
      if (cached.complete) return
    }
    if (stage.value === 'results') {
      suspended = true
      return
    }
    loadingHome.value = !sections.value.length
    pending = true
    async function start() {
      try {
        await loadHome(signal, fresh, key)
      } catch (error) {
        if (!signal.aborted && !isAbortError(error) && !sections.value.length) homeErr.value = '分区加载失败'
      } finally {
        if (!signal.aborted) pending = loadingHome.value = false
      }
    }
    // 连续切源只向最后一个源发送请求。分类页切源后立即提交搜索也能取消这次预览。
    if (switching) switchTimer = setTimeout(start, 100)
    else void start()
  }

  watch(srcKey, () => {
    resetPublicSearch()
    if (!booting.value) reloadHome(false, true)
  }, { flush: 'sync' })

  watch(stage, current => {
    if (current === 'results') {
      cancelLists()
      if (!pending) return
      clearTimeout(switchTimer)
      homeScope.abort()
      pending = loadingHome.value = false
      suspended = true
    } else if (current === 'home' && suspended && !booting.value) reloadHome()
  }, { flush: 'sync' })

  onBeforeUnmount(() => {
    clearTimeout(switchTimer)
    homeScope.abort()
    categoryScope.abort()
  })
  onMounted(async () => {
    await boot()
    if (!bootScope.signal || bootScope.signal.aborted) return
    reloadHome()
  })

  return {
    sections, cancelLists, leaveResults, loadingHome, homeErr,
    catFilters, catCatalog, catParts, catSource, switchCatalog, curCat, catItems, loadingCat, catPage,
    catHasNext, retryHome, retryCategory, catError, catalogTitle, onMore, canExploreMore, openExploreMore, loadCategory, gotoCatPage,
    browseSort, browseShown, browseEmpty, openBrowseCat, SORT_OPTIONS, localTagSuggestions,
  }
}

export type ComicDiscoveryModel = ReturnType<typeof useComicDiscovery>
