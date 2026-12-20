<script setup lang="ts">
import {measure,within} from '@/lib/mediaRuntime'
import { NextChapter, runSources } from '@/lib/mediaTasks'
import { confirmDialog } from '@/lib/confirm'
import {useShelf} from '@/lib/readerLocal'
import { computed,nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Loader2,
  Settings2,
  Trash2,
  X,
} from 'lucide-vue-next'
import { api } from '@/lib/api'
import { toast } from '@/lib/toast'
import { immersive } from '@/lib/immersive'
import { isAbortError, RequestScope, throwIfAborted } from '@/lib/abort'
import { cached, TTL } from '@/lib/sessionCache'
import { callSource, imagePipeline, loadSources, saveSourceSettings, type Chapter, type Comic, type LoadedSource } from '@/lib/comicWorker'
import MediaCard from '@/components/MediaCard.vue'
import MediaRow from '@/components/MediaRow.vue'
import ComicImage from '@/components/ComicImage.vue'
import { stripOffset, swipeStep, nearChapterEnd } from '@/lib/comicReading'
import { ComicPageCache } from '@/lib/comicPageCache'
import SelectMenu from '@/components/SelectMenu.vue'
import PageNav from '@/components/PageNav.vue'
import BrowsePanel from '@/components/BrowsePanel.vue'
import { tapStep } from '@/lib/readerTap'
import BrowseHero from '@/components/BrowseHero.vue'
import DetailActions from '@/components/DetailActions.vue'
import BrowseBar from '@/components/BrowseBar.vue'
import SearchBar from '@/components/SearchBar.vue'
import MediaGrid from '@/components/MediaGrid.vue'
import RecentList from '@/components/RecentList.vue'

const sourceIds = new Map<string,number>()
interface SourceRow {
  id:number
  source_key: string
  script: string
  has_token?: number | boolean
  has_cookie?: number | boolean
}
interface ProgressItem {
  title: string
  sourceKey: string
  comicId: string
  ep: string
  epKey?: string
  at: number
}

const PROG_KEY = 'moehub_comic_progress'
/** 漫画阅读设置单独一个键，不和小说共用 moehub_read_prefs，免得两边互相覆盖 */
const PREF_KEY = 'moehub_comic_prefs'

type Stage = 'home' | 'browse' | 'section' | 'detail' | 'reader' | 'results'
const stage = ref<Stage>('home')

const bootScope = new RequestScope()
const homeScope = new RequestScope()
const catsScope = new RequestScope()
const sectionScope = new RequestScope()
const categoryScope = new RequestScope()
const searchScope = new RequestScope()
const detailScope = new RequestScope()
const readerScope = new RequestScope()
const prefetchScope = new NextChapter<{ images: string[] }>()

const sources = ref<LoadedSource[]>([])
/** 空字符串表示不限定书源，全部一起搜 */
const srcKey = ref('')
const q = ref('')

const booting = ref(true)
const searching = ref(false)
const err = ref('')

/** 书源列表默认折叠：源多的时候铺满 chips 会把搜索区挤没 */
const showSources = ref(false)
function applySourceSettings(source: LoadedSource) {
  try {
    saveSourceSettings(source)
    window.location.reload()
  } catch {
    toast('当前浏览器无法保存书源设置', 'err')
  }
}

const results = ref<(Comic & { sourceKey: string })[]>([])

const detail = ref<Comic | null>(null)
const episodes = ref<Chapter[]>([])
const curComic = ref<{ sourceKey: string; comicId: string } | null>(null)

const images = ref<string[]>([])
const pageCache = new ComicPageCache(((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4) <= 2)
watch(images, () => pageCache.clear(), { flush: 'sync' })
/** 这个源的图要不要走 Worker 管线（加密、重组、强制请求头的源才要） */
const imageWorker = ref(false)
/** 各书源的封面要不要走 Worker 管线，按 sourceKey 记；源加载完就一次性问出来 */
const thumbWorker = reactive<Record<string, boolean>>({})
const curEp = ref<Chapter | null>(null)
const loadingEp = ref(false)

const shelf=useShelf('comic')
function openSaved(i:number) {
  const item=shelf.items.value[i]
  if(!sources.value.some(x=>x.key===item.source))return toast('书源不可用','err')
  void openComic(item.source,item.id)
}
const recent = ref<ProgressItem[]>([])

const recentEntries = computed(() =>
  recent.value.slice(0, 8).map((r) => ({
    title: r.title,
    sub: r.ep || '继续阅读',
    meta: '继续',
  })),
)

function openRecent(index: number) {
  const r = recent.value[index]
  if (r) openComic(r.sourceKey, r.comicId)
}

const curSourceName = computed(() => sources.value.find((s) => s.key === srcKey.value)?.name || '')

const curComicSourceName = computed(() => {
  const key = curComic.value?.sourceKey
  if (!key) return ''
  return sources.value.find((s) => s.key === key)?.name || key
})

const sourceOptions = computed(() => [
  { value: '', label: '全部书源' },
  ...sources.value.map((s) => ({ value: s.key, label: s.name || s.key })),
])

function readProgress(): Record<string, ProgressItem> {
  try {
    return JSON.parse(localStorage.getItem(PROG_KEY) || '{}')
  } catch {
    return {}
  }
}

function saveProgress(comicId: string, data: Partial<ProgressItem>) {
  const all = readProgress()
  const key=JSON.stringify([data.sourceKey,comicId])
  if(all[comicId]?.sourceKey===data.sourceKey)delete all[comicId]
  all[key]={...data,at:Date.now()} as ProgressItem
  try { localStorage.setItem(PROG_KEY, JSON.stringify(all)) } catch { return }
  loadRecent()
}

function loadRecent() {
  recent.value = Object.values(readProgress())
    .sort((a, b) => b.at - a.at)
}

async function clearRecent() {
  if (!(await confirmDialog({ title: '清除阅读记录', text: '清除全部阅读记录？', okText: '清除', danger: true }))) return
  shelf.clearPositions()
  localStorage.removeItem(PROG_KEY)
  recent.value = []
  toast('已清除', 'ok')
}

/** 首页分区行：热门榜单、最近更新，每行是各书源同序号分区的聚合 */
interface RowJob {
  src: LoadedSource
  index: number
  /** 源只配了一个 explore 分区时，热门那行改用分类树里的分类顶上 */
  cat?: CategoryItem
}
interface ExplorePage {
  index: number
  title: string
  type: string
}
interface SectionRow {
  key: string
  slot: number
  title: string
  items: (Comic & { sourceKey: string })[]
  jobs: RowJob[]
}

const sections = ref<SectionRow[]>([])
const loadingHome = ref(false)
const homeErr = ref('')

/** 两行标题固定，内容按分区标题的语义从源里挑，见 pickRowJobs */
const ROW_TITLES = ['热门榜单', '最近更新']
/** 首页每行卡片数：一屏六七张，给够横向滑一会的量 */
const ROW_SIZE = 18
/** 分区页每页卡片数：聚合了多个源，给一屏多几行 */
const PAGE_SIZE = 60
/** 源里哪些分区算「更新」、哪些算「热门」，只能按标题认 */
const UPDATE_RE = /更新|最新|近期|连载|上架/
const HOT_RE = /热门|人气|排行|榜|必看|最热|点击/

/** 书源自己定义的分类。explore 只有两三排，category 才是完整的分类树 */
interface CategoryFilter {
  label: string
  choices: {value:string; label:string}[]
  value: string
}
const catFilters = ref<CategoryFilter[]>([])
const catCatalog = ref<{src:LoadedSource; parts:CategoryPart[]}[]>([])

interface CategoryItem {
  kind?: 'search' | 'ranking'
  options?: (string | null)[]
  label: string
  category: string
  param: string | null
}
interface CategoryPart {
  name: string
  items: CategoryItem[]
}

const catParts = computed(() => catCatalog.value.find(entry => entry.src.key === catSource.value?.key)?.parts ?? [])
const catSource = ref<LoadedSource | null>(null)
function switchCatalog(key: string | number) {
  const entry = catCatalog.value.find(x => x.src.key === key)
  if (!entry || entry.src.key === catSource.value?.key) return
  catSource.value = entry.src
  openBrowseCat(0)
}

function categoryRequest(item: CategoryItem, page: number, filters?: string[]): [string, unknown[]] {
  if (item.kind === 'search') return ['search', [item.category, Array.from(item.options ?? []), page]]
  if (item.kind === 'ranking') return ['__ranking', [item.param, page]]
  if (item.category === '__explore') return ['__loadExplore', [Number(item.param), page]]
  return ['__categoryComics', [item.category, item.param, page, filters]]
}
const curCat = ref<CategoryItem | null>(null)

/** 首页默认入口和热门推荐按分类顺序挑选 */
const flatCats = computed(() => catParts.value.flatMap((p) => p.items))
const catItems = ref<(Comic & { sourceKey: string })[]>([])
const loadingCat = ref(false)
const catPage = ref(1)
const catMaxPage = ref(0)
const catHasNext = ref(false)
const searchPage = ref(1)
const searchMaxPage = ref(0)
const searchHasNext = ref(false)

/**
 * 首页两行（热门榜单 / 最近更新）的取数。
 *
 * Venera 书源的 explore 是数组属性（每项有 title、type 和 load），不是方法。
 * 实测八个源里五个只配了一个 explore 分区、标题就是源名，按序号贴标题会把
 * 松子漫画的「全部漫画 / 热血 / 玄幻」标成「最近更新 / 热门榜单」。
 * 所以改成按标题认：人气类进第一行，更新类进第二行，认不出来就顺位取下一个
 * 可用分区。
 */
async function pickRowJobs(
  catsReady?: Promise<void>,
  signal?: AbortSignal,
): Promise<{ upd: RowJob[]; hot: RowJob[] }> {
  throwIfAborted(signal)
  // 选了具体源就只看那个源，选「全部书源」才并发拉前 8 个
  const targets = srcKey.value ? sources.value.filter((s) => s.key === srcKey.value) : sources.value.slice(0, 8)
  const pages = await Promise.allSettled(
    targets.map((s) => callSource<ExplorePage[]>(s.key, '__explorePages', [], undefined, signal)),
  )
  if (catsReady) await catsReady
  throwIfAborted(signal)

  const upd: RowJob[] = []
  const hot: RowJob[] = []

  pages.forEach((p, i) => {
    const list = p.status === 'fulfilled' ? (p.value ?? []) : []
    if (!list.length) return
    const s = targets[i]
    const u = list.find((x) => UPDATE_RE.test(x.title)) ?? list[0]
    const h = list.find((x) => x !== u && HOT_RE.test(x.title)) ?? list.find((x) => x !== u)
    upd.push({ src: s, index: u.index })
    if (h) hot.push({ src: s, index: h.index })
    // 只配了一个 explore 分区的源（漫蛙吧、紳士漫畫那种）没有第二个分区可用，
    // 热门这行就改用分类树里的分类顶上去：先认名字带人气排行的，认不出取第一个
    if (!h && catSource.value?.key === s.key && flatCats.value.some(x=>x.category!=='__explore')) {
      hot.push({ src: s, index: -1, cat: flatCats.value.find((x) => HOT_RE.test(x.label)) ?? flatCats.value[0] })
    }
  })

  return { upd, hot }
}

/** 某一行各源的第 N 页聚合起来；maxPage 取各源里最大的，anyMore 表示还有源能往后翻 */
async function fetchRow(jobs: RowJob[], page: number, signal: AbortSignal, fresh = false, publish?:(items:SectionRow['items'])=>void) {
  const items: (Comic & { sourceKey: string })[] = []
  let maxPage = 0
  let anyMore = false
  let lastError = ''

  type Result={comics?:Comic[];parts?:{comics?:Comic[]}[];maxPage?:number|null}
  await runSources(jobs,signal,async j=>{
    try {
      return await measure('漫画',sourceIds.get(j.src.key)??0,'分区',()=>within(signal,12000,active=>callSource<Result>(
        j.src.key, ...(j.cat ? categoryRequest(j.cat, page) : ['__loadExplore', [j.index, page]] as [string,unknown[]]),
        undefined,active,{fresh})))
    } catch(e) {
      if(!isAbortError(e))lastError='部分分区不可用'
      throw e
    }
  },(value,j)=>{
    const list=value?.comics??value?.parts?.flatMap(p=>p.comics??[])??[]
    const got=list.filter(c=>c?.id!=null)
    for(const c of got) items.push({...c,sourceKey:j.src.key})
    if(got.length && items.length-got.length<ROW_SIZE)publish?.(items.slice(0,ROW_SIZE))
    const mp=value?.maxPage
    if(typeof mp==='number')maxPage=Math.max(mp,maxPage)
    if(got.length && (mp==null||page<mp))anyMore=true
  })
  throwIfAborted(signal)
  if (!items.length && lastError) throw new Error(lastError)
  return { items, maxPage, anyMore }
}

let homeSeq = 0

async function loadHome(catsReady?: Promise<void>, fresh = false) {
  if (!sources.value.length) return
  const seq = ++homeSeq
  const signal = homeScope.next()
  loadingHome.value = true
  homeErr.value = ''
  try {
    const { upd, hot } = await pickRowJobs(catsReady, signal)
    throwIfAborted(signal)
    const makeRow = async (jobs: RowJob[], slot: number): Promise<SectionRow | null> => {
      if (!jobs.length) return null
      let row:SectionRow|null=null
      await fetchRow(jobs,1,signal,fresh,items=>{
        if(seq!==homeSeq || signal.aborted)return
        row={key:'slot-'+slot,slot,title:ROW_TITLES[slot],items,jobs}
        sections.value=[...sections.value.filter(s=>s.slot!==slot),row].sort((a,b)=>a.slot-b.slot)
      })
      return row
    }
    // 两行并行拉，行内再分批；一行失败不拖垮另一行，串行两轮首屏要多等十几秒
    const settled = await Promise.allSettled([makeRow(hot, 0), makeRow(upd, 1)])
    throwIfAborted(signal)
    if (seq !== homeSeq || signal.aborted) return
    const rows: SectionRow[] = []
    let firstError = ''
    for (const r of settled) {
      if (r.status === 'fulfilled') {
        if (r.value) rows.push(r.value)
      } else if (!isAbortError(r.reason) && !firstError) {
        firstError = r.reason instanceof Error ? r.reason.message : '分区加载失败'
      }
    }
    sections.value = rows
    homeErr.value = firstError
  } catch (e) {
    if (isAbortError(e) || signal.aborted) return
    if (seq === homeSeq) {
      sections.value = []
      homeErr.value = e instanceof Error ? e.message : '分区加载失败'
    }
  } finally {
    if (seq === homeSeq && !signal.aborted) loadingHome.value = false
  }
}

function retryHome() {
  void reloadHome(true)
}
/* ---------- 分区页：点「查看全部」进来，网格 + 翻页 ---------- */

const sectionView = ref<{ slot: number; title: string } | null>(null)
const sectionJobs = ref<RowJob[]>([])
const sectionItems = ref<(Comic & { sourceKey: string })[]>([])
const sectionPage = ref(1)
const sectionMaxPage = ref(0)
const sectionHasNext = ref(false)
/** 上一页的首本 id，用来识别源站翻页后还是同一批内容 */
const prevSectionFirst = ref('')
const loadingSection = ref(false)
/** 分区页也沿用站点页签 + 筛选 + 网格的浏览布局 */
const sectionSort = ref<'default' | 'name'>('default')
const sectionSrcFilter = ref('')
const sectionSourceKeys = computed(() => {
  const seen = new Set<string>()
  for (const c of sectionItems.value) seen.add(c.sourceKey)
  return [...seen]
})
const sectionShown = computed(() => {
  let list: (Comic & { sourceKey: string })[] = sectionItems.value
  if (sectionSrcFilter.value) list = list.filter((c) => c.sourceKey === sectionSrcFilter.value)
  return sectionSort.value === 'name'
    ? [...list].sort((a, b) => (a.title || a.id).localeCompare(b.title || b.id, 'zh'))
    : list
})
const sectionEmpty = computed(() => {
  if (!sectionItems.value.length) return '这个分区没有内容'
  if (!sectionShown.value.length) return '当前筛选下没有内容'
  return ''
})
/** 详情是从分区页/结果页进来的，返回时回原列表 */
const fromStage = ref<Stage>('home')

let sectionSeq = 0

async function openSection(row: SectionRow, page = 1) {
  const seq = ++sectionSeq
  const signal = sectionScope.next()
  if (page === 1) {
    stage.value = 'section'
    fromStage.value = 'home'
    sectionView.value = { slot: row.slot, title: row.title }
    sectionJobs.value = row.jobs
    sectionItems.value = []
    sectionSrcFilter.value = ''
    prevSectionFirst.value = ''
  }
  loadingSection.value = true
  try {
    const { items, maxPage, anyMore } = await fetchRow(sectionJobs.value, page, signal)
    if (seq !== sectionSeq || signal.aborted) return
    const firstId = String(items[0]?.id ?? '')
    const repeated = page > 1 && firstId !== '' && firstId === prevSectionFirst.value
    prevSectionFirst.value = firstId

    sectionItems.value = items.slice(0, PAGE_SIZE)
    sectionPage.value = page
    sectionMaxPage.value = maxPage
    sectionHasNext.value = items.length > 0 && page < 50 && anyMore && !repeated
  } catch (e) {
    if (isAbortError(e) || signal.aborted) return
    if (seq === sectionSeq) toast(e instanceof Error ? e.message : '这个分类加载失败', 'err')
  } finally {
    if (seq === sectionSeq && !signal.aborted) loadingSection.value = false
  }
}

function onMore(row: SectionRow) {
  openSection(row)
}

function gotoSectionPage(page: number) {
  const v = sectionView.value
  if (!v) return
  openSection({ key: `slot-${v.slot}`, slot: v.slot, title: v.title, items: [], jobs: sectionJobs.value }, page)
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

let catsSeq = 0

/** 保留各源分类树，浏览时只请求选中源的内容 */
async function loadCategories() {
  const seq = ++catsSeq
  const signal = catsScope.next()
  catCatalog.value = []
  catItems.value = []
  curCat.value = null
  catSource.value = null
  catPage.value = 1
  catMaxPage.value = 0
  catHasNext.value = false
  if (!sources.value.length) return

  const targets = srcKey.value ? sources.value.filter((s) => s.key === srcKey.value) : sources.value
  const queryParts = async (s: LoadedSource): Promise<CategoryPart[]> => {
    try {
      const r = await callSource<{ parts?: CategoryPart[] }>(s.key, '__categoryParts', [], undefined, signal)
      return r?.parts ?? []
    } catch (e) {
      if (isAbortError(e) || signal.aborted) throw e
      return []
    }
  }
  const queryExplore = async (s: LoadedSource): Promise<CategoryPart[]> => {
    try {
      const list = await callSource<ExplorePage[]>(s.key, '__explorePages', [], undefined, signal)
      const items: CategoryItem[] = (list ?? []).map((x) => ({
        label: x.title || '全部漫画',
        category: '__explore',
        param: String(x.index),
      }))
      return items.length ? [{ name: '探索', items }] : []
    } catch (e) {
      if (isAbortError(e) || signal.aborted) throw e
      return []
    }
  }
  const entries = await Promise.allSettled(targets.map(async src => {
    const [parts, explore] = await Promise.all([queryParts(src), queryExplore(src)])
    return {src, parts: [...parts, ...explore], hasCategories: parts.length > 0}
  }))
  if (seq !== catsSeq || signal.aborted) return
  const available = entries.flatMap(r => r.status === 'fulfilled' && r.value.parts.length ? [r.value] : [])
  catCatalog.value = available
  catSource.value = (available.find(x => x.hasCategories) ?? available[0])?.src ?? null
}

const BROWSE_PAGE_SIZE = 12
const MAX_CAT_SOURCE_PAGES = 50

let catAccum: (Comic & { sourceKey: string })[] = []
let catSeen = new Set<string>()
let catNextSourcePage = 1
let catSourceDone = false
let catPoolItem: CategoryItem | null = null
let catPoolSource: LoadedSource | null = null
let catSeq = 0

function resetCatPool() {
  catAccum = []
  catSeen = new Set<string>()
  catNextSourcePage = 1
  catSourceDone = false
  catPoolItem = null
  catPoolSource = null
}

function catItemKey(item: CategoryItem): string {
  return JSON.stringify([item.kind, item.category, item.param, item.options])
}

async function loadCategory(item: CategoryItem, page = 1, opts?: { keepPool?: boolean; retainFilters?: boolean }) {
  const src = catSource.value
  if (!src) return
  const seq = ++catSeq
  const signal = categoryScope.next()
  const keepPool =
    !!opts?.keepPool &&
    !!catPoolSource &&
    !!catPoolItem &&
    catPoolSource.key === src.key &&
    catItemKey(catPoolItem) === catItemKey(item)
  curCat.value = item
  const reset = !keepPool && page === 1
  if (reset) {
    stage.value = 'browse'
    catPage.value = 1
    catHasNext.value = false
    if (!opts?.retainFilters) catFilters.value = []
    catItems.value = []
    resetCatPool()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  } else if (!keepPool) {
    resetCatPool()
  }
  loadingCat.value = true
  const need = page * BROWSE_PAGE_SIZE
  const start = (page - 1) * BROWSE_PAGE_SIZE
  try {
    if (reset && !opts?.retainFilters && !item.kind && item.category !== '__explore') {
      const filters = await callSource<CategoryFilter[]>(src.key, '__categoryOptions', [item.category, item.param], undefined, signal)
      if (seq !== catSeq || signal.aborted) return
      catFilters.value = filters.map(f => ({ ...f }))
    }
    const runPage = (sourcePage: number, fresh: boolean) => {
      const [method, args] = categoryRequest(item, sourcePage, catFilters.value.map(f => f.value))
      return callSource<{ comics?: Comic[]; parts?: { comics?: Comic[] }[]; maxPage?: number | null }>(
        src.key, method, args, undefined, signal, {fresh})
    }
    while (catAccum.length < need && !catSourceDone && catNextSourcePage <= MAX_CAT_SOURCE_PAGES) {
      throwIfAborted(signal)
      const sourcePage = catNextSourcePage
      let r = await runPage(sourcePage, false)
      if (seq !== catSeq || signal.aborted) return
      const extract = (res: { comics?: Comic[]; parts?: { comics?: Comic[] }[] } | null) =>
        (res?.comics ?? (res?.parts ?? []).flatMap((x) => x.comics ?? [])).filter((c) => c.id)
      let list = extract(r)
      if (!list.length && sourcePage === 1 && !signal.aborted) {
        r = await runPage(sourcePage, true)
        if (seq !== catSeq || signal.aborted) return
        list = extract(r)
      }
      if (!list.length) {
        catSourceDone = true
        break
      }
      let added = 0
      for (const c of list) {
        if (catSeen.has(c.id)) continue
        catSeen.add(c.id)
        catAccum.push({ ...c, sourceKey: src.key })
        added += 1
      }
      catNextSourcePage += 1
      const mp = r?.maxPage
      if (typeof mp === 'number' && mp > 0 && sourcePage >= mp) catSourceDone = true
      if (!added) {
        catSourceDone = true
        break
      }
    }
    if (seq !== catSeq || signal.aborted) return
    if (catNextSourcePage > MAX_CAT_SOURCE_PAGES) catSourceDone = true
    catPoolItem = item
    catPoolSource = src
    const slice = catAccum.slice(start, start + BROWSE_PAGE_SIZE)
    if (!slice.length && page > 1) {
      catHasNext.value = false
      catPage.value = page - 1
      return
    }
    catItems.value = slice
    catPage.value = page
    catMaxPage.value = 0
    catHasNext.value = catAccum.length > start + BROWSE_PAGE_SIZE || !catSourceDone
  } catch (e) {
    if (isAbortError(e) || signal.aborted) return
    if (seq === catSeq) toast(e instanceof Error ? e.message : '这个分类加载失败', 'err')
  } finally {
    if (seq === catSeq && !signal.aborted) loadingCat.value = false
  }
}

/** 翻页后回到顶部，不然人还停在上一页的位置 */
function gotoCatPage(page: number) {
  if (!curCat.value) return
  void loadCategory(curCat.value, page, { keepPool: true })
  window.scrollTo({ top: 0, behavior: 'smooth' })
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
  if (!catItems.value.length) return '这个分类没有内容'
  if (!browseShown.value.length) return '当前筛选下没有内容'
  return ''
})

/** 从首页分类胶囊 /「浏览全部漫画」进入，带上对应分类筛选 */
function openBrowseCat(index: number) {
  const cat = flatCats.value[index]
  if (!cat) return
  browseSort.value = 'default'
  loadCategory(cat)
}

/* ---------- 搜索结果页 ---------- */

const resultSort = ref<'default' | 'name'>('default')
const SORT_OPTIONS = [
  { value: 'default', label: '默认排序' },
  { value: 'name', label: '按名称' },
]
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

/** 书源名：结果卡片右上角标出处 */
function sourceName(key: string) {
  return sources.value.find((s) => s.key === key)?.name || key
}

/** 清除搜索筛选，回到原来的首页内容 */
function clearResults() {
  searchScope.abort()
  searchSeq += 1
  searching.value = false
  categoryScope.abort()
  catSeq += 1
  loadingCat.value = false
  stage.value = 'home'
  q.value = ''
  results.value = []
  catItems.value = []
  curCat.value = null
  err.value = ''
  resultSrcFilter.value = ''
  resultSort.value = 'default'
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function loadSourceRows(signal?: AbortSignal) {
  return cached<SourceRow[]>(
    'comic:sources:v3',
    TTL.sources,
    async (runSignal) => {
      const d = await api<{ sources: SourceRow[] }>('/api/comic/sources?v=3', { signal: runSignal })
      return d.sources || []
    },
    signal,
    (rows) => rows.length > 0,
  )
}

async function boot() {
  booting.value = true
  err.value = ''
  const signal = bootScope.next()
  try {
    const rows = await loadSourceRows(signal)
    if (signal.aborted) return
    if (!rows.length) {
      err.value = '还没有添加漫画源。在后台「漫画源」里导入 Venera 的 .js 书源文件。'
      return
    }
    const ids = new Map(rows.map(row => [row.source_key, row.id]))
    const res = await loadSources(
      rows.map((s) => ({ key: s.source_key, script: s.script, hasToken: !!s.has_token, hasCookie: !!s.has_cookie })),
      signal,
    )
    if (signal.aborted) return
    // 表单草稿与 Worker 的加载缓存隔离，离开页面时丢弃未保存的编辑。
    sources.value = (res.loaded || []).map(source => ({
      ...source, settings: source.settings?.map(item => ({ ...item })),
    }))
    sourceIds.clear()
    for (const source of sources.value) {
      const id = ids.get(source.configuredKey ?? source.key)
      if (id != null) sourceIds.set(source.key, id)
    }
    if (res.failed?.length) console.warn('部分书源加载失败', res.failed)
    /**
     * 封面管线要逐个源问，问不出来的按直连处理。
     * 这里必须并发：串行 await 的话 7 个源就是 7 趟往返，全压在「加载书源…」那一步上。
     */
    await Promise.allSettled(
      sources.value.map(async (s) => {
        thumbWorker[s.key] = false
        try {
          thumbWorker[s.key] = (await imagePipeline(s.key, signal)).thumb
        } catch {
          /* 保持直连 */
        }
      }),
    )
  } catch (e) {
    if (isAbortError(e) || signal.aborted) return
    err.value = e instanceof Error ? e.message : '书源加载失败'
  } finally {
    if (!signal.aborted) booting.value = false
  }
}

/**
 * 搜索。默认所有书源一起搜——不少书源压根没实现 search，
 * 只试一个源的话经常什么都搜不到。分批并发，失败或没结果的源直接跳过。
 * 翻页时每个源各取自己的第 N 页。
 */
interface SearchFilter {
  label: string
  choices: {value:string; label:string}[]
  type: string
  value: string | null
  selected: string[]
}
const searchFilters = ref<SearchFilter[]>([])
let submittedOptions: (string | null)[] = []
watch(srcKey, async (key, _, onCleanup) => {
  searchFilters.value = []
  if (!key) return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  try {
    const groups = await callSource<SearchFilter[]>(key, '__searchOptions', [], undefined, controller.signal)
    if (controller.signal.aborted) return
    searchFilters.value = groups.map(group => ({
      ...group, selected: group.type === 'multi-select' ? JSON.parse(group.value ?? '[]') : [],
    }))
  } catch {
    // 可选筛选不可用时仍能用书源默认参数搜索。
  }
})

function submitSearch() {
  submittedOptions = searchFilters.value.map(f => f.type === 'multi-select' ? JSON.stringify(f.selected) : f.value)
  void search(1)
}

let searchSeq = 0

async function search(page = 1) {
  const kw = q.value.trim()
  if (!kw || !sources.value.length) return
  const seq = ++searchSeq
  const signal = searchScope.next()
  searching.value = true
  if (page === 1) {
    searchPage.value = 1
    searchHasNext.value = false
    searchMaxPage.value = 0
    resultSrcFilter.value = ''
    stage.value = 'results'
    err.value = ''
    results.value = []
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const targets = srcKey.value ? sources.value.filter((s) => s.key === srcKey.value) : sources.value

  type SearchOut = { comics?: Comic[]; maxPage?: number | null }
  try {
    const list: (Comic & { sourceKey: string })[] = []
    let maxPage = 0
    let anyMore = false
    await runSources(targets, signal, (src) =>
      measure('漫画',sourceIds.get(src.key)??0,'搜索',()=>within(signal,15000,active=>callSource<SearchOut>(src.key, 'search', [kw, submittedOptions, page], undefined, active)),r=>!!r?.comics?.length),
    (value, src) => {
      const got = (value?.comics ?? []).filter((item) => item.id)
      for (const item of got) list.push({ ...item, sourceKey: src.key })
      const mp = value?.maxPage
      if (typeof mp === 'number') maxPage = Math.max(mp, maxPage)
      if (got.length && (mp == null || page < mp)) anyMore = true
      if (page === 1 && got.length) results.value = list.slice()
    })
    if (seq !== searchSeq || signal.aborted) return

    // 翻过头了：结果留着，只是不再给下一页
    if (!list.length && page > 1) {
      searchHasNext.value = false
      return
    }

    results.value = list
    searchPage.value = page
    searchMaxPage.value = maxPage
    searchHasNext.value = page < 50 && anyMore
    if (stage.value === 'results') err.value = list.length ? '' : '这些书源都没搜到相关内容'
  } finally {
    if (seq === searchSeq) searching.value = false
  }
}

function gotoSearchPage(page: number) {
  search(page)
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function groupedTags(tags: Comic['tags']) {
  const entries = Array.isArray(tags) ? [['', tags] as const] : Object.entries(tags ?? {})
  return entries.flatMap(([namespace, values]) => {
    if (!Array.isArray(values)) return []
    const labels = [...new Set(values.filter(v => typeof v === 'string' && v.trim()))]
    const names: Record<string,string> = { author:'作者', authors:'作者', artist:'画师', artists:'画师', genre:'题材', genres:'题材', tags:'标签' }
    return labels.length ? [{ namespace, title:names[namespace.toLowerCase()] ?? namespace, labels }] : []
  })
}
const tagGroups = computed(() => groupedTags(detail.value?.tags))

function relatedComics(list: Comic[] | undefined, current: string) {
  const seen = new Set([current])
  return (Array.isArray(list) ? list : []).filter(c => {
    if (!c?.id || seen.has(c.id)) return false
    seen.add(c.id)
    return true
  })
}
interface TagResults {target: CategoryItem; list:Comic[]; page:number; max:number; more:boolean}
const tagResults = ref<TagResults | null>(null)
const related = computed(() => tagResults.value?.list ?? relatedComics(detail.value?.recommend, curComic.value?.comicId ?? ''))
const relatedPanel = ref<HTMLElement | null>(null)
const tagScope = new RequestScope()
const tagBusy = ref(false)
function closeTags() {
  tagScope.abort()
  tagBusy.value = false
  tagResults.value = null
}
async function findTag(namespace:string, tag:string, page=1) {
  const ctx = curComic.value
  if (!ctx) return
  const signal = tagScope.next()
  tagBusy.value = true
  try {
    const target = tag ? await callSource<CategoryItem | null>(ctx.sourceKey, '__tagTarget', [namespace,tag], undefined, signal)
      : tagResults.value?.target
    if (signal.aborted) return
    if (!target) return toast('此书源没有为该标签提供跳转', 'info')
    const [method,args] = categoryRequest(target,page)
    const result = await callSource<{comics?:Comic[];maxPage?:number}>(ctx.sourceKey,method,args,undefined,signal)
    if (signal.aborted) return
    const rows = result?.comics ?? []
    if (!rows.length && page > 1 && tagResults.value) {
      tagResults.value.more = false
      tagResults.value.max = page - 1
      return
    }
    tagResults.value = {target,page,list:relatedComics(rows,ctx.comicId),max:result?.maxPage ?? 0,more:!!rows.length}
    await nextTick()
    if (!signal.aborted) relatedPanel.value?.scrollIntoView({block:'start', behavior:'instant'})
  } catch (error) {
    if (!signal.aborted) toast(error instanceof Error ? error.message : '标签加载失败','err')
  } finally {
    if (!signal.aborted) tagBusy.value = false
  }
}

function detailPosition() {
  return {top:window.scrollY, chapters:document.querySelector('.c-eps')?.scrollTop ?? 0}
}
function restorePosition(position: ReturnType<typeof detailPosition>) {
  const target = stage.value
  void nextTick(() => {
    if (stage.value !== target) return
    const list = document.querySelector('.c-eps')
    if (list) list.scrollTop = position.chapters
    window.scrollTo({top:position.top,behavior:'instant'})
  })
}
let beforeDetail = {top:0, chapters:0}
let beforeReader = {top:0, chapters:0}
const historyStack: {ctx:ReaderContext; info:Comic; chapters:Chapter[]; tags:TagResults|null; position:ReturnType<typeof detailPosition>}[] = []

let openToken = 0

async function openComic(sourceKey: string, comicId: string, retry = false) {
  // 从分区页/结果页/浏览页点进来的，返回时还回原列表，不把人丢回首页
  const token = ++openToken
  const signal = detailScope.next()
  readerScope.abort()
  prefetchScope.abort()
  if (!retry && stage.value === 'detail' && detail.value && curComic.value) {
    historyStack.push({ctx:curComic.value, info:detail.value, chapters:episodes.value,
      tags:tagResults.value, position:detailPosition()})
    if (historyStack.length > 12) historyStack.shift()
  } else if (!retry) {
    historyStack.length = 0
    beforeDetail = detailPosition()
    fromStage.value =
      stage.value === 'section' || stage.value === 'results' || stage.value === 'browse' ? stage.value : 'home'
    stage.value = 'detail'
  }
  closeTags()
  window.scrollTo({top:0,behavior:'instant'})
  detail.value = null
  episodes.value = []
  err.value = ''
  curComic.value = { sourceKey, comicId }
  try {
    const callOpts = retry ? { fresh: true } : undefined
    const [d, eps] = await Promise.all([
      callSource<Comic>(sourceKey, 'loadComicDetails', [comicId], undefined, signal, callOpts),
      callSource<{ episodes: Chapter[] }>(sourceKey, 'loadEpisodes', [comicId], undefined, signal, callOpts),
    ])
    if (
      token !== openToken ||
      signal.aborted ||
      curComic.value?.sourceKey !== sourceKey ||
      curComic.value?.comicId !== comicId
    )
      return
    detail.value = d
    episodes.value = eps?.episodes ?? []
  } catch (e) {
    if (isAbortError(e) || signal.aborted || token !== openToken) return
    err.value = e instanceof Error ? e.message : '加载详情失败'
  }
}

function retryDetail() {
  const c = curComic.value
  if (c) void openComic(c.sourceKey, c.comicId, true)
}

let readerSeq = 0

function spreadStart(offset: number, length: number, count: number) {
  const index = Math.max(0, Math.min(Math.floor(offset), length - 1))
  return count > 1 ? index - index % count : index
}

async function openReader(ep: Chapter, resume=false, fromEnd=false) {
  stopAuto()
  saveImagePosition()
  readingKey.value=''
  pendingOffset = null
  swipe = null
  clearTimeout(scrollTimer)
  scrollTimer = undefined
  const ctx = curComic.value
  if (!ctx) return
  const seq = ++readerSeq
  const signal = readerScope.next()
  loadingEp.value = true
  if (stage.value === 'detail') beforeReader = detailPosition()
  tagScope.abort()
  tagBusy.value = false
  stage.value = 'reader'
  images.value = []
  curEp.value = ep
  setOpen.value = false
  err.value = ''
  try {
    const [r, pipelineReady] = await Promise.all([
      prefetchScope.take(episodeKey(ctx, ep), signal, (active) => fetchEpisode(ctx, ep, active)),
      imagePipelineFor(ctx.sourceKey, signal),
    ])
    if (seq !== readerSeq || signal.aborted) return
    images.value = r?.images ?? []
    imageWorker.value = pipelineReady
    if (images.value.length) saveProgress(ctx.comicId, {
      title: detail.value?.title || ctx.comicId,
      sourceKey: ctx.sourceKey,
      comicId: ctx.comicId,
      ep: ep.title || '',
      epKey: episodeKey(ctx, ep),
    })
    const key=episodeKey(ctx,ep)
    const offset=resume ? shelf.positions.value[key]||0 : 0
    page.value = spreadStart(fromEnd ? images.value.length - 1 : offset, images.value.length, rprefs.pages)
    loadingEp.value=false
    await nextTick()
    if(seq!==readerSeq||signal.aborted)return
    const fraction = !rprefs.pages && Math.floor(offset) === page.value ? offset - page.value : 0
    positionReader(fraction)
    readingKey.value=key
    if(images.value.length) shelf.remember(key,page.value + fraction)
    prepared = false
    maybePrepareNext()
  } catch (e) {
    if (isAbortError(e) || signal.aborted || seq !== readerSeq) return
    if (seq === readerSeq) err.value = e instanceof Error ? e.message : '加载图片失败'
  } finally {
    if (seq === readerSeq && !signal.aborted) loadingEp.value = false
  }
}

function retryEpisode() {
  if (curEp.value) void openReader(curEp.value, true)
}

/**
 * 每个源的图片管线要不要走 Worker，整场阅读都不会变。
 * comicWorker 里有按源的会话缓存，这里不再额外缓存 Promise，免得中止时把失败态留住。
 */
async function imagePipelineFor(sourceKey: string, signal?: AbortSignal) {
  const r = await imagePipeline(sourceKey, signal)
  return r.image
}

type ReaderContext = { sourceKey: string; comicId: string }

function episodeKey(ctx: ReaderContext, ep: Chapter) {
  const key = [ctx.sourceKey, ctx.comicId, ep.id ?? ep.url ?? ep.title]
  if (ep.group) key.push(ep.group)
  return JSON.stringify(key)
}

function fetchEpisode(ctx: ReaderContext, ep: Chapter, signal: AbortSignal) {
  return callSource<{ images: string[] }>(
    ctx.sourceKey, 'loadImages', [ctx.comicId, ep.single ? null : ep.id ?? ep.url ?? ep.title], undefined, signal,
  )
}

let prepared = false
function maybePrepareNext() {
  if (prepared || !curEp.value || document.hidden || !readingKey.value ||
      !nearChapterEnd(page.value, images.value.length, rprefs.pages)) return
  if ((navigator as Navigator & {connection?:{saveData?:boolean}}).connection?.saveData) return
  prepared = true
  prefetchNextEp(curEp.value)
}

function prefetchNextEp(ep: Chapter) {
  const ctx = curComic.value
  if (!ctx || !images.value.length) return
  const index = episodes.value.findIndex((item) => episodeKey(ctx, item) === episodeKey(ctx, ep))
  const next = index >= 0 ? episodes.value[index + 1] : undefined
  if (!next) return
  prefetchScope.prepare(episodeKey(ctx, next), async (signal) => {
    const result = await fetchEpisode(ctx, next, signal)
    if (!result?.images?.length) throw new Error('空章节')
    return result
  })
}

function stopContentRequests() {
  sectionScope.abort()
  categoryScope.abort()
  detailScope.abort()
  readerScope.abort()
  prefetchScope.abort()
  sectionSeq += 1
  catSeq += 1
  openToken += 1
  readerSeq += 1
  loadingSection.value = false
  loadingCat.value = false
  loadingEp.value = false
}

function backHome() {
  stopContentRequests()
  const leavingDetail = stage.value === 'detail'
  const previous = leavingDetail && historyStack.pop()
  closeTags()
  if (previous) {
    curComic.value = previous.ctx
    detail.value = previous.info
    episodes.value = previous.chapters
    tagResults.value = previous.tags
    err.value = ''
    restorePosition(previous.position)
    return
  }
  stage.value = fromStage.value
  if (leavingDetail) restorePosition(beforeDetail)
  fromStage.value = 'home'
  detail.value = null
  episodes.value = []
  images.value = []
  err.value = ''
}

// 正文页收起站点导航和头图，换全屏阅读；退出阅读态就恢复
watch(stage, (s) => {
  immersive.value = s === 'reader'
  if (s !== 'reader') {
    pageCache.clear()
    readerScope.abort()
    prefetchScope.abort()
  }
})
onBeforeUnmount(() => {
  tagScope.abort()
  bootScope.abort()
  homeScope.abort()
  catsScope.abort()
  sectionScope.abort()
  categoryScope.abort()
  searchScope.abort()
  detailScope.abort()
  readerScope.abort()
  prefetchScope.abort()
  immersive.value = false
  removeEventListener('scroll', onScroll)
  removeEventListener('keydown', onKey)
})
/** 上下话按目录位置走；curEp 就是 episodes 里的那个对象 */
const epIndex = computed(() => (curEp.value ? episodes.value.indexOf(curEp.value) : -1))

function stepEpisode(delta: number, fromEnd=false) {
  const i = epIndex.value + delta
  if (i < 0 || i >= episodes.value.length) return
  openReader(episodes.value[i], false, fromEnd)
}

function backDetail() {
  saveImagePosition()
  stopAuto()
  readingKey.value=''
  pendingOffset = null
  swipe = null
  clearTimeout(scrollTimer)
  scrollTimer = undefined
  readerScope.abort()
  prefetchScope.abort()
  readerSeq += 1
  loadingEp.value = false
  stage.value = 'detail'
  restorePosition(beforeReader)
  images.value = []
  setOpen.value = false
  err.value = ''
}

/** 详情页的「继续阅读」：按阅读记录里的章节名找回那一话 */
const recentEp = computed(() => {
  const id = curComic.value?.comicId
  if (!id) return null
  const rec = recent.value.find((r) => r.comicId === id && r.sourceKey===curComic.value?.sourceKey)
  if (!rec) return null
  const ctx = curComic.value
  if (ctx && rec.epKey) return episodes.value.find(e => episodeKey(ctx, e) === rec.epKey) ?? null
  const matches = episodes.value.filter(e => e.title === rec.ep)
  return matches.length === 1 ? matches[0] : null
})

function resumeComic() {
  if (recentEp.value) openReader(recentEp.value,true)
  else toast('没有找到上次的章节，从头开始看吧', 'info')
}

function readFirst() {
  if (episodes.value.length) openReader(episodes.value[0])
}

/* ---------- 阅读器：轻量设置 ---------- */
const WIDTHS = [
  { v: 720, name: '窄' },
  { v: 900, name: '标准' },
  { v: 1100, name: '宽' },
]
const GAPS = [
  { v: 0, name: '无缝' },
  { v: 6, name: '小间距' },
  { v: 16, name: '大间距' },
]

const page=ref(0)
const readingKey=ref('')
const auto=ref(false)
let scrollTimer:number|undefined
const strip = ref<HTMLElement | null>(null)
let pendingOffset: {index:number; fraction:number} | null = null
let autoFrame = 0
function stopAuto() {
  auto.value = false
  cancelAnimationFrame(autoFrame)
}
function toggleAuto() {
  if (auto.value) return stopAuto()
  pendingOffset = null
  auto.value = true
  let last = performance.now(), carry = 0
  function tick(now:number) {
    if (!auto.value || stage.value !== 'reader') return stopAuto()
    const elapsed = Math.max(0, Math.min(80, now - last))
    last = now
    if (!document.hidden && !setOpen.value) {
      if (scrollY + innerHeight >= document.documentElement.scrollHeight - 2) return stopAuto()
      carry += elapsed * 0.05
      const pixels = Math.floor(carry)
      carry -= pixels
      if (pixels) window.scrollBy({top:pixels,behavior:'instant'})
    }
    autoFrame = requestAnimationFrame(tick)
  }
  autoFrame = requestAnimationFrame(tick)
}

let lastWrite = 0
function recordPosition(force:boolean) {
  if (!readingKey.value || stage.value !== 'reader' || !images.value.length) return
  let offset = page.value
  if (!rprefs.pages) {
    if (!strip.value?.children.length) return
    if (pendingOffset) return
    offset = stripOffset(strip.value.children)
    page.value = Math.floor(offset)
  }
  const now = performance.now()
  if ((force || now - lastWrite >= 2500) && shelf.positions.value[readingKey.value] !== offset) {
    shelf.remember(readingKey.value, offset)
    lastWrite = now
  }
}
function saveImagePosition() { recordPosition(true) }

// 占位图变高也会触发 scroll，只在用户主动操作时取消恢复。
function cancelResume() { pendingOffset = null }
function alignStrip(el:Element, fraction:number) {
  const rect = el.getBoundingClientRect()
  window.scrollBy({top:rect.top + rect.height * fraction,behavior:'instant'})
}
function positionReader(fraction=0) {
  pendingOffset = null
  if (!rprefs.pages && (page.value > 0 || fraction > 0)) {
    const target = strip.value?.children[page.value]
    if (target) {
      alignStrip(target, fraction)
      if (fraction) pendingOffset = {index:page.value, fraction}
      return
    }
  }
  window.scrollTo({top:0, left:0, behavior:'instant'})
}
function imageReady(index:number) {
  if (rprefs.pages) {
    readyPages.add(index)
    return
  }
  const pending = pendingOffset
  if (!pending || pending.index !== index) return
  // 等上一张图的高度补偿、Vue 更新和浏览器布局全部完成，再按实际图片高度校正。
  requestAnimationFrame(() => {
    if (pendingOffset !== pending) return
    pendingOffset = null
    const target = strip.value?.children[index]
    if (target) alignStrip(target, pending.fraction)
  })
}

function comicTap(event: MouseEvent) {
  if (!rprefs.pages || setOpen.value || rprefs.zoom !== 100 || event.timeStamp < ignoreClickUntil) return
  const step = tapStep(event, rprefs.rtl)
  if (step) goPage(step)
}

let swipe: {x:number; y:number; at:number} | null = null
let ignoreClickUntil = 0
function swipeStart(e:TouchEvent) {
  swipe = null
  if (!rprefs.pages || setOpen.value || rprefs.zoom !== 100 || e.touches.length !== 1 ||
      (window.visualViewport?.scale ?? 1) > 1 || (e.target as Element).closest('button')) return
  const t = e.touches[0]
  if (t.clientX < 24 || t.clientX > innerWidth - 24) return
  swipe = {x:t.clientX,y:t.clientY,at:e.timeStamp}
}
function swipeEnd(e:TouchEvent) {
  const start = swipe
  swipe = null
  if (!start || e.touches.length || !e.changedTouches.length || !rprefs.pages || setOpen.value ||
      rprefs.zoom !== 100 || (window.visualViewport?.scale ?? 1) > 1) return
  const t = e.changedTouches[0]
  const step = swipeStep(t.clientX-start.x,t.clientY-start.y,e.timeStamp-start.at,innerWidth,rprefs.rtl)
  if (step) {
    if (e.cancelable) e.preventDefault()
    else ignoreClickUntil = e.timeStamp + 350
    goPage(step)
  }
}

function goPage(delta:number) {
  const next=page.value+delta*rprefs.pages
  if(next<0||next>=images.value.length)return stepEpisode(delta, delta < 0)
  page.value=next
  positionReader()
  saveImagePosition()
  maybePrepareNext()
}
const seekPreview = ref<number | null>(null)
async function seekImage(event:Event) {
  seekPreview.value = null
  stopAuto()
  page.value = spreadStart(Number((event.target as HTMLInputElement).value) - 1,images.value.length,rprefs.pages)
  const input = event.target as HTMLInputElement
  input.value = String(page.value + 1)
  await nextTick()
  positionReader()
  saveImagePosition()
  maybePrepareNext()
}

async function layout(n:number){
  saveImagePosition()
  stopAuto()
  page.value = spreadStart(page.value, images.value.length, n)
  rprefs.pages=n
  savePrefs()
  await nextTick()
  positionReader()
}
function readerVisibility() {
  if (document.hidden) saveImagePosition()
  else if (stage.value === 'reader') maybePrepareNext()
}
onMounted(()=>{
  window.addEventListener('pagehide',saveImagePosition)
  document.addEventListener('visibilitychange',readerVisibility)
  window.addEventListener('wheel',cancelResume,{passive:true})
  window.addEventListener('touchmove',cancelResume,{passive:true})
  window.addEventListener('pointerdown',cancelResume)
  window.addEventListener('keydown',cancelResume)
})
onBeforeUnmount(()=>{
  document.removeEventListener('visibilitychange',readerVisibility)
  window.removeEventListener('wheel',cancelResume)
  window.removeEventListener('touchmove',cancelResume)
  window.removeEventListener('pointerdown',cancelResume)
  window.removeEventListener('keydown',cancelResume)
  cancelResume()
})
onBeforeUnmount(()=>{saveImagePosition();stopAuto();clearTimeout(scrollTimer);window.removeEventListener('pagehide',saveImagePosition)})
const rprefs = reactive({ pages:0,rtl:false,zoom:100,width: 900, gap: 6, autoHide: true })
const readyPages = reactive(new Set<number>())
watch([images, page, () => rprefs.pages], () => readyPages.clear(), { flush: 'sync' })
const pages = computed(() => {
  const count = rprefs.pages
  const start = count ? page.value : 0
  const end = count ? Math.min(images.value.length, start + count) : images.value.length
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  // 当前跨页全部显示后才请求下一屏，翻页时复用原组件和已解码图片。
  const ahead = count && readyPages.size === end - start && !connection?.saveData && !document.hidden
  return images.value.slice(start, ahead ? end + count : end).map((url, offset) => ({
    url, i: start + offset, ahead: start + offset >= end,
  }))
})
const setOpen = ref(false)
watch(setOpen, (open, _, cleanup) => {
  seekPreview.value = null
  if (!open) return
  const root = document.documentElement
  const previous = root.style.overflow
  root.style.overflow = 'hidden'
  cleanup(() => { root.style.overflow = previous })
})

function loadPrefs() {
  try {
    Object.assign(rprefs, JSON.parse(localStorage.getItem(PREF_KEY) || '{}'))
  } catch {
    /* 用默认值 */
  }
}
function savePrefs() {
  localStorage.setItem(PREF_KEY, JSON.stringify(rprefs))
}

/** 滚动时工具栏弱化，但入口还在，不会彻底找不到返回 */
const barDim = ref(false)
const showTop = ref(false)
let lastY = 0

function onScroll() {
  const y = scrollY
  showTop.value = y > 600
  if (stage.value !== 'reader') return
  if (!rprefs.pages && readingKey.value && scrollTimer === undefined) {
    scrollTimer = window.setTimeout(() => {
      scrollTimer = undefined
      recordPosition(false)
      maybePrepareNext()
    }, 150)
  }
  if (rprefs.autoHide) barDim.value = y > 120 && y > lastY
  lastY = y
}

function onKey(e: KeyboardEvent) {
  if (setOpen.value && e.key === 'Escape') setOpen.value = false
  if (stage.value !== 'reader' || setOpen.value || e.altKey || e.ctrlKey || e.metaKey || loadingEp.value) return
  if(rprefs.pages && ['ArrowLeft','ArrowRight'].includes(e.key))return goPage((e.key==='ArrowRight'?1:-1)*(rprefs.rtl?-1:1))
  if (e.key === 'ArrowLeft') stepEpisode(-1)
  else if (e.key === 'ArrowRight') stepEpisode(1)
}

/** 模板里不能直接写 scrollTo：Vue 3 会编译成 _ctx.scrollTo，组件上没有就抛错 */
function scrollTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

// 换源后首页分区和分类都跟着换；旧源的在途请求一并中止
let reloadSeq = 0

async function reloadHome(fresh = false) {
  const seq = ++reloadSeq
  homeScope.abort()
  catsScope.abort()
  sectionScope.abort()
  categoryScope.abort()
  searchScope.abort()
  sectionSeq += 1
  catSeq += 1
  searchSeq += 1
  loadingSection.value = false
  loadingCat.value = false
  searching.value = false
  sections.value = []
  homeErr.value = ''
  const cats = loadCategories()
  await Promise.allSettled([cats, loadHome(cats, fresh)])
  if (seq !== reloadSeq) return
}

watch(srcKey, () => {
  void reloadHome()
})

onMounted(async () => {
  loadPrefs()
  loadRecent()
  addEventListener('scroll', onScroll, { passive: true })
  addEventListener('keydown', onKey)
  await boot()
  if (bootScope.signal?.aborted) return
  await reloadHome()
})
</script>

<template>
  <!-- ===== 发现页 ===== -->
  <div v-if="stage === 'home'" class="flex flex-col gap-7">
    <BrowseHero
      title="漫画"
      description="书源脚本在浏览器里执行，服务器只做网络转发。图片优先直连，被拦才走代理。"
    >
      <template #form>
        <div v-if="booting" class="flex items-center gap-2 text-[14px] text-faint">
          <Loader2 class="size-4 animate-spin" />加载书源…
        </div>
        <div v-else-if="!sources.length" class="empty !py-6">{{ err || '还没有可用的漫画源' }}</div>
        <SearchBar
          v-else
          v-model="q"
          placeholder="搜索漫画…"
          :busy="searching"
          @submit="submitSearch"
        >
          <SelectMenu v-model="srcKey" :options="sourceOptions" />
        </SearchBar>
        <div v-if="searchFilters.length" class="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <div v-for="(filter,i) in searchFilters" :key="i" class="flex flex-wrap items-center gap-2">
            <span class="text-faint">{{ filter.label || '筛选' }}</span>
            <template v-if="filter.type === 'multi-select'">
              <label v-for="choice in filter.choices" :key="choice.value" class="chip cursor-pointer"
                :class="{on:filter.selected.includes(choice.value)}">
                <input type="checkbox" v-model="filter.selected" :value="choice.value" />
                {{ choice.label }}
              </label>
            </template>
            <SelectMenu v-else :model-value="filter.choices.findIndex(c => c.value === filter.value)"
              :options="[
                ...(filter.type === 'dropdown' ? [{value:-1,label:'不限'}] : []),
                ...filter.choices.map((c,index) => ({value:index,label:c.label}))
              ]"
              @update:model-value="index => filter.value = filter.choices[Number(index)]?.value ?? null" />
          </div>
        </div>
      </template>

      <template #meta>
        <div v-if="sources.length" class="source-actions flex flex-wrap items-center gap-x-4 gap-y-2">
          <button v-if="flatCats.length" class="btn btn-soft btn-sm" type="button" @click="openBrowseCat(0)">
            <Compass class="size-4" />浏览全部漫画
          </button>
          <div class="source-list">
            <button
              type="button"
              class="flex items-center gap-1.5 text-[12.5px] text-faint transition-colors hover:text-dim"
              :aria-expanded="showSources"
              @click="showSources = !showSources"
            >
              <ChevronDown class="size-3.5 transition-transform duration-200" :class="{ 'rotate-180': showSources }" />
              已加载 {{ sources.length }} 个书源
            </button>
            <div v-if="showSources" class="mt-2 flex flex-wrap items-center gap-1.5">
              <span v-for="s in sources.filter(item => !item.settings?.length)" :key="s.key" class="chip">{{ s.name || s.key }}</span>
              <span v-if="srcKey" class="c-cur">当前：{{ curSourceName || srcKey }}</span>
              <template v-for="source in sources" :key="'settings-' + source.key">
                <details v-if="source.settings?.length" class="source-options w-full text-sm">
                  <summary>{{ source.name || source.key }} · 本机设置</summary>
                  <label v-for="item in source.settings" :key="item.key" class="flex items-center gap-2">
                    {{ item.title }}
                    <select v-model="item.value" class="chip">
                      <option v-for="option in item.options" :key="String(option.value)" :value="option.value">{{ option.text }}</option>
                    </select>
                  </label>
                  <button type="button" class="btn btn-soft btn-sm" @click="applySourceSettings(source)">保存此源并刷新</button>
                </details>
              </template>
            </div>
          </div>
        </div>
      </template>
    </BrowseHero>

    <RecentList title="我的收藏" :items="shelf.items.value" @select="openSaved"/>
    <RecentList v-if="recent.length" title="最近阅读" :items="recentEntries" @select="openRecent">
      <template #action>
        <button class="btn btn-ghost btn-sm text-err" @click="clearRecent">
          <Trash2 class="size-3.5" />清除
        </button>
      </template>
    </RecentList>

    <!-- 分区行：热门榜单、最近更新，点「查看全部」进网格页 -->
    <div class="flex flex-col gap-7">
      <div v-if="loadingHome && !sections.length" class="flex flex-col gap-7">
        <div v-for="r in 2" :key="r" class="flex flex-col gap-4">
          <div class="skel h-8 w-40"></div>
          <MediaGrid loading :skeleton="6" />
        </div>
      </div>

      <MediaRow v-for="s in sections" :key="s.key" :title="s.title" more @more="onMore(s)">
        <MediaCard
          v-for="c in s.items"
          :key="s.key + '-' + c.id"
          :title="c.title || c.id"
          :cover="c.cover"
          :sub="c.subTitle"
          @click="openComic(c.sourceKey, c.id)"
        >
          <template v-if="thumbWorker[c.sourceKey] && c.cover" #cover>
            <ComicImage
              :src="c.cover"
              worker
              thumb
              :source-key="c.sourceKey"
              :comic-id="c.id"
              ep-id=""
              wrap-class="h-full"
              img-class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
            />
          </template>
        </MediaCard>
      </MediaRow>

      <div v-if="homeErr && !loadingHome" class="card empty flex flex-col items-center gap-3">
        <span>{{ homeErr }}</span>
        <button class="btn btn-soft btn-sm" type="button" @click="retryHome">重新加载</button>
      </div>
      <div v-if="!loadingHome && !sections.length && !flatCats.length && !homeErr" class="empty">
        这些书源没有可用的分区
      </div>
    </div>
  </div>

  <!-- ===== 搜索结果：直接替换主内容区 ===== -->
  <div v-else-if="stage === 'results'" class="flex flex-col gap-7">
    <BrowseBar back-label="返回首页" @back="clearResults">
      <span class="text-[12.5px] text-faint" role="status">{{ searching ? '搜索中，已找到' : '共' }} {{ resultItems.length }} 部</span>
      <span v-if="q.trim()" class="chip on">{{ q.trim() }}</span>
      <span class="text-[12.5px] text-faint">
        已选 {{ srcKey ? sourceName(srcKey) : '全部书源' }}
      </span>
    </BrowseBar>

    <BrowsePanel title="搜索结果">
      <template #pills>
        <button class="chip" :class="{ on: !resultSrcFilter }" @click="resultSrcFilter = ''">
          全部书源
        </button>
        <button
          v-for="key in searchSourceKeys"
          :key="key"
          class="chip"
          :class="{ on: resultSrcFilter === key }"
          @click="resultSrcFilter = key"
        >
          {{ sourceName(key) }}
        </button>
      </template>

      <template #filters>
        <SelectMenu v-model="resultSort" :options="SORT_OPTIONS" />
        <button class="btn btn-ghost btn-sm" @click="clearResults">清除筛选</button>
      </template>

      <MediaGrid
        :loading="searching && !resultItems.length"
        :empty="!resultItems.length ? err || '这些书源都没搜到相关内容' : ''"
      >
        <MediaCard
          v-for="c in resultItems"
          :key="c.sourceKey + '-' + c.id"
          :title="c.title || c.id"
          :cover="c.cover"
          :sub="c.subTitle"
          :tag="sourceName(c.sourceKey)"
          @click="openComic(c.sourceKey, c.id)"
        >
          <template v-if="thumbWorker[c.sourceKey] && c.cover" #cover>
            <ComicImage
              :src="c.cover"
              worker
              thumb
              :source-key="c.sourceKey"
              :comic-id="c.id"
              ep-id=""
              wrap-class="h-full"
              img-class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
            />
          </template>
        </MediaCard>
      </MediaGrid>

      <PageNav
        v-if="!searching && resultItems.length"
        :page="searchPage"
        :pages="searchMaxPage"
        :has-next="searchHasNext"
        @change="gotoSearchPage"
      />
    </BrowsePanel>
  </div>

  <!-- ===== 浏览页：完整分类筛选 + 网格 ===== -->
  <div v-else-if="stage === 'browse'" class="flex flex-col gap-7">
    <BrowseBar back-label="返回首页" @back="backHome">
      <span class="hidden sm:inline text-[12.5px] text-faint">共 {{ browseShown.length }} 部</span>
      <span v-if="curCat" class="chip on hidden sm:inline-flex">{{ curCat.label }}</span>
    </BrowseBar>

    <BrowsePanel title="浏览全部漫画" :category="curCat?.label || '全部'">
      <template #pills>
        <div v-if="catSource && catCatalog.length > 1" class="w-full flex flex-wrap items-center gap-2">
          <span class="text-faint text-xs">书源</span>
          <SelectMenu :model-value="catSource.key"
            :options="catCatalog.map(x => ({value:x.src.key,label:x.src.name}))"
            @update:model-value="switchCatalog" />
        </div>
        <div v-for="(part, group) in catParts" :key="group" class="category-group w-full flex flex-wrap items-center gap-2">
          <span v-if="part.name" class="text-faint text-xs font-bold">{{ part.name }}</span>
          <button v-for="(c,i) in part.items" :key="i" class="chip"
            :class="{ on: curCat && catItemKey(curCat) === catItemKey(c) }"
            @click="loadCategory(c)">
            {{ c.label }}
          </button>
        </div>
      </template>

      <template #filters>
        <SelectMenu v-model="browseSort" :options="SORT_OPTIONS" />
        <template v-for="(filter,i) in catFilters" :key="i">
          <div v-if="filter.choices.length" class="flex items-center gap-2">
            {{ filter.label }}
            <SelectMenu :model-value="filter.value" :options="filter.choices"
              @update:model-value="value => { filter.value = String(value); if (curCat) loadCategory(curCat, 1, {retainFilters:true}) }" />
          </div>
        </template>
        <span v-if="catSource && catCatalog.length === 1" class="chip">{{ catSource.name }}</span>
        <span class="text-[12.5px] text-faint">{{ browseShown.length }} 部</span>
        <button v-if="browseSort !== 'default'" class="btn btn-ghost btn-sm" @click="browseSort = 'default'">
          重置本页排序
        </button>
      </template>

      <MediaGrid :loading="loadingCat" :empty="browseEmpty">
        <MediaCard
          v-for="c in browseShown"
          :key="c.sourceKey + '-' + c.id"
          :title="c.title || c.id"
          :cover="c.cover"
          :sub="c.subTitle"
          :tag="sourceName(c.sourceKey)"
          @click="openComic(c.sourceKey, c.id)"
        >
          <template v-if="thumbWorker[c.sourceKey] && c.cover" #cover>
            <ComicImage
              :src="c.cover"
              worker
              thumb
              :source-key="c.sourceKey"
              :comic-id="c.id"
              ep-id=""
              wrap-class="h-full"
              img-class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
            />
          </template>
        </MediaCard>
      </MediaGrid>

      <PageNav
        v-if="!loadingCat && catItems.length"
        :page="catPage"
        :pages="catMaxPage"
        :has-next="catHasNext"
        @change="gotoCatPage"
      />
    </BrowsePanel>
  </div>

  <!-- ===== 分区页：某个分区的全部内容 ===== -->
  <div v-else-if="stage === 'section'" class="flex flex-col gap-7">
    <BrowseBar back-label="返回" @back="backHome" />

    <BrowsePanel :title="sectionView?.title || '分类浏览'">
      <template #pills>
        <button class="chip" :class="{ on: !sectionSrcFilter }" @click="sectionSrcFilter = ''">全部书源</button>
        <button
          v-for="key in sectionSourceKeys"
          :key="key"
          class="chip"
          :class="{ on: sectionSrcFilter === key }"
          @click="sectionSrcFilter = key"
        >
          {{ sourceName(key) }}
        </button>
      </template>

      <template #filters>
        <SelectMenu v-model="sectionSort" :options="SORT_OPTIONS" />
        <span class="text-[12.5px] text-faint">{{ sectionShown.length }} 部</span>
        <button v-if="sectionSrcFilter" class="btn btn-ghost btn-sm" @click="sectionSrcFilter = ''">清除筛选</button>
      </template>

      <MediaGrid :loading="loadingSection" :empty="sectionEmpty">
        <MediaCard
          v-for="c in sectionShown"
          :key="c.sourceKey + '-' + c.id"
          :title="c.title || c.id"
          :cover="c.cover"
          :sub="c.subTitle"
          :tag="sourceName(c.sourceKey)"
          @click="openComic(c.sourceKey, c.id)"
        >
          <template v-if="thumbWorker[c.sourceKey] && c.cover" #cover>
            <ComicImage
              :src="c.cover"
              worker
              thumb
              :source-key="c.sourceKey"
              :comic-id="c.id"
              ep-id=""
              wrap-class="h-full"
              img-class="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
            />
          </template>
        </MediaCard>
      </MediaGrid>

      <PageNav
        v-if="!loadingSection && sectionItems.length"
        :page="sectionPage"
        :pages="sectionMaxPage"
        :has-next="sectionHasNext"
        @change="gotoSectionPage"
      />
    </BrowsePanel>
  </div>

  <!-- ===== 详情 ===== -->
  <div v-else-if="stage === 'detail'" class="c-detail">
    <DetailActions :origin="historyStack.length ? 'detail' : fromStage" unit="收藏"
      :ready="!!curComic && !!detail && !err" :saved="!!curComic && shelf.contains(curComic.sourceKey,curComic.comicId)"
      @back="backHome" @toggle="curComic && detail && shelf.toggle({source:curComic.sourceKey,id:curComic.comicId,title:detail.title,sub:curComicSourceName})" />

    <div v-if="err" class="card empty flex flex-col items-center gap-3">
      <span>{{ err }}</span>
      <button v-if="curComic" class="btn btn-soft btn-sm" type="button" @click="retryDetail">重试</button>
    </div>

    <section v-else-if="detail" class="card c-info">
      <ComicImage
        v-if="detail.cover"
        :src="detail.cover"
        :worker="!!curComic && !!thumbWorker[curComic.sourceKey]"
        thumb
        :source-key="curComic?.sourceKey"
        :comic-id="curComic?.comicId"
        ep-id=""
        wrap-class="c-info-cover-box"
        img-class="c-info-cover"
      />
      <div class="c-info-body min-w-0 flex-1">
        <div class="c-summary">
        <h1>{{ detail.title }}</h1>
        <p v-if="detail.subTitle" class="c-info-sub">{{ detail.subTitle }}</p>
        <p v-if="curComic" class="c-info-src">书源：{{ curComicSourceName }}</p>
        </div>
        <div v-for="group in tagGroups" :key="group.namespace" class="c-info-tags items-center">
          <span v-if="group.title" class="text-xs text-faint">{{ group.title }}</span>
          <button v-for="t in group.labels" :key="t" class="chip"
            :class="{on:tagResults?.target.label === t}" @click="findTag(group.namespace,t)">
            {{ t }}
          </button>
        </div>
        <p v-if="tagBusy" role="status" class="mt-2 text-sm text-faint">正在查找同源作品…</p>
        <p v-if="detail.description" class="c-info-desc">{{ detail.description }}</p>

        <div v-if="episodes.length" class="c-info-actions">
          <button v-if="recentEp" class="btn" @click="resumeComic">继续阅读</button>
          <button class="btn" :class="{ 'btn-soft': recentEp }" @click="readFirst">{{ recentEp ? '从头阅读' : '开始阅读' }}</button>
        </div>
      </div>
    </section>
    <div v-else class="skel h-56"></div>

    <section v-if="detail" class="card c-chapters">
      <div class="c-block-head">
        <h2 class="h-sec">章节目录</h2>
        <span class="text-[12.5px] text-faint">{{ episodes.length }} 话</span>
      </div>
      <div v-if="episodes.length" v-oscroll class="c-eps">
        <button
          v-for="(e, i) in episodes"
          :key="i"
          class="c-ep"
          :class="{ on: recentEp === e }"
          :title="e.title"
          @click="openReader(e)"
        >
          {{curComic&&shelf.positions.value[episodeKey(curComic,e)]!=null?"✓ ":""}}{{ e.group ? e.group + ' · ' : '' }}{{ e.title || `第 ${i + 1} 话` }}
        </button>
      </div>
      <div v-else class="empty !py-8">
        <span>这个书源没有返回章节</span>
        <!-- 旧源没有 chapters 字段时仍允许按漫画 ID 直接阅读。 -->
        <button
          v-if="curComic && detail?.chapters === undefined"
          class="btn btn-sm mt-1"
          @click="openReader({ id: curComic.comicId, title: detail?.title || '正文' })"
        >
          直接阅读
        </button>
      </div>
    </section>

    <section v-if="detail && curComic && (tagResults || related.length)" ref="relatedPanel"
      class="card c-chapters scroll-mt-20">
      <div class="c-block-head">
        <h2 class="h-sec">{{ tagResults ? '相关作品 · ' + tagResults.target.label : '相关推荐' }}</h2>
        <button v-if="tagResults" class="chip" @click="closeTags">关闭筛选</button>
      </div>
      <MediaGrid :empty="related.length ? '' : '这个书源没有找到其他相关作品'">
        <MediaCard v-for="item in related" :key="item.id" :title="item.title || item.id"
          :sub="item.subTitle" :cover="item.cover" @click="curComic && openComic(curComic.sourceKey,item.id)">
          <template v-if="thumbWorker[curComic.sourceKey] && item.cover" #cover>
            <ComicImage :src="item.cover" worker thumb :source-key="curComic.sourceKey" :comic-id="item.id"
              ep-id="" wrap-class="h-full" img-class="h-full w-full object-cover" />
          </template>
        </MediaCard>
      </MediaGrid>
      <PageNav v-if="tagResults && !tagBusy" :page="tagResults.page" :pages="tagResults.max"
        :has-next="tagResults.more" @change="p => findTag('', '', p)" />
    </section>
  </div>

  <!-- ===== 阅读器 ===== -->
  <div v-else class="c-reader">
    <header class="c-bar" :class="{ dim: barDim }">
      <button class="c-bar-btn" @click="backDetail"><ArrowLeft class="size-4" />章节目录</button>
      <span class="c-bar-title">
        {{ detail?.title }}<template v-if="curEp?.title"> · {{ curEp.title }}</template>
      </span>
      <span v-if="rprefs.pages && images.length" class="text-xs tabular-nums text-white" aria-live="polite">
        {{page+1}}<template v-if="rprefs.pages === 2 && page + 1 < images.length">–{{page+2}}</template>/{{images.length}}
      </span>
      <button class="c-bar-btn" aria-label="阅读设置" @click="setOpen = !setOpen"><Settings2 class="size-4" /></button>
      <button v-if="showTop" class="c-bar-btn" aria-label="回到顶部" @click="scrollTop"><ArrowUp class="size-4" /></button>
    </header>

    <div v-if="setOpen" class="c-mask" @click.self="setOpen = false">
    <section class="c-set" role="dialog" aria-label="阅读设置">
      <header class="c-set-heading">
        <strong>阅读设置</strong>
        <button class="c-set-close" aria-label="关闭设置" @click="setOpen = false"><X class="size-5" /></button>
      </header>
      <label v-if="images.length" class="c-set-row">
        <span class="c-label">第 {{ seekPreview ?? page + 1 }} / {{ images.length }} 张</span>
        <input type="range" aria-label="跳转到图片" min="1" :max="images.length" :value="seekPreview ?? page + 1"
          @input="seekPreview = Number(($event.target as HTMLInputElement).value)" @change="seekImage" @blur="seekPreview = null" />
      </label>
      <p v-if="rprefs.pages && rprefs.zoom === 100" class="text-xs text-center">轻点两侧或左右滑动翻页，放大后可拖动图片</p>
      <div class="c-set-row">
        <span class="c-label">阅读模式</span>
        <div class="c-seg"><button v-for="(label,i) in ['条漫','单页','双页']" :key="label" :class="{on:rprefs.pages===i}" @click="layout(i)">{{label}}</button></div>
      </div>
      <div class="c-set-row">
        <span class="c-label">{{ rprefs.pages ? '翻页方向' : '自动阅读' }}</span>
        <button v-if="rprefs.pages" class="chip" @click="rprefs.rtl=!rprefs.rtl;savePrefs()">{{rprefs.rtl?'从右到左':'从左到右'}}</button>
        <button v-else class="chip" @click="toggleAuto();setOpen=false">{{auto?'停止滚动':'自动滚动'}}</button>
      </div>
      <div class="c-set-row">
        <label class="c-label" for="comic-zoom">缩放 {{rprefs.zoom}}%</label>
        <input id="comic-zoom" type="range" min="100" max="250" step="10" v-model.number="rprefs.zoom" @change="savePrefs">
      </div>
      <div class="c-set-row">
        <span class="c-label">图片宽度</span>
        <div class="c-seg">
          <button
            v-for="w in WIDTHS"
            :key="w.v"
            :class="{ on: rprefs.width === w.v }"
            @click="((rprefs.width = w.v), savePrefs())"
          >
            {{ w.name }}
          </button>
        </div>
      </div>
      <div class="c-set-row">
        <span class="c-label">图片间距</span>
        <div class="c-seg">
          <button
            v-for="g in GAPS"
            :key="g.v"
            :class="{ on: rprefs.gap === g.v }"
            @click="((rprefs.gap = g.v), savePrefs())"
          >
            {{ g.name }}
          </button>
        </div>
      </div>
      <div class="c-set-row">
        <span class="c-label">滚动时弱化工具栏</span>
        <div class="c-seg">
          <button :class="{ on: rprefs.autoHide }" @click="((rprefs.autoHide = true), savePrefs())">开</button>
          <button :class="{ on: !rprefs.autoHide }" @click="((rprefs.autoHide = false), savePrefs())">关</button>
        </div>
      </div>
    </section>
    </div>

    <div v-if="loadingEp" class="c-state">
      <Loader2 class="size-5 animate-spin" />加载图片…
    </div>
    <div v-else-if="err" class="c-state">
      <span>{{ err }}</span>
      <button class="btn btn-soft btn-sm" type="button" @click="retryEpisode">重试</button>
    </div>
    <div v-else-if="!images.length" class="c-state">这一话没有图片</div>

    <div v-else class="overflow-x-auto" :class="{ 'c-paged': rprefs.pages, zoomed: rprefs.zoom !== 100 }" @click="comicTap" @touchstart.passive="swipeStart"
      @touchend="swipeEnd" @touchcancel.passive="swipe = null">
      <div ref="strip" class="c-pages" :style="{width:rprefs.zoom+'%', flexDirection:rprefs.pages?(rprefs.rtl?'row-reverse':'row'):'column',gap:rprefs.gap+'px'}">
      <ComicImage
        v-for="{url,i,ahead} in pages"
        :key="rprefs.pages+'-'+i+'-'+url"
        v-show="!ahead"
        :paged="!!rprefs.pages"
        :ahead="ahead"
        @ready="imageReady(i)"
        :data-image-index="i"
        :page-cache="pageCache"
        :src="url"
        :max-width="rprefs.width*rprefs.zoom/100"
        :worker="imageWorker"
        :source-key="curComic?.sourceKey"
        :comic-id="curComic?.comicId"
        :ep-id="curEp?.single ? null : curEp?.id ?? curEp?.url ?? curEp?.title"
      />
    </div>

    </div>
    <footer v-if="!setOpen && !loadingEp && (!rprefs.pages || page + rprefs.pages >= images.length || err)" class="c-foot">
      <button class="c-nav" :disabled="epIndex <= 0" @click="stepEpisode(-1)">
        <ChevronLeft class="size-4" />上一话
      </button>
      <button class="c-nav" @click="backDetail">目录</button>
      <button class="c-nav" :disabled="epIndex < 0 || epIndex >= episodes.length - 1" @click="stepEpisode(1)">
        下一话<ChevronRight class="size-4" />
      </button>
    </footer>
  </div>
</template>

<style scoped>
/* ---- 发现页 ---- */
.c-detail {
  display: flex;
  flex-direction: column;
  gap: 28px;
}

.c-label {
  font-size: 12px;
  font-weight: 700;
  color: var(--color-text-subtle);
}
.c-cur {
  font-size: 12.5px;
  color: var(--color-primary);
}

.c-block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

/* ---- 详情 ---- */
.c-info {
  display: flex;
  flex-direction: column;
  gap: 24px;
  padding: 24px clamp(20px, 4vw, 32px);
}
@media (min-width: 640px) {
  .c-info {
    flex-direction: row;
  }
}
.c-info-cover-box {
  width: 152px;
  aspect-ratio: 3 / 4;
  flex: none;
  align-self: flex-start;
  overflow: hidden;
  border-radius: var(--radius-image);
}
.c-info-cover-box :deep(.c-info-cover) {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: var(--radius-image);
  object-fit: cover;
}
.c-info h1 {
  font-size: clamp(20px, 2.2vw, 26px);
  font-weight: 800;
  line-height: 1.3;
}
.c-info-sub {
  margin-top: 4px;
  font-size: 13.5px;
  color: var(--color-text-subtle);
}
.c-info-src {
  margin-top: 8px;
  font-size: 12.5px;
  color: var(--color-text-subtle);
}
.c-info-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}
.c-info-desc {
  margin-top: 12px;
  font-size: 14px;
  line-height: 1.75;
  color: var(--color-text-muted);
}
.c-info-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 16px;
}

.c-chapters {
  padding: 20px clamp(20px, 4vw, 28px);
}
.c-eps {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  max-height: 420px;
  overflow-y: auto;
}
@media (min-width: 640px) {
  .c-eps {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@media (min-width: 1024px) {
  .c-eps {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
}
.c-ep {
  overflow: hidden;
  padding: 9px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  font-size: 13.5px;
  font-weight: 500;
  color: var(--color-text-muted);
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition:
    background var(--dur-fast) var(--ease-out),
    border-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}
.c-ep:hover {
  border-color: var(--primary-line);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.c-ep.on {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-weight: 700;
}

/* ---- 阅读器：深色沉浸，图片是主体 ---- */
.c-reader {
  position: relative;
  min-height: 100dvh;
  /* 阅读外壳已经去掉了页面宽度限制和上下留白，这里只补工具栏的位置 */
  padding: 68px clamp(8px, 2vw, 24px) max(16px, env(safe-area-inset-bottom));
  /* 阅读背景固定深色，不跟亮色主题走 */
  background: #0e0f12;
  color: #e6e7ea;
}

.c-bar {
  position: fixed;
  top: 12px;
  left: 50%;
  z-index: 95;
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: 92vw;
  padding: 6px 8px 6px 12px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  background: rgba(24, 25, 30, 0.82);
  backdrop-filter: blur(12px);
  transform: translateX(-50%);
  transition: opacity var(--dur-normal) var(--ease-out);
}
.c-bar.dim {
  opacity: 0.28;
}
.c-bar:hover,
.c-bar:focus-within {
  opacity: 1;
}
.c-bar-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  font-size: 13px;
  font-weight: 600;
  color: #c9cbd1;
  transition: color var(--dur-fast) var(--ease-out);
}
.c-bar-btn:hover {
  color: #fff;
}
.c-bar-title {
  overflow: hidden;
  font-size: 12.5px;
  color: #9a9ca3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.c-mask {
  position: fixed;
  inset: 0;
  z-index: 97;
  background: #0006;
  touch-action: pan-y;
}
.c-set {
  position: fixed;
  top: 64px;
  max-height: calc(100dvh - 84px);
  overflow-y: auto;
  overscroll-behavior: contain;
  left: 50%;
  z-index: 96;
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(360px, 92vw);
  padding: 16px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--radius-panel);
  background: rgba(24, 25, 30, 0.94);
  backdrop-filter: blur(12px);
  transform: translateX(-50%);
}
.c-set-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.c-seg {
  display: flex;
  gap: 4px;
}
.c-seg button {
  height: 28px;
  padding-inline: 10px;
  border-radius: var(--radius-tag);
  background: rgba(255, 255, 255, 0.06);
  font-size: 12.5px;
  font-weight: 600;
  color: #c9cbd1;
}
.c-seg button.on {
  background: var(--color-primary);
  color: var(--on-primary);
}
.c-set-heading, .c-set-close { display: flex; align-items: center; }
.c-set-heading { justify-content: space-between; border-bottom: 1px solid #ffffff18; }
.c-set-close { width: 44px; height: 44px; justify-content: center; }
.c-set input[type=range] { min-width: 0; flex: 1; height: 36px; accent-color: var(--color-primary); }
.c-set .c-label { color: #c2c6d0; font-size: 13px; }
.c-set .chip { color: #e7ecf5; background: #ffffff12; min-height: 40px; }
.c-paged { min-height: calc(100dvh - 80px); }
.c-paged:not(.zoomed) { touch-action: pan-y pinch-zoom; }

.c-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 80px 0;
  font-size: 14px;
  color: #9a9ca3;
}

.c-pages {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.c-foot {
  width: fit-content;
  margin: 14px auto 0;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 999px;
  background: rgba(20, 21, 25, 0.62);
  backdrop-filter: blur(10px);
}
.c-nav {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  height: 32px;
  padding-inline: 12px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  color: #c9cbd1;
  transition: background 0.15s ease, color 0.15s ease;
}
.c-nav:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}
.c-nav:disabled {
  opacity: 0.35;
}

@media (max-width: 640px), (max-height: 500px) and (max-width: 960px) {
  .c-reader {
    padding-inline: 0;
  }
  .c-bar { width: calc(100vw - 24px); gap: 6px; padding-block: 2px; }
  .c-bar-title { flex: 1; text-align: center; }
  .c-bar-btn { min-width: 40px; justify-content: center; min-height: 40px; flex-shrink: 0; }
  .c-set {
    top: auto;
    bottom: 0;
    width: 100%;
    max-height: 90dvh;
    border-radius: 22px 22px 0 0;
    padding: 0 16px max(16px, env(safe-area-inset-bottom));
    gap: 10px;
    background: #1b1d24;
  }
  .c-set-heading { position: sticky; top: 0; background: #1b1d24; z-index: 1; }
  .c-set-row, .c-set-heading { flex: none; }
  .c-set-row { gap: 6px; }
  .c-set-row .c-label { min-width: 92px; }
  .c-seg button { height: 40px; padding-inline: 8px; }

  /* 触屏要够大：设计案 9.4「工具栏按钮足够大」「底部上一话/下一话区域适合触屏」 */
  .c-nav {
    height: 40px;
    min-width: 84px;
  }
}
.source-options { border-top: 1px solid var(--color-border); padding-block: 4px; }
.source-options summary { cursor: pointer; font-weight: 600; padding-block: 10px; }
.source-options label { justify-content: space-between; margin-bottom: 8px; overflow-wrap: anywhere; }
.source-options select { max-width: 55%; min-height: 40px; }
.source-options button { min-height: 40px; width: 100%; }

@media (max-width: 639px) {
  .c-detail { gap: 12px; }
  .c-info, .c-chapters { padding: 16px; }
  .c-info { display: grid; grid-template-columns: minmax(0, 26%) minmax(0, 1fr); gap: 12px; }
  .c-info-body { display: contents; }
  .c-info-cover-box { width: 100%; min-height: 0; }
  .c-summary { grid-column: 1 / -1; min-width: 0; overflow-wrap: anywhere; }
  .c-info-cover-box + .c-info-body .c-summary { grid-column: 2; }
  .c-info h1 { font-size: 18px; line-height: 1.4; }
  .c-info-body > :not(.c-summary) { grid-column: 1 / -1; margin-top: 0; }
  .c-info-actions { grid-row: 2; }
  .c-info-actions button { flex: 1; min-height: 46px; justify-content: center; }
  .c-info-tags button { min-height: 36px; max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
  .c-info-desc { overflow-wrap: anywhere; }
  .c-eps { margin-top: 12px; }
  .c-ep { min-height: 46px; }
}
@media (max-height: 500px) and (max-width: 960px) {
  .c-set { width: min(100%, 520px); max-height: 95dvh; }
}
</style>
