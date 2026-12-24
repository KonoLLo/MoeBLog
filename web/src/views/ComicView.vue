<script setup lang="ts">
import {loadSiteConfig} from "@/lib/siteConfig"
import {mediaPages,PAGE_SIZE} from '@/lib/mediaPages'
const sectionPool=mediaPages<Comic & {sourceKey:string}>(x=>JSON.stringify([x.sourceKey,x.id]))
const searchPool=mediaPages<Comic & {sourceKey:string}>(x=>JSON.stringify([x.sourceKey,x.id]))

import {measure,within} from '@/lib/mediaRuntime'
import { NextChapter, runSources } from '@/lib/mediaTasks'
import { confirmDialog } from '@/lib/confirm'
import {useShelf} from '@/lib/readerLocal'
import { computed,nextTick, onBeforeUnmount, onMounted, reactive, ref, toRaw, watch } from 'vue'
import {
  ArrowLeft,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Compass,
  LayoutGrid,
  Loader2,
  Settings2,
  Trash2,
  X,
} from 'lucide-vue-next'
import { api } from '@/lib/api'
import { useOwnerProgress } from '@/lib/ownerProgress'
import { toast } from '@/lib/toast'
import { immersive } from '@/lib/immersive'
import { isAbortError, RequestScope, throwIfAborted } from '@/lib/abort'
import { cacheDelete, cached, TTL } from '@/lib/sessionCache'
import { callSource, imagePipeline, loadSources, type Chapter, type Comic, type LoadedSource } from '@/lib/comicWorker'
import MediaCard from '@/components/MediaCard.vue'
import MediaRow from '@/components/MediaRow.vue'
import ComicImage from '@/components/ComicImage.vue'
import ComicPreview from '@/components/ComicPreview.vue'
import { exploreTarget, type ExploreTarget } from '@/lib/comicExploreTarget'
import { publicImageUrl } from '@/lib/legadoAddress'
import { stripOffset, swipeStep, nearChapterEnd, spreadStart, spreadEnd, adjacentSpread, coverRetainedIndices, verticalPageFits, verticalSwipeStep } from '@/lib/comicReading'
import { ComicPageCache } from '@/lib/comicPageCache'
import { comicSpecificKey, getComicSpecific, setComicSpecific, type ComicSpecificField, type ComicSpecificValues, type ComicSpecificPatch } from '@/lib/comicSpecificPrefs'
import SelectMenu from '@/components/SelectMenu.vue'
import PageNav from '@/components/PageNav.vue'
import BrowsePanel from '@/components/BrowsePanel.vue'
import { tapZone } from '@/lib/readerTap'
import BrowseHero from '@/components/BrowseHero.vue'
import DetailActions from '@/components/DetailActions.vue'
import BrowseBar from '@/components/BrowseBar.vue'
import SearchBar from '@/components/SearchBar.vue'
import ComicTagSearchBar from '@/components/ComicTagSearchBar.vue'
import { comicTagSuggestions } from '@/lib/comicTagSuggestions'
import { validatePublicSearch, selectedPublicSearchValues } from '@/lib/comicPublicSearch'
import { chapterDirectory, chapterGroupPages, chapterGroupSlice, chapterLocation } from '@/lib/comicChapterDirectory'
import ComicChapterGroupPicker from '@/components/ComicChapterGroupPicker.vue'

import { comicMapTagEntries } from '@/lib/comicMapTags'
import { mergeCategoryPreset, type CategoryPreset } from '@/lib/comicCategoryPreset'
import MediaGrid from '@/components/MediaGrid.vue'
import RecentList from '@/components/RecentList.vue'

import { chooseSearchSources, levelMap, loadSearchLevels, sourceLabel, type SourceLevels } from '@/lib/sourceSearch'

const sourceIds = new Map<string,number>()
const sourceLoginHints = reactive(new Map<string,boolean>())
interface SourceRow {
  preferences?:{settings?:Record<string,string|number|boolean>;search?:(string|null)[]}
  id:number
  source_key: string
  script: string
  has_token?: number | boolean
  has_cookie?: number | boolean
  is_special?: number | boolean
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
let allSourcesReady: Promise<void> = Promise.resolve()
/** 空字符串表示不限定书源，全部一起搜 */
const srcKey = ref('')
const levels = ref<SourceLevels>(new Map())
const searchedScope = ref('')

const q = ref('')

const booting = ref(true)
const searching = ref(false)
const err = ref('')

const results = ref<(Comic & { sourceKey: string })[]>([])

const detail = ref<Comic | null>(null)
const episodes = ref<Chapter[]>([])
// Only reverse clearly descending feeds. Preserve specials, grouped volumes and stable source IDs.
function readingOrder(list:Chapter[]){
  if(list.some(x=>x.group))return list
  const nums=list.map(x=>Number(x.title?.normalize('NFKC').match(/(?:第\s*)?(\d+(?:\.\d+)?)\s*[話话章回集]/)?.[1])).filter(Number.isFinite)
  if(nums.length>=2&&nums[0]>nums[nums.length-1]&&nums.every((n,i)=>!i||n<=nums[i-1]))return list.slice().reverse()
  return list
}
const chapterPage = ref(1)
const chapterGroup = ref(0)
const tocGroup=ref(0)
const tocPage=ref(1)
// Episodes are replaced as whole snapshots; avoid reactive subscriptions for
// every item in a very large directory. Only visible original rows are proxied.
const directory=computed(()=>chapterDirectory(toRaw(episodes.value)))
const descending = ref(false)
try { descending.value = localStorage.getItem('comic.chapter.desc') === '1' } catch {}
const chapterPages = computed(()=>chapterGroupPages(directory.value,chapterGroup.value,PAGE_SIZE))
const chapterIndices = computed(()=>chapterGroupSlice(directory.value,chapterGroup.value,chapterPage.value,PAGE_SIZE,descending.value))
const tocPages=computed(()=>chapterGroupPages(directory.value,tocGroup.value,PAGE_SIZE))
const tocIndices=computed(()=>chapterGroupSlice(directory.value,tocGroup.value,tocPage.value,PAGE_SIZE))
function selectChapterGroup(group:number){
  if(group<0||group>=directory.value.groups.length||!Number.isSafeInteger(group))return
  chapterGroup.value=group
  chapterPage.value=1
}
function selectTocGroup(group:number){
  if(group<0||group>=directory.value.groups.length||!Number.isSafeInteger(group))return
  tocGroup.value=group
  tocPage.value=1
  void nextTick(()=>{if(tocList.value)tocList.value.scrollTop=0})
}
function changeTocPage(page:number){
  if(!Number.isSafeInteger(page)||page<1||page>tocPages.value)return
  tocPage.value=page
  void nextTick(()=>{if(tocList.value)tocList.value.scrollTop=0})
}
function changeChapterPage(page:number){
  if(!Number.isSafeInteger(page)||page<1||page>chapterPages.value)return
  chapterPage.value=page
  void nextTick(()=>document.querySelector('.chapter-heading')?.scrollIntoView({block:'start'}))
}
function setChapterOrder(reverse:boolean){
  descending.value=reverse
  chapterPage.value=1
  try { localStorage.setItem('comic.chapter.desc',reverse?'1':'0') } catch {}
}
function locateEpisode(ep?:Chapter|null){
  const position=chapterLocation(directory.value,ep?episodes.value.indexOf(ep):-1,PAGE_SIZE,descending.value)
  chapterGroup.value=position.group
  chapterPage.value=position.page
}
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
const chromeVisible = ref(true)
// Session only: never included in the existing persisted reader preferences.
const immersivePageNumber = ref(true)
const tapToTurnPages = ref(true)
const reverseTapToTurnPages = ref(false)
const singleCover = ref(false)
const verticalSinglePage = ref(false)
const verticalFit = ref(false)
const specificKey = ref<string|null>(null)
const specificMode = ref<'global'|'specific'|'untilExit'>('global')
let specificPrepared = false
const specificEligible = computed(() => {
  const ctx=curComic.value, id=ctx&&sourceIds.get(ctx.sourceKey)
  return !!ctx&&id!=null&&levels.value.get(id)===false&&sourceLoginHints.get(ctx.sourceKey)===false
})
const coverAnchor = ref<number | null>(null)
const coverRetained = ref<number[]>([])
function clearCoverTransition() {
  const hadTransition=coverAnchor.value !== null
  coverAnchor.value = null
  coverRetained.value = []
  // An explicit seek to the same default spread can end retention without
  // changing page.value. Reuse its real decoded readiness instead of waiting
  // for a second ready event from the very same mounted images.
  if(hadTransition && !singleCover.value && rprefs.pages===2) {
    readyPages.clear()
    for(let i=page.value;i<spreadEnd(page.value,images.value.length,2,false);i++)
      if(decodedReaderPages.has(i))readyPages.add(i)
  }
}
const decodedReaderPages = reactive(new Set<number>())
function imageDecoded(index:number, valid:boolean) {
  if (valid) decodedReaderPages.add(index)
  else decodedReaderPages.delete(index)
}
const tocOpen = ref(false)
const tocList = ref<HTMLElement>()

import {choose} from '@/lib/discoveryRows'
import Discovery from '@/components/Discovery.vue'
const ownerProgress=useOwnerProgress<ProgressItem>('comic')
const shelf=useShelf('comic',ownerProgress)
function fillCovers(){
  void shelf.restoreCovers(async(entry,signal)=>{
    if(!sources.value.some(x=>x.key===entry.source)) await allSourcesReady
    if(signal.aborted)return
    if(!sources.value.some(x=>x.key===entry.source))return
    const listed=sections.value.flatMap(row=>row.items).find(x=>x.sourceKey===entry.source&&x.id===entry.id)
    return listed?.cover || (await callSource<Comic>(entry.source,'loadComicDetails',[entry.id],undefined,signal))?.cover
  })
}
const displayShelf = computed(()=>shelf.items.value.map(item=>{
  const progress=recent.value.find(r=>r.sourceKey===item.source&&r.comicId===item.id)
  return {...item,
    sub:progress?.ep ? item.sub+' · '+progress.ep:item.sub, resume:!!progress}
}))
async function resumeSaved(i:number) {
  const item=shelf.items.value[i]
  if (!sources.value.some(x=>x.key===item.source)) await allSourcesReady
  if (!bootScope.signal || bootScope.signal.aborted) return
  if (!sources.value.some(x=>x.key===item.source)) return toast('书源不可用','err')
  await openComic(item.source,item.id)
  if (curComic.value?.comicId===item.id && curComic.value?.sourceKey===item.source && stage.value==='detail' && recentEp.value) resumeComic()
}

async function openSaved(i:number) {
  const item=shelf.items.value[i]
  if (!sources.value.some(x=>x.key===item.source)) await allSourcesReady
  if (!bootScope.signal || bootScope.signal.aborted) return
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

async function openRecent(index: number) {
  const r = recent.value[index]
  if (!r) return
  if (!sources.value.some(x=>x.key===r.sourceKey)) await allSourcesReady
  if (bootScope.signal && !bootScope.signal.aborted) openComic(r.sourceKey, r.comicId)
}

const curSourceName = computed(() => sources.value.find((s) => s.key === srcKey.value)?.name || '')

const curComicSourceName = computed(() => {
  const key = curComic.value?.sourceKey
  if (!key) return ''
  return sources.value.find((s) => s.key === key)?.name || key
})

const sourceOptions = computed(() =>
  sources.value.length
    ? [
        { value: '', label: '全部书源（搜索普通源）' },
        ...sources.value.map((s) => ({ value: s.key, label: sourceLabel(s.name || s.key, levels.value.get(sourceIds.get(s.key) ?? 0)) })),
      ]
    : [],
)

// Suggestions only use the known enabled ordinary source and the current
// input. They are never gathered from search/shelf history or fetched.
const localTagSuggestions = computed(() => {
  const key = srcKey.value
  const id = sourceIds.get(key)
  if (!key || booting.value || loadingHome.value || id == null ||
      levels.value.get(id) !== false || sources.value.find(s=>s.key===key)?.tagSuggestions !== true) return undefined
  return comicTagSuggestions(q.value)
})

function readProgress(): Record<string, ProgressItem> {
  if (ownerProgress.active.value) return ownerProgress.recent.value
  try {
    const records = JSON.parse(localStorage.getItem(PROG_KEY) || '{}')
    if (!records || Array.isArray(records) || typeof records!=='object') return {}
    return Object.fromEntries(Object.entries<ProgressItem>(records).filter(([,item])=>item && Number.isFinite(item.at)))
  } catch {
    return {}
  }
}

function saveProgress(comicId: string, data: Partial<ProgressItem>) {
  if (ownerProgress.active.value) {
    ownerProgress.rememberRecent(JSON.stringify([data.sourceKey,comicId]), {...data,at:Date.now()} as ProgressItem)
    loadRecent()
    return
  }
  const all = readProgress()
  const key=JSON.stringify([data.sourceKey,comicId])
  if(all[comicId]?.sourceKey===data.sourceKey)delete all[comicId]
  all[key]={...data,at:Date.now()} as ProgressItem
  try { localStorage.setItem(PROG_KEY, JSON.stringify(all)) } catch {
    toast('本机空间不足或浏览器禁止保存，未能记录阅读进度','err')
    return
  }
  loadRecent()
}

function syncProgress(event: StorageEvent) {
  if (event.key===PROG_KEY || event.key===null) loadRecent()
}
watch([ownerProgress.active,ownerProgress.recent],()=>loadRecent())
onMounted(()=>window.addEventListener('storage',syncProgress))
onBeforeUnmount(()=>window.removeEventListener('storage',syncProgress))
function loadRecent() {
  recent.value = Object.values(readProgress())
    .sort((a, b) => b.at - a.at)
}

async function clearRecent() {
  if (!(await confirmDialog({ title: '清除阅读记录', text: '清除全部阅读记录？', okText: '清除', danger: true }))) return
  if (ownerProgress.active.value) {
    try { if(await ownerProgress.clear()) { loadRecent(); toast('已清除','ok') } } catch(e) { toast(e instanceof Error?e.message:'清除失败','err') }
    return
  }
  shelf.clearPositions()
  try { localStorage.removeItem(PROG_KEY) } catch {}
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
  displayTitle?: string
  type: string
}
interface SectionRow {
  key: string
  slot: number
  title: string
  items: (Comic & { sourceKey: string })[]
  jobs: RowJob[]
  sourceName?:string
  ranked?:boolean
}

const sections = ref<SectionRow[]>([])
const loadingHome = ref(false)
const homeErr = ref('')

/** 首页每行卡片数：一屏六七张，给够横向滑一会的量 */
const ROW_SIZE = 18


/** 书源自己定义的分类。explore 只有两三排，category 才是完整的分类树 */
interface CategoryFilter {
  label: string
  choices: {value:string; label:string}[]
  value: string
}
const catFilters = ref<CategoryFilter[]>([])
const catCatalog = ref<{src:LoadedSource; parts:CategoryPart[]}[]>([])

interface CategoryItem {
  moreTarget?: ExploreTarget
  categoryPreset?: CategoryPreset
  exploreJump?: true
  partTitle?:string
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

/** 某一行各源的第 N 页聚合起来；maxPage 取各源里最大的，anyMore 表示还有源能往后翻 */
async function fetchRow(jobs: RowJob[], page: number, signal: AbortSignal, fresh = false, publish?:(items:SectionRow['items'])=>void) {
  const items: (Comic & { sourceKey: string })[] = []
  let maxPage = 0
  let anyMore = false
  let lastError = ''

  type Result={comics?:Comic[];parts?:{title?:string;comics?:Comic[]}[];maxPage?:number|null}
  await runSources(jobs,signal,async j=>{
    try {
      return await measure('漫画',sourceIds.get(j.src.key)??0,'分区',()=>within(signal,12000,active=>callSource<Result>(
        j.src.key, ...(j.cat ? categoryRequest(j.cat, page) : ['__loadExplore', [j.index, page]] as [string,unknown[]]),
        undefined,active,{fresh})))
    } catch(e) {
      if(!isAbortError(e))lastError=String(e).includes('浏览器验证')?'源站要求浏览器验证，请切换漫画源':'部分分区不可用'
      throw e
    }
  },(value,j)=>{
    const list=value?.comics??value?.parts?.filter(p=>!j.cat?.partTitle||p.title===j.cat.partTitle).flatMap(p=>p.comics??[])??[]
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
      await catsReady
      throwIfAborted(signal)
      const candidates=catCatalog.value.map(({src,parts})=>({
        src,rows:choose(parts.slice().reverse().flatMap(p=>p.items),x=>x.label,x=>x.kind==='ranking'),
        alternatives:parts.flatMap(p=>p.items).map(item=>choose([item],x=>x.label,x=>x.kind==='ranking')[0]!)
      }))
      const rows:SectionRow[]=[]
      const seen=new Set<string>()
      for(const slot of [0,1]){
        const priority=(entry:typeof candidates[number])=>{
          const row=entry.rows[slot]
          if(!row)return -1
          if(slot===1)return row.ranked?2:0
          return /更新|上架/.test(row.title)?2:0
        }
        const pool=candidates.filter(entry=>entry.rows[slot]).sort((a,b)=>priority(b)-priority(a))
        const attempts=pool.slice(0,3).map(entry=>({src:entry.src,choice:entry.rows[slot]}))
        if(pool.length===1){
          const entry=pool[0]
          const others=entry.alternatives.filter(x=>!entry.rows.some(y=>y.value===x.value))
          if(slot===1)others.sort((a,b)=>Number(b.ranked)-Number(a.ranked))
          for(const choice of others.slice(0,2))attempts.push({src:entry.src,choice})
        }
        for(const {src,choice} of attempts){
          if(!choice)continue
          const jobs=[{src,index:-1,cat:choice.value}]
          const result=await fetchRow(jobs,1,signal,fresh).catch(e=>{
            if(String(e).includes('浏览器验证')&&candidates.length===1)throw e
            return null
          })
          if(seq!==homeSeq||signal.aborted)return
          if(!result?.items.length)continue
          const signature=src.key+JSON.stringify(result.items.map(x=>x.id))
          if(seen.has(signature))continue
          seen.add(signature)
          rows.push({key:src.key+'-'+slot,slot,title:choice.title||'探索',sourceName:src.name,ranked:choice.ranked,jobs,items:result.items.slice(0,ROW_SIZE)})
          sections.value=rows.slice()
          break
        }
      }
      if(!rows.length && candidates.length)homeErr.value='书源暂未返回可用内容'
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

async function retryHome() {
  if (!sources.value.length) await boot(true)
  if (bootScope.signal && !bootScope.signal.aborted) void reloadHome(true)
}
/* ---------- 分区页：点「查看全部」进来，网格 + 翻页 ---------- */

const sectionView = ref<{ slot: number; title: string } | null>(null)
const sectionJobs = ref<RowJob[]>([])
const sectionItems = ref<(Comic & { sourceKey: string })[]>([])
const sectionPage = ref(1)
const sectionMaxPage = ref(0)
const sectionHasNext = ref(false)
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
  }
  loadingSection.value = true
  try {
    const batch=await sectionPool(page,signal,async n=>{
      const r=await fetchRow(sectionJobs.value,n,signal)
      return {items:r.items,more:r.anyMore}
    })
    if(seq!==sectionSeq||signal.aborted)return
    sectionHasNext.value=batch.more
    sectionMaxPage.value=0
    if(page>1&&!batch.items.length)return
    sectionItems.value=batch.items
    sectionPage.value=page
  } catch (e) {
    if (isAbortError(e) || signal.aborted) return
    if (seq === sectionSeq) toast(e instanceof Error ? e.message : '这个分类加载失败', 'err')
  } finally {
    if (seq === sectionSeq && !signal.aborted) loadingSection.value = false
  }
}

function onMore(row: SectionRow) {
  const job = row.jobs.length === 1 ? row.jobs[0] : undefined
  if (job?.cat?.moreTarget && canExploreMore(job.src)) {
    catSource.value = job.src
    void openExploreMore(job.cat)
    return
  }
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
      const items: CategoryItem[] = []
      for(const x of list??[]){
        const item:CategoryItem={
        label: x.displayTitle || x.title || '全部漫画',
        category: '__explore',
        param: String(x.index),
        }
        // Open multi-part feeds lazily for a selected source. Reuse the cached response for each section.
        if(targets.length===1 && ['singlePageWithMultiPart','multiPartPage','mixed'].includes(x.type)){
          const data=await callSource<{parts?:{title?:string;comics?:Comic[];viewMore?:unknown}[]}>(s.key,'__loadExplore',[x.index,1],undefined,signal).catch(()=>null)
          const names=new Map<string,ExploreTarget|null>()
          for(const part of data?.parts??[]){
            if(typeof part.title==='string' && part.title && part.comics?.length)
              names.set(part.title,names.has(part.title) ? null : exploreTarget(part.viewMore))
          }
          if(names.size){
            for(const [name,target] of names)
              items.push({...item,label:name,partTitle:name,...(target ? {moreTarget:target} : {})})
            continue
          }
        }
        items.push(item)
      }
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

const BROWSE_PAGE_SIZE = PAGE_SIZE
const MAX_CAT_SOURCE_PAGES = 50

let catAccum: (Comic & { sourceKey: string })[] = []
let catSeen = new Set<string>()
let catNextSourcePage = 1
let catSourceDone = false
let catPoolItem: CategoryItem | null = null
let catPoolSource: LoadedSource | null = null
let catPresetSource: string|null = null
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
  return JSON.stringify([item.kind, item.category, item.param, item.options, item.categoryPreset, item.partTitle, item.exploreJump])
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
  if(page===1&&!opts?.retainFilters)catPresetSource=null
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
        loadingCat.value=false
        toast('此书源当前不可使用查看更多', 'info')
        return
      }
    } catch (error) {
      if (!signal.aborted && seq===catSeq) {
        loadingCat.value=false
        toast('无法确认书源状态，请重试', 'info')
      }
      return
    }
  }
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
      if(opts?.explicitPreset && item.categoryPreset && !item.exploreJump &&
         canCategoryPreset(src) && catSource.value?.key===src.key &&
         catParts.value.some(part=>part.items.includes(item))) {
        const result=mergeCategoryPreset(catFilters.value,item.categoryPreset)
        catFilters.value=result.filters
        if(result.applied)catPresetSource=src.key
        if(result.rejected)toast('此分类的预置筛选未被当前书源选项确认，使用默认筛选','info')
      }
    }
    const runPage = (sourcePage: number, fresh: boolean) => {
      const [method, args] = categoryRequest(item, sourcePage, catFilters.value.map(f => f.value))
      return callSource<{ comics?: Comic[]; parts?: { title?:string; comics?: Comic[] }[]; maxPage?: number | null }>(
        src.key, method, args, undefined, signal, {fresh})
    }
    while (catAccum.length < need && !catSourceDone && catNextSourcePage <= MAX_CAT_SOURCE_PAGES) {
      throwIfAborted(signal)
      const sourcePage = catNextSourcePage
      let r = await runPage(sourcePage, false)
      if (seq !== catSeq || signal.aborted) return
      const extract = (res: { comics?: Comic[]; parts?: { title?:string; comics?: Comic[] }[] } | null) =>
        (res?.comics ?? (res?.parts ?? []).filter(p=>!item.partTitle||p.title===item.partTitle).flatMap((x) => x.comics ?? [])).filter((c) => c.id)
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
  resetPublicSearch()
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

function loadSourceRows(signal?: AbortSignal, fresh = false) {
  if (fresh) cacheDelete('comic:sources:v6')
  return cached<SourceRow[]>(
    'comic:sources:v6',
    TTL.sources,
    async (runSignal) => {
      const d = await api<{ sources: SourceRow[] }>('/api/comic/sources?v=6', {
        signal: runSignal, cache: fresh ? 'reload' : 'default',
      })
      return d.sources || []
    },
    signal,
    (rows) => rows.length > 0,
  )
}

async function boot(fresh = false) {
  booting.value = true
  err.value = ''
  const signal = bootScope.next()
  let releaseFirst!: () => void
  const first = new Promise<void>(resolve => { releaseFirst = resolve })
  allSourcesReady = (async () => {
    try {
      // 配置和脚本并行获取；默认源先初始化，失败时自然尝试下一个。
      const [rows, cfg] = await Promise.all([loadSourceRows(signal, fresh), loadSiteConfig().catch(()=>null)])
      if (signal.aborted) return
      if (!rows.length) {
        err.value = '还没有添加漫画源。在后台「漫画源」里导入 Venera 的 .js 书源文件。'
        return
      }
      levels.value = levelMap(rows)
      const ids = new Map(rows.map(row => [row.source_key, row.id]))
      const order = new Map(rows.map((row, index) => [row.id, index]))
      const prioritized = [...rows].sort((a,b) => Number(String(b.id)===cfg?.comic_default)-Number(String(a.id)===cfg?.comic_default))
      sourceIds.clear()
      sourceLoginHints.clear()
      searchDefaults.clear()
      async function prepare(source: LoadedSource) {
        const id = ids.get(source.configuredKey ?? source.key)
        if (id != null) {
          sourceIds.set(source.key, id)
          const row=rows.find(row=>row.id===id)
          sourceLoginHints.set(source.key,!(row&&(row.has_token===0||row.has_token===false)&&(row.has_cookie===0||row.has_cookie===false)))
          searchDefaults.set(source.key, row?.preferences?.search??[])
        }
        thumbWorker[source.key] = false
        try { thumbWorker[source.key] = (await imagePipeline(source.key, signal)).thumb } catch { /* 原有直连回退 */ }
      }
      let firstSource: LoadedSource | undefined
      let firstPrepared: Promise<void> | undefined
      const res = await loadSources(
        prioritized.map(s => ({ key:s.source_key, script:s.script, settings:s.preferences?.settings, hasToken:!!s.has_token, hasCookie:!!s.has_cookie,
          ...((s.is_special===0||s.is_special===false) && (s.has_token===0||s.has_token===false) &&
             (s.has_cookie===0||s.has_cookie===false) ? {publicCategoryPresets:true as const} : {}) })),
        signal,
        source => {
          firstSource = source
          firstPrepared = prepare(source).then(() => {
            if (signal.aborted) return
            sources.value = [source]
            srcKey.value = source.key
            releaseFirst()
          })
        },
      )
      await firstPrepared
      if (signal.aborted) return
      // 保证每个源的封面管线已准备好再将它暴露给全源搜索和源切换。
      await Promise.allSettled(res.loaded.filter(s => s.key !== firstSource?.key).map(prepare))
      if (signal.aborted) return
      sources.value = res.loaded.slice().sort((a,b)=>(order.get(sourceIds.get(a.key)??0)??0)-(order.get(sourceIds.get(b.key)??0)??0))
      if (!firstSource) srcKey.value = (sources.value.find(s=>String(sourceIds.get(s.key))===cfg?.comic_default)??sources.value[0])?.key??''
      if (res.failed?.length) console.warn('部分书源加载失败', res.failed)
      if (!sources.value.length) err.value = '书源加载失败'
    } catch (e) {
      if (isAbortError(e) || signal.aborted) return
      if (!sources.value.length) err.value = e instanceof Error ? e.message : '书源加载失败'
      else console.warn('其他书源加载失败', e)
    } finally {
      releaseFirst()
    }
  })()
  await first
  if (!signal.aborted) booting.value = false
}

/**
 * 搜索。默认所有书源一起搜——不少书源压根没实现 search，
 * 只试一个源的话经常什么都搜不到。分批并发，失败或没结果的源直接跳过。
 * 翻页时每个源各取自己的第 N 页。
 */
const searchDefaults = new Map<string,(string|null)[]>()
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
        latest.get(selected)) await allSourcesReady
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

function groupedTags(tags: Comic['tags']) {
  const entries = comicMapTagEntries(tags)??(Array.isArray(tags) ? [['', tags] as const] : Object.entries(tags ?? {}))
  return entries.flatMap(([namespace, values]) => {
    if (!Array.isArray(values)) return []
    const labels = [...new Set(values.filter(v => typeof v === 'string' && v.trim()))]
    const names: Record<string,string> = { author:'作者', authors:'作者', artist:'画师', artists:'画师', genre:'题材', genres:'题材', tags:'标签' }
    return labels.length ? [{ namespace, title:Object.hasOwn(names,namespace.toLowerCase())?names[namespace.toLowerCase()]:namespace, labels }] : []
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
const tagPool=mediaPages<Comic>(x=>String(x.id))
const tagResults = ref<TagResults | null>(null)
const recommended = computed(() => relatedComics(detail.value?.recommend, curComic.value?.comicId ?? ''))
const related = computed(() => tagResults.value?.list ?? recommended.value.slice(0,6))
// The original detail model supplies its full Related list. Keep the six
// existing image cards; additional entries are local text-only navigation,
// never a new cover load, dynamic source callback, or cross-source target.
const RECOMMEND_PAGE_SIZE=6, RECOMMEND_LIMIT=240, RECOMMEND_SCAN=1024
const recommendationPage=ref(0)
const recommendationMore = computed(() => {
  const ctx=curComic.value
  const items:{id:string;title:string}[]=[]
  if(!ctx||!specificEligible.value||!sources.value.some(s=>s.key===ctx.sourceKey))return {items,limited:false}
  const rows=recommended.value
  const bound=Math.min(rows.length,6+RECOMMEND_SCAN)
  const own=(row:Comic,key:string)=>Object.getOwnPropertyDescriptor(toRaw(row),key)
  for(let i=6;i<bound;i++){
    const row=rows[i]
    if(!row||typeof row!=='object')continue
    const idField=own(row,'id'), sourceField=own(row,'sourceKey'), titleField=own(row,'title')
    if(!idField||!Object.hasOwn(idField,'value'))continue
    if(sourceField&&(!Object.hasOwn(sourceField,'value')||sourceField.value!==ctx.sourceKey))continue
    const id=idField.value
    if(typeof id!=='string'||!id||id.length>512||id!==id.trim()||id.includes('://')||/[\u0000-\u001f\u007f\\]/.test(id)||/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(id))continue
    const raw=titleField&&Object.hasOwn(titleField,'value')?titleField.value:null
    const title=typeof raw==='string'&&raw.length<=512&&raw.trim()&&!/[\u0000-\u001f\u007f]/.test(raw)?raw:id
    if(items.length>=RECOMMEND_LIMIT)return {items,limited:true}
    items.push({id,title})
  }
  return {items,limited:rows.length>bound}
})
const recommendationPages=computed(()=>Math.ceil(recommendationMore.value.items.length/RECOMMEND_PAGE_SIZE))
const shownRecommendationPage=computed(()=>Math.min(recommendationPage.value,recommendationPages.value))
const recommendationRows=computed(()=>{
  const page=shownRecommendationPage.value
  return page?recommendationMore.value.items.slice((page-1)*RECOMMEND_PAGE_SIZE,page*RECOMMEND_PAGE_SIZE):[]
})
function changeRecommendationPage(page:number) {
  if(!tagResults.value&&Number.isInteger(page)&&page>=1&&page<=recommendationPages.value)recommendationPage.value=page
}
function openRecommendation(id:string) {
  const ctx=curComic.value
  if(!ctx||tagResults.value||!recommendationRows.value.some(row=>row.id===id))return
  void openComic(ctx.sourceKey,id)
}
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
    const {items:rows,more}=await tagPool(page,signal,async n=>{
      const [method,args] = categoryRequest(target,n)
      const result = await callSource<{comics?:Comic[];maxPage?:number}>(ctx.sourceKey,method,args,undefined,signal)
      return {items:relatedComics(result?.comics??[],ctx.comicId),more:result?.maxPage==null||n<result.maxPage}
    })
    if (signal.aborted) return
    if (!rows.length && page > 1 && tagResults.value) {
      tagResults.value.more = false
      tagResults.value.max = page - 1
      return
    }
    tagResults.value = {target,page,list:rows,max:0,more}
    await nextTick()
    if (!signal.aborted) relatedPanel.value?.scrollIntoView({block:'start', behavior:'instant'})
  } catch (error) {
    if (!signal.aborted) toast(error instanceof Error ? error.message : '标签加载失败','err')
  } finally {
    if (!signal.aborted) tagBusy.value = false
  }
}

function detailPosition() {
  return {top:window.scrollY, group:chapterGroup.value, page:chapterPage.value, chapters:document.querySelector('.c-eps')?.scrollTop ?? 0}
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
let beforeDetail = {top:0, group:0, page:1, chapters:0}
let beforeReader = {top:0, group:0, page:1, chapters:0}
const historyStack: {ctx:ReaderContext; info:Comic; chapters:Chapter[]; tags:TagResults|null; recommendationPage:number; position:ReturnType<typeof detailPosition>}[] = []

let openToken = 0

async function openComic(sourceKey: string, comicId: string, retry = false) {
  // 从分区页/结果页/浏览页点进来的，返回时还回原列表，不把人丢回首页
  const token = ++openToken
  const signal = detailScope.next()
  readerScope.abort()
  prefetchScope.abort()
  if (!retry && stage.value === 'detail' && detail.value && curComic.value) {
    historyStack.push({ctx:curComic.value, info:detail.value, chapters:episodes.value,
      tags:tagResults.value, recommendationPage:recommendationPage.value, position:detailPosition()})
    if (historyStack.length > 12) historyStack.shift()
  } else if (!retry) {
    historyStack.length = 0
    beforeDetail = detailPosition()
    fromStage.value =
      stage.value === 'section' || stage.value === 'results' || stage.value === 'browse' ? stage.value : 'home'
    stage.value = 'detail'
  }
  closeTags()
  recommendationPage.value=0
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
    episodes.value = readingOrder(eps?.episodes ?? [])
    locateEpisode(recentEp.value)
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

// Preview itself never accesses the reader pipeline. An explicit click may use
// the existing ordinary single-chapter reader, not a new proxy or media route.
const canJumpPreview = computed(() => {
  const ctx=curComic.value
  return !!ctx && episodes.value.length===1 && episodes.value[0].single===true &&
    levels.value.get(sourceIds.get(ctx.sourceKey)??0)===false && sourceLoginHints.get(ctx.sourceKey)===false
})

function jumpPreview(index:number){
  if(!canJumpPreview.value||!Number.isSafeInteger(index)||index<0)return
  void openReader(episodes.value[0],false,false,index)
}

async function openReader(ep: Chapter, resume=false, fromEnd=false, previewIndex?:number) {
  stopAuto()
  saveImagePosition()
  readingKey.value=''
  pendingOffset = null
  swipe = null
  clearTimeout(scrollTimer)
  scrollTimer = undefined
  const ctx = curComic.value
  if (!ctx) return
  if(previewIndex!==undefined&&(!canJumpPreview.value||!Number.isSafeInteger(previewIndex)||previewIndex<0))return
  const entering = stage.value !== 'reader'||!specificPrepared
  if(entering)specificPrepared=false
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
  tocOpen.value = false
  chromeVisible.value = true
  err.value = ''
  try {
    await ownerProgress.ready
    if(seq!==readerSeq||signal.aborted)return
    if (entering) {
      const key=await comicSpecificKey(ctx.sourceKey,ctx.comicId,specificEligible.value,specificEligible.value)
      if(seq!==readerSeq||signal.aborted)return
      applyReaderSpecific(specificEligible.value?key:null)
      specificPrepared=true
    }
    const [r, pipelineReady] = await Promise.all([
      prefetchScope.take(episodeKey(ctx, ep), signal, (active) => fetchEpisode(ctx, ep, active)),
      imagePipelineFor(ctx.sourceKey, signal),
    ])
    if (seq !== readerSeq || signal.aborted) return
    if (!r?.images?.length) throw new Error('书源未返回有效图片，请重试或切换章节。')
    if(previewIndex!==undefined&&(pipelineReady||previewIndex>=r.images.length||!publicImageUrl(r.images[previewIndex]))){
      // Do not guess a page or trigger protected/opaque image handling from preview.
      loadingEp.value=false
      stage.value='detail'
      restorePosition(beforeReader)
      toast('此预览无法确认对应的公开正文页，请使用普通阅读入口','err')
      return
    }
    images.value = r.images
    imageWorker.value = pipelineReady
    if (images.value.length) saveProgress(ctx.comicId, {
      title: detail.value?.title || ctx.comicId,
      sourceKey: ctx.sourceKey,
      comicId: ctx.comicId,
      ep: ep.title || '',
      epKey: episodeKey(ctx, ep),
    })
    const key=episodeKey(ctx,ep)
    const offset=previewIndex ?? (resume ? shelf.positions.value[key]||0 : 0)
    page.value = spreadStart(fromEnd ? images.value.length - 1 : offset, images.value.length, rprefs.pages, singleCover.value)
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
    if (previewIndex !== undefined) {
      loadingEp.value = false
      stage.value = 'detail'
      restorePosition(beforeReader)
      toast('无法确认此预览对应的公开正文页，请重试或使用普通阅读入口。','err')
      return
    }
    if (seq === readerSeq) err.value = e instanceof Error ? e.message : '加载图片失败'
  } finally {
    if (seq === readerSeq && !signal.aborted) loadingEp.value = false
  }
}

const originalReader = computed(() => {
  const comic = curComic.value
  const ep = String(curEp.value?.id ?? '')
  if (!comic || !/^\d+$/.test(comic.comicId) || !/^\d+$/.test(ep)) return ''
  if (comic.sourceKey === 'comicabc') return 'https://www.8comic.com/online/new-' + comic.comicId + '.html?ch=' + ep
  if (comic.sourceKey === 'bilimanga') return 'https://www.bilimanga.net/read/' + comic.comicId + '/' + ep + '.html'
  return ''
})

function retryEpisode() {
  prefetchScope.abort()
  if (curEp.value) void openReader(curEp.value, true)
}

/**
 * 每个源的图片管线要不要走 Worker，整场阅读都不会变。
 * comicWorker 里有按源的会话缓存，这里不再额外缓存 Promise，免得中止时把失败态留住。
 */
async function imagePipelineFor(sourceKey: string, signal?: AbortSignal) {
  // Bilimanga needs the chapter Referer and AVIF validation even for the first image.
  if (sourceKey === 'bilimanga') return true
  // GoDa 图床不带站内 Referer 会返回 200 的防盗链占位图，必须走 Worker 带源请求头
  if (sourceKey === 'goda') return true
  try {
    return (await imagePipeline(sourceKey, signal)).image
  } catch (e) {
    if (signal?.aborted || isAbortError(e)) throw e
    // Unknown is not a source declaration of no image hook. Do not fall back
    // to an unprocessed URL or use an unverified static preview as a reader.
    throw new Error('无法确认漫画图片处理方式，请重试。')
  }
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
      !nearChapterEnd(page.value, images.value.length, spreadEnd(page.value,images.value.length,rprefs.pages,singleCover.value)-page.value)) return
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
    chapterGroup.value=Math.min(previous.position.group,Math.max(0,directory.value.groups.length-1))
    chapterPage.value=Math.min(previous.position.page||1,Math.max(1,chapterPages.value))
    tagResults.value = previous.tags
    recommendationPage.value=previous.recommendationPage
    err.value = ''
    restorePosition(previous.position)
    return
  }
  recommendationPage.value=0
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
    specificPrepared=false
    specificKey.value=null
    specificMode.value='global'
    pageCache.clear()
    readerScope.abort()
    prefetchScope.abort()
    setOpen.value = false
    tocOpen.value = false
    chromeVisible.value = true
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

function openToc() {
  setOpen.value = false
  const position=chapterLocation(directory.value,epIndex.value,PAGE_SIZE)
  tocGroup.value=position.group
  tocPage.value=position.page
  tocOpen.value = true
  void nextTick(() => {
    const root = tocList.value
    if (!root) return
    const el = root.querySelector<HTMLElement>('[aria-current="true"]')
    if (el) root.scrollTop = Math.max(0, el.offsetTop - root.clientHeight / 2 + el.clientHeight / 2)
  })
}
function pickEpisode(e: Chapter) {
  tocOpen.value = false
  void openReader(e)
}
function openSettings() {
  if(!specificPrepared)return
  tocOpen.value = false
  setOpen.value = true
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
  locateEpisode(curEp.value)
  const sameDirectoryPage=beforeReader.group===chapterGroup.value&&beforeReader.page===chapterPage.value
  restorePosition({...beforeReader,chapters:sameDirectoryPage?beforeReader.chapters:0})
  images.value = []
  setOpen.value = false
  tocOpen.value = false
  chromeVisible.value = true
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
const autoPageSeconds=ref(5)
let scrollTimer:number|undefined
const strip = ref<HTMLElement | null>(null)
let pendingOffset: {index:number; fraction:number} | null = null
let autoFrame = 0
let autoPageTimer:number|undefined
let autoPageElapsed=0
let autoPageLast=0
let autoPageWasReady=false
function resetAutoPageClock() {
  autoPageElapsed=0
  autoPageWasReady=false
  autoPageLast=performance.now()
}
function stopAuto() {
  auto.value = false
  cancelAnimationFrame(autoFrame)
  clearTimeout(autoPageTimer)
  autoPageTimer=undefined
  resetAutoPageClock()
}
// Auto-turn must not skip unread long, zoomed or failed images. Reuse the
// conservative existing viewport-fit contract on every visible spread image.
function autoVisibleSpread() {
  if(document.hidden||setOpen.value||tocOpen.value||loadingEp.value||err.value||rprefs.zoom!==100)return false
  const viewport=window.visualViewport,root=document.scrollingElement,container=strip.value?.parentElement
  if(!viewport||!root||!container||!images.value.length)return false
  const end=spreadEnd(page.value,images.value.length,rprefs.pages,singleCover.value)
  if(end<=page.value)return false
  for(let i=page.value;i<end;i++){
    const image=strip.value?.querySelector<HTMLImageElement>('[data-image-index="'+i+'"] img')
    if(!decodedReaderPages.has(i)||!image?.complete||!image.naturalWidth||!image.naturalHeight||
      !verticalPageFits({width:viewport.width,height:viewport.height,scale:viewport.scale,
        offsetLeft:viewport.offsetLeft,offsetTop:viewport.offsetTop,scrollWidth:root.scrollWidth,
        scrollHeight:root.scrollHeight,scrollLeft:root.scrollLeft,scrollTop:root.scrollTop,
        image:image.getBoundingClientRect(),container:container.getBoundingClientRect()}))return false
  }
  return true
}
function scheduleAutoPage() {
  clearTimeout(autoPageTimer)
  autoPageTimer=undefined
  resetAutoPageClock()
  // Do not wake the timer while hidden or either reader drawer is open.
  if(auto.value&&rprefs.pages&&!document.hidden&&!setOpen.value&&!tocOpen.value)
    autoPageTimer=window.setTimeout(tickAutoPage,250)
}
function tickAutoPage() {
  autoPageTimer=undefined
  if(!auto.value||stage.value!=='reader'||!rprefs.pages||err.value)return stopAuto()
  if(document.hidden||setOpen.value||tocOpen.value)return resetAutoPageClock()
  const next=adjacentSpread(page.value,images.value.length,rprefs.pages,1,singleCover.value)
  // Stop at the final spread. Do not use the manual cross-chapter path.
  if(!loadingEp.value&&next>=images.value.length)return stopAuto()
  const now=performance.now(),dt=Math.max(0,Math.min(500,now-autoPageLast))
  autoPageLast=now
  if(autoVisibleSpread()){
    if(autoPageWasReady)autoPageElapsed+=dt
    autoPageWasReady=true
    const interval=autoPageSeconds.value
    if(Number.isInteger(interval)&&interval>=1&&interval<=20&&autoPageElapsed>=interval*1000){
      autoPageElapsed=0
      goPage(1,true)
      autoPageWasReady=false
      if(adjacentSpread(page.value,images.value.length,rprefs.pages,1,singleCover.value)>=images.value.length)return stopAuto()
    }
  }else {autoPageElapsed=0;autoPageWasReady=false}
  if(auto.value)autoPageTimer=window.setTimeout(tickAutoPage,250)
}
function toggleAuto() {
  if (auto.value) return stopAuto()
  if(rprefs.pages){
    if(stage.value!=='reader'||loadingEp.value||err.value||!images.value.length||
      adjacentSpread(page.value,images.value.length,rprefs.pages,1,singleCover.value)>=images.value.length)return
    auto.value=true
    scheduleAutoPage()
    return
  }
  pendingOffset = null
  auto.value = true
  let last = performance.now(), carry = 0
  function tick(now:number) {
    if (!auto.value || stage.value !== 'reader') return stopAuto()
    const elapsed = Math.max(0, Math.min(80, now - last))
    last = now
    if (!document.hidden && !setOpen.value && !tocOpen.value) {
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
  let offset = coverAnchor.value ?? page.value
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
  if (tocOpen.value || setOpen.value || event.timeStamp < ignoreClickUntil) return
  const vertical = verticalGestureActive()
  const zone = tapZone(event,vertical)
  if (zone === null) return
  if (rprefs.pages && zone) {
    if (rprefs.zoom !== 100) return
    if (tapToTurnPages.value) goPage(zone * (vertical ? 1 : rprefs.rtl ? -1 : 1) * (reverseTapToTurnPages.value ? -1 : 1))
    else chromeVisible.value = !chromeVisible.value
    return
  }
  if (zone === 0) chromeVisible.value = !chromeVisible.value
}

let swipe: {x:number; y:number; at:number; vertical:boolean; page:number} | null = null
let ignoreClickUntil = 0
function swipeStart(e:TouchEvent) {
  swipe = null
  if (tocOpen.value || setOpen.value || e.touches.length !== 1 ||
      (window.visualViewport?.scale ?? 1) > 1 ||
      (e.target as Element).closest('a,button,input,select,textarea,[role="button"]')) return
  const t = e.touches[0]
  if (t.clientX < 24 || t.clientX > innerWidth - 24) return
  const vertical=verticalGestureActive()
  if(vertical && (t.clientY<24 || t.clientY>(window.visualViewport?.height ?? innerHeight)-24))return
  swipe = {x:t.clientX,y:t.clientY,at:e.timeStamp,vertical,page:page.value}
}
function swipeEnd(e:TouchEvent) {
  const start = swipe
  swipe = null
  if (!start || e.touches.length || !e.changedTouches.length || tocOpen.value || setOpen.value) return
  const t = e.changedTouches[0]
  const dx = t.clientX - start.x
  const dy = t.clientY - start.y
  if (Math.hypot(dx, dy) > 12) ignoreClickUntil = e.timeStamp + 400
  if (!rprefs.pages || rprefs.zoom !== 100 || (window.visualViewport?.scale ?? 1) > 1) return
  if(start.vertical && (!verticalGestureActive() || start.page !== page.value))return
  const step = start.vertical
    ? verticalSwipeStep(dx,dy,e.timeStamp-start.at,window.visualViewport?.height ?? innerHeight)
    : swipeStep(dx, dy, e.timeStamp - start.at, innerWidth, rprefs.rtl)
  if (step) {
    if (e.cancelable) e.preventDefault()
    else ignoreClickUntil = e.timeStamp + 350
    goPage(step)
  }
}

function goPage(delta:number,automatic=false) {
  if(!automatic&&rprefs.pages&&auto.value)stopAuto()
  const next=adjacentSpread(page.value,images.value.length,rprefs.pages,delta,singleCover.value)
  if(next<0||next>=images.value.length){
    if(automatic)return stopAuto()
    return stepEpisode(delta, delta < 0)
  }
  clearCoverTransition()
  page.value=next
  positionReader()
  saveImagePosition()
  maybePrepareNext()
}
const seekPreview = ref<number | null>(null)
async function seekImage(event:Event) {
  seekPreview.value = null
  stopAuto()
  clearCoverTransition()
  page.value = spreadStart(Number((event.target as HTMLInputElement).value) - 1,images.value.length,rprefs.pages,singleCover.value)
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
  const anchor=coverAnchor.value ?? page.value
  clearCoverTransition()
  page.value = spreadStart(anchor, images.value.length, n, singleCover.value)
  rprefs.pages=n
  savePrefs('pages')
  await nextTick()
  positionReader()
}
function toggleSingleCover() {
  if (rprefs.pages !== 2 || loadingEp.value || err.value || !images.value.length) return
  stopAuto()
  // Freeze the currently mounted, successfully decoded images through the
  // user-initiated regrouping. Their unchanged keys retain the actual img/Blob.
  // Repeated toggles use the original logical image anchor, never drift.
  const anchor = coverAnchor.value ?? page.value
  coverRetained.value = coverRetainedIndices(anchor,images.value.length,
    pages.value.filter(p=>decodedReaderPages.has(p.i)).map(p=>p.i))
  coverAnchor.value = anchor
  singleCover.value = !singleCover.value
  savePrefs('singleCover')
  page.value = spreadStart(anchor,images.value.length,rprefs.pages,singleCover.value)
}
function readerVisibility() {
  if(auto.value&&rprefs.pages)scheduleAutoPage()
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
watch([images, () => rprefs.pages], () => {decodedReaderPages.clear();clearCoverTransition()}, { flush: 'sync' })
const readyPages = reactive(new Set<number>())
watch([images, page, () => rprefs.pages], () => readyPages.clear(), { flush: 'sync' })
const pages = computed(() => {
  const count = rprefs.pages
  const start = count ? page.value : 0
  const end = count ? spreadEnd(start,images.value.length,count,singleCover.value) : images.value.length
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  // Preserve the existing readiness gate by default. A cover regroup can reuse
  // current decoded nodes without a second ready event, so check their actual
  // decoded state only in the cover/transition modes.
  let currentReady = readyPages.size === end - start
  if (count === 2 && (singleCover.value || coverAnchor.value !== null)) {
    currentReady = end > start
    for(let i=start;i<end;i++) if(!decodedReaderPages.has(i))currentReady=false
  }
  const ahead = count && currentReady && !connection?.saveData && !document.hidden
  const limit = ahead ? spreadEnd(end,images.value.length,count,singleCover.value) : end
  const rows=images.value.slice(start,limit).map((url,offset)=>({url,i:start+offset,ahead:start+offset>=end}))
  if (count !== 2 || coverAnchor.value === null) return rows
  // Only retain previously mounted/decoded, bounded neighbours; never mount
  // a missing historical image merely to keep it hidden.
  const indices=new Set(rows.map(row=>row.i))
  for(const i of coverRetained.value) {
    if(indices.has(i)||!decodedReaderPages.has(i))continue
    rows.push({url:images.value[i],i,ahead:true})
  }
  return rows.sort((a,b)=>a.i-b.i)
})
const pageLabel = computed(() => {
  const len = images.value.length
  if (!len) return ''
  const start = Math.min(len, page.value + 1)
  const end=spreadEnd(page.value,len,rprefs.pages,singleCover.value)
  if (rprefs.pages === 2 && end > start) return `${start}–${end}`
  return String(start)
})
const showImmersivePage = computed(() => {
  if (!immersivePageNumber.value || chromeVisible.value || loadingEp.value || err.value ||
      !images.value.length || !Number.isInteger(page.value) || page.value < 0 || page.value >= images.value.length) return false
  for(let i=page.value;i<spreadEnd(page.value,images.value.length,rprefs.pages,singleCover.value);i++)
    if(!decodedReaderPages.has(i)) return false
  return true
})
const progressPct = computed(() => {
  const len = images.value.length
  if (!len) return 0
  if (rprefs.pages) return Math.min(100, Math.max(0, (spreadEnd(page.value,len,rprefs.pages,singleCover.value) / len) * 100))
  return Math.min(100, Math.max(0, (page.value / Math.max(1, len - 1)) * 100))
})
const setOpen = ref(false)
watch([setOpen,tocOpen,autoPageSeconds],()=>{if(auto.value&&rprefs.pages)scheduleAutoPage()},{flush:'sync'})
const verticalRequested = computed(() => verticalSinglePage.value && rprefs.pages===1 && rprefs.zoom===100 &&
  stage.value==='reader' && !loadingEp.value && !err.value && !setOpen.value && !tocOpen.value &&
  decodedReaderPages.has(page.value))
const verticalPageActive = computed(() => verticalRequested.value && verticalFit.value)
function measureVerticalFit() {
  if(!verticalRequested.value)return false
  const viewport=window.visualViewport, root=document.scrollingElement, container=strip.value?.parentElement
  const image=strip.value?.querySelector<HTMLImageElement>('[data-image-index="'+page.value+'"] img')
  // Require the modern viewport geometry, real decoded image and actual
  // visible page. If any measurement is unavailable, retain native scroll.
  if(!viewport||!root||!container||!image||!image.complete||!image.naturalWidth||!image.naturalHeight)return false
  return verticalPageFits({width:viewport.width,height:viewport.height,scale:viewport.scale,
    offsetLeft:viewport.offsetLeft,offsetTop:viewport.offsetTop,scrollWidth:root.scrollWidth,
    scrollHeight:root.scrollHeight,scrollLeft:root.scrollLeft,scrollTop:root.scrollTop,
    image:image.getBoundingClientRect(),container:container.getBoundingClientRect()})
}
function verticalGestureActive() {
  // Verify actual geometry again at input time. No gesture takes over if
  // viewport or image changed since the last observer update.
  if(!verticalPageActive.value || !strip.value?.parentElement?.classList.contains('vertical-page-fit'))return false
  const fits=measureVerticalFit()
  if(!fits)verticalFit.value=false
  return fits
}
watch([verticalRequested,page,images,()=>rprefs.width,strip],(_values,_old,cleanup)=>{
  // Revoke measured fit synchronously on page/size/setting changes.
  verticalFit.value=false
  if(!verticalRequested.value||typeof ResizeObserver==='undefined'||!window.visualViewport)return
  const viewport=window.visualViewport
  let live=true, frame=0
  let observer:ResizeObserver|undefined
  const schedule=()=>{
    verticalFit.value=false
    cancelAnimationFrame(frame)
    frame=requestAnimationFrame(()=>{if(live)verticalFit.value=measureVerticalFit()})
  }
  window.addEventListener('resize',schedule,{passive:true})
  window.addEventListener('scroll',schedule,{passive:true})
  viewport.addEventListener('resize',schedule,{passive:true})
  viewport.addEventListener('scroll',schedule,{passive:true})
  void nextTick(()=>{
    if(!live)return
    const container=strip.value?.parentElement
    const image=strip.value?.querySelector<HTMLImageElement>('[data-image-index="'+page.value+'"] img')
    if(!container||!image)return
    observer=new ResizeObserver(schedule)
    observer.observe(container)
    observer.observe(image)
    if(document.scrollingElement)observer.observe(document.scrollingElement)
    schedule()
  })
  cleanup(()=>{
    live=false
    cancelAnimationFrame(frame)
    observer?.disconnect()
    window.removeEventListener('resize',schedule)
    window.removeEventListener('scroll',schedule)
    viewport.removeEventListener('resize',schedule)
    viewport.removeEventListener('scroll',schedule)
    verticalFit.value=false
  })
},{flush:'sync'})

watch([setOpen, tocOpen], ([settingsOpen, toc], _, cleanup) => {
  seekPreview.value = null
  if (!settingsOpen && !toc) return
  const root = document.documentElement
  const previous = root.style.overflow
  root.style.overflow = 'hidden'
  cleanup(() => { root.style.overflow = previous })
})

// Keep the existing global persisted fields and session-only controls
// separate from any explicitly chosen work-specific patch.
const globalReader = {...rprefs,immersivePageNumber:true,tapToTurnPages:true,reverseTapToTurnPages:false,singleCover:false,verticalSinglePage:false}
function currentReader():ComicSpecificValues {
  return {...rprefs,immersivePageNumber:immersivePageNumber.value,tapToTurnPages:tapToTurnPages.value,reverseTapToTurnPages:reverseTapToTurnPages.value,
    singleCover:singleCover.value,verticalSinglePage:verticalSinglePage.value}
}
function applyReaderSpecific(key:string|null) {
  let patch:ComicSpecificPatch|undefined
  specificKey.value=key
  specificMode.value='global'
  if(key){
    try { patch=getComicSpecific(localStorage,key) }
    catch { specificKey.value=null; toast('本机作品设置无法读取，已使用全局设置','err') }
  }
  if(patch!==undefined)specificMode.value='specific'
  const next={...globalReader,...patch}
  Object.assign(rprefs,{pages:next.pages,rtl:next.rtl,zoom:next.zoom,width:next.width,gap:next.gap,autoHide:next.autoHide})
  immersivePageNumber.value=next.immersivePageNumber
  tapToTurnPages.value=next.tapToTurnPages
  reverseTapToTurnPages.value=next.reverseTapToTurnPages
  singleCover.value=next.singleCover
  verticalSinglePage.value=next.verticalSinglePage
}
function enableSpecific() {
  const key=specificKey.value
  if(!specificEligible.value||!key||specificMode.value!=='global')return
  try { setComicSpecific(localStorage,key,{}); specificMode.value='specific' }
  catch { toast('本机作品设置保存失败，仍使用全局设置','err') }
}
function clearSpecific() {
  const key=specificKey.value
  if(!specificEligible.value||!key||specificMode.value!=='specific')return
  try { setComicSpecific(localStorage,key,null); specificMode.value='untilExit' }
  catch { toast('未能清除本机作品设置，请重试','err') }
}
function loadPrefs() {
  try {
    const value=JSON.parse(localStorage.getItem(PREF_KEY)||'{}')
    // Preserve the existing numeric widths and all valid legacy global settings.
    if(value&&typeof value==='object'&&!Array.isArray(value)){
      for(const field of ['pages','zoom','width','gap'] as const)
        if(typeof value[field]==='number'&&Number.isFinite(value[field]))rprefs[field]=value[field]
      for(const field of ['rtl','autoHide'] as const)
        if(typeof value[field]==='boolean')rprefs[field]=value[field]
    }
  } catch { /* use defaults */ }
  Object.assign(globalReader,rprefs)
}
function savePrefs(field:ComicSpecificField) {
  if(!specificPrepared)return
  const current=currentReader()
  if(specificMode.value==='untilExit')return
  if(specificMode.value==='specific'){
    if(!specificEligible.value||!specificKey.value)return
    try { setComicSpecific(localStorage,specificKey.value!,{[field]:current[field]}) }
    catch { toast('本机作品设置未保存，仅本次阅读生效','err') }
    return
  }
  Object.assign(globalReader,{[field]:current[field]})
  if(field==='pages'||field==='rtl'||field==='zoom'||field==='width'||field==='gap')
    try { localStorage.setItem(PREF_KEY,JSON.stringify(rprefs)) } catch { /* existing session fallback */ }
}

function onScroll() {
  if (stage.value !== 'reader' || rprefs.pages) return
  if (readingKey.value && scrollTimer === undefined) {
    scrollTimer = window.setTimeout(() => {
      scrollTimer = undefined
      recordPosition(false)
      maybePrepareNext()
    }, 150)
  }
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && (setOpen.value || tocOpen.value)) {
    e.preventDefault()
    setOpen.value = false
    tocOpen.value = false
    return
  }
  if (stage.value !== 'reader' || setOpen.value || tocOpen.value ||
      e.altKey || e.ctrlKey || e.metaKey || loadingEp.value) return
  if (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable]')) return
  if (verticalGestureActive()) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    goPage(e.key === 'ArrowUp' ? -1 : 1)
    return
  }
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  const dir = e.key === 'ArrowLeft' ? -1 : 1
  e.preventDefault()
  if (rprefs.pages) goPage(dir * (rprefs.rtl ? -1 : 1))
  else stepEpisode(dir)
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
  if (!srcKey.value) await allSourcesReady
  if (seq !== reloadSeq || !bootScope.signal || bootScope.signal.aborted) return
  const cats = loadCategories()
  await Promise.allSettled([cats, loadHome(cats, fresh)])
  if (seq !== reloadSeq) return
}

watch(srcKey, () => {
  resetPublicSearch()
  if(!booting.value)void reloadHome()
})

onMounted(async () => {
  loadPrefs()
  loadRecent()
  addEventListener('scroll', onScroll, { passive: true })
  addEventListener('keydown', onKey)
  await boot()
  if (!bootScope.signal || bootScope.signal.aborted) return
  await reloadHome()
})
</script>

<template>
  <!-- ===== 发现页 ===== -->
  <Discovery v-if="stage==='home'" :snapshot-kind="srcKey==='comicabc'?'comicabc':undefined" v-model:query="q" v-model:source="srcKey" :options="sourceOptions" :search-component="ComicTagSearchBar" :suggestions="localTagSuggestions" :loading="booting || loadingHome" @library="fillCovers" @restored="shelf.reload();loadRecent();fillCovers()" :error="err || homeErr" @retry="retryHome" :canBrowse="!!catCatalog.length" :sections="sections" :shelf="displayShelf" @browse="openBrowseCat(0)" @search="submitSearch" @pick="(key,id)=>openComic(key,id)" @saved="openSaved" @resume="resumeSaved" @more="onMore">
    <template #cover="{item}">
      <ComicImage :src="item.cover" :worker="!!thumbWorker[item.sourceKey??item.source]" thumb
        :source-key="item.sourceKey??item.source" :comic-id="item.id" ep-id="" wrap-class="h-full w-full" img-class="h-full w-full object-cover"/>
    </template>
  </Discovery>
  <!-- ===== 搜索结果：直接替换主内容区 ===== -->
  <div v-else-if="stage === 'results'" class="flex flex-col gap-7">
    <BrowseBar back-label="返回首页" @back="clearResults">
      <span class="text-[12.5px] text-faint" role="status">{{ searching ? '搜索中，已找到' : '共' }} {{ resultItems.length }} 部</span>
      <span v-if="q.trim()" class="chip on">{{ q.trim() }}</span>
      <span class="text-[12.5px] text-faint">
        搜索范围：{{ searchedScope || '普通书源' }}
      </span>
    </BrowseBar>

    <div v-if="publicSearchDefaults" class="flex flex-col gap-2">
      <button class="btn btn-soft btn-sm self-start" :disabled="searching" :aria-expanded="searchOptionsOpen" @click="searchOptionsOpen?cancelSearchOptions():openSearchOptions()">搜索选项</button>
      <div v-if="searchOptionsOpen" class="comic-search-options flex flex-col gap-4">
        <fieldset v-for="(group,index) in publicSearchGroups" :key="index" class="flex flex-wrap gap-2">
          <legend class="text-sm mb-2">{{ group.label }}</legend>
          <button v-if="group.type==='dropdown'" class="chip" :class="{on:searchDraft[index]===null}" :aria-pressed="searchDraft[index]===null" @click="pickSearchChoice(index,null)">不指定</button>
          <button v-for="choice in group.choices" :key="choice.value" class="chip" :class="{on:selectedPublicSearchValues(group,searchDraft[index]).includes(choice.value)}" :aria-pressed="selectedPublicSearchValues(group,searchDraft[index]).includes(choice.value)" @click="pickSearchChoice(index,choice.value)">{{choice.label}}</button>
        </fieldset>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-soft btn-sm" @click="applySearchOptions">应用并搜索</button>
          <button class="btn btn-ghost btn-sm" @click="cancelSearchOptions">取消</button>
        </div>
      </div>
    </div>

    <div v-if="comicBlocked && !searching" class="flex gap-2 flex-wrap">
      <button v-if="sources.length>1" class="btn btn-soft btn-sm" @click="search(1,true)">用其他漫画源搜索</button>
      <a :href="'https://www.8comic.com/member/search.aspx?key='+encodeURIComponent(q.trim())+'&page=1'" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">原站搜索</a>
    </div>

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
          <template v-for="(c,i) in part.items" :key="i">
            <button class="chip" :class="{ on: curCat && catItemKey(curCat) === catItemKey(c) }"
              @click="loadCategory(c,1,{explicitPreset:true})">{{ c.label }}</button>
            <button v-if="c.moreTarget && canExploreMore(catSource)" class="chip explore-more"
              @click="openExploreMore(c)">{{ c.label }} · 查看更多</button>
          </template>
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
      @back="backHome" @toggle="curComic && detail && shelf.toggle({source:curComic.sourceKey,id:curComic.comicId,title:detail.title,sub:curComicSourceName,cover:detail.cover})" />

    <div v-if="err" class="card empty flex flex-col items-center gap-3">
      <span>{{ err }}</span>
      <a v-if="curComic?.sourceKey==='comicabc' && /^\d+$/.test(curComic.comicId)" :href="'https://www.8comic.com/html/'+curComic.comicId+'.html'" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm">原站目录</a>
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
      <div class="c-block-head chapter-heading flex-wrap scroll-mt-24">
        <h2 class="h-sec">章节目录</h2>
        <span class="text-[12.5px] text-faint">{{ episodes.length }} 话</span>
        <div v-if="episodes.length>1" class="flex gap-1 ml-auto">
          <button v-for="(label,i) in ['正序','倒序']" :key="label" class="btn btn-sm"
            :class="descending===!!i?'btn-soft':'btn-ghost'" :aria-pressed="descending===!!i" @click="setChapterOrder(!!i)">{{label}}</button>
        </div>
      </div>
      <ComicChapterGroupPicker class="c-directory-groups mb-3" :groups="directory.groups" :selected="chapterGroup" @change="selectChapterGroup"/>
      <div v-if="episodes.length" class="c-eps">
        <button
          v-for="index in chapterIndices"
          :key="index"
          class="c-ep"
          :class="{ on: recentEp === episodes[index] }"
          :title="episodes[index].title"
          @click="openReader(episodes[index])"
        >
          {{curComic&&shelf.positions.value[episodeKey(curComic,episodes[index])]!=null?"✓ ":""}}{{ episodes[index].group ? episodes[index].group + ' · ' : '' }}{{ episodes[index].title || `第 ${index + 1} 话` }}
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
      <PageNav :page="chapterPage" :pages="chapterPages" :jumpable="chapterPages>7" @change="changeChapterPage"/>
    </section>

    <ComicPreview v-if="detail && curComic && Array.isArray(detail.thumbnails) && detail.thumbnails.length" :key="curComic.sourceKey+'|'+curComic.comicId"
      :raw="detail.thumbnails" :can-jump="canJumpPreview" @jump="jumpPreview" />

    <section v-if="detail && curComic && (tagResults || related.length)" ref="relatedPanel"
      class="card c-chapters scroll-mt-20">
      <div class="c-block-head">
        <h2 class="h-sec">{{ tagResults ? '相关作品 · ' + tagResults.target.label : '相关推荐' }}</h2>
        <button v-if="tagResults" class="chip" @click="closeTags">关闭筛选</button>
        <button v-else-if="recommendationPages" type="button" class="chip" :aria-expanded="shownRecommendationPage>0"
          @click="shownRecommendationPage ? recommendationPage=0 : changeRecommendationPage(1)">
          {{ shownRecommendationPage ? '返回首组推荐' : '更多推荐 · ' + recommendationMore.items.length + (recommendationMore.limited ? '+' : '') }}
        </button>
      </div>
      <div v-show="!!tagResults || !shownRecommendationPage">
      <MediaGrid :empty="related.length ? '' : '这个书源没有找到其他相关作品'">
        <MediaCard v-for="item in related" :key="item.id" :title="item.title || item.id"
          :sub="item.subTitle" :cover="item.cover" @click="curComic && openComic(curComic.sourceKey,item.id)">
          <template v-if="thumbWorker[curComic.sourceKey] && item.cover" #cover>
            <ComicImage :src="item.cover" worker thumb :source-key="curComic.sourceKey" :comic-id="item.id"
              ep-id="" wrap-class="h-full" img-class="h-full w-full object-cover" />
          </template>
        </MediaCard>
      </MediaGrid>
      </div>
      <div v-if="!tagResults && shownRecommendationPage" class="mt-4">
        <p class="text-xs text-muted mb-2">更多作品为文字列表，浏览列表不会额外加载封面。</p>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          <button v-for="item in recommendationRows" :key="item.id" type="button" class="c-ep" :title="item.title"
            @click="openRecommendation(item.id)">{{ item.title }}</button>
        </div>
        <PageNav :page="shownRecommendationPage" :pages="recommendationPages" @change="changeRecommendationPage" />
        <p v-if="recommendationMore.limited" class="text-xs text-muted mt-2">推荐数据较多，仅显示有限的列表。</p>
      </div>
      <PageNav v-if="tagResults && !tagBusy" :page="tagResults.page" :pages="tagResults.max"
        :has-next="tagResults.more" @change="p => findTag('', '', p)" />
    </section>
  </div>

  <!-- ===== 阅读器 ===== -->
  <div v-else class="c-reader rd-shell" :class="{ 'is-chrome-hidden': !chromeVisible }">
    <header class="rd-top c-top" :inert="!chromeVisible">
      <div class="rd-top-inner">
        <button class="rd-back" aria-label="返回章节目录" @click="backDetail">
          <ArrowLeft />返回
        </button>
        <div class="rd-top-title" :title="[detail?.title, curEp?.title].filter(Boolean).join(' · ')">
          {{ detail?.title }}<template v-if="curEp?.title"><span class="sep">·</span>{{ curEp.title }}</template>
        </div>
        <div class="rd-top-right">
          <span v-if="images.length" class="rd-page" aria-live="polite">
            <b>{{ pageLabel }}</b><span class="total">/{{ images.length }}</span>
          </span>
          <button class="rd-top-btn" aria-label="阅读设置" @click="openSettings"><Settings2 /></button>
        </div>
      </div>
    </header>

    <div v-if="loadingEp" class="c-content c-state" role="status">
      <Loader2 class="size-5 animate-spin" />加载图片…
    </div>
    <div v-else-if="err" class="c-content c-state" role="alert">
      <span class="c-state-text">{{ err }}</span>
      <div class="c-state-actions">
        <a v-if="originalReader" :href="originalReader" target="_blank" rel="noopener noreferrer" class="c-state-btn">原站阅读</a>
        <button class="c-state-btn" type="button" @click="retryEpisode">重试</button>
      </div>
    </div>
    <div v-else-if="!images.length" class="c-content c-state">这一话没有图片</div>

    <div v-else class="c-content" @click="comicTap" @touchstart.passive="swipeStart"
      @touchend="swipeEnd" @touchcancel.passive="swipe = null">
      <div class="overflow-x-auto" :class="{ 'c-paged': rprefs.pages, zoomed: rprefs.zoom !== 100, 'vertical-page-fit': verticalPageActive }">
        <div ref="strip" class="c-pages" :style="{width:rprefs.zoom+'%', flexDirection:rprefs.pages?(rprefs.rtl?'row-reverse':'row'):'column',gap:rprefs.gap+'px'}">
          <ComicImage
            v-for="{url,i,ahead} in pages"
            :key="rprefs.pages+'-'+i+'-'+url"
            v-show="!ahead"
            :paged="!!rprefs.pages"
            :ahead="ahead"
            @ready="imageReady(i)"
            @decoded="valid => imageDecoded(i, valid)"
            :data-image-index="i"
            :page-cache="pageCache"
            :src="url"
            :max-width="rprefs.width*rprefs.zoom/100"
            :worker="imageWorker"
            :direct-first="!imageWorker"
            :source-key="curComic?.sourceKey"
            :comic-id="curComic?.comicId"
            :ep-id="curEp?.single ? null : curEp?.id ?? curEp?.url ?? curEp?.title"
          />
        </div>
      </div>
    </div>

    <div v-if="showImmersivePage" class="c-immersive-page" aria-live="off">
      <span class="sr-only">阅读页码 </span>{{ pageLabel }}/{{ images.length }}
    </div>

    <footer class="rd-bottom c-bottom" :inert="!chromeVisible">
      <div class="rd-progress" aria-hidden="true"><span :style="{ width: progressPct + '%' }"></span></div>
      <div class="rd-actions">
        <button class="rd-action" :disabled="epIndex <= 0" @click="stepEpisode(-1)">
          <ChevronsLeft /><span>上一话</span>
        </button>
        <button class="rd-action" :class="{ on: tocOpen }" :aria-expanded="tocOpen" @click="openToc">
          <LayoutGrid /><span>目录</span>
        </button>
        <button class="rd-action" :disabled="epIndex < 0 || epIndex >= episodes.length - 1" @click="stepEpisode(1)">
          <ChevronsRight /><span>下一话</span>
        </button>
      </div>
    </footer>

    <Transition name="rd-drawer">
      <div v-if="tocOpen" class="rd-mask" @click.self="tocOpen = false">
        <aside class="rd-drawer left c-toc" role="dialog" aria-modal="true" aria-label="话目录">
          <header class="rd-drawer-head">
            <div class="rd-drawer-title">
              <h3>目录</h3><span>{{ episodes.length }} 话</span>
            </div>
            <button class="rd-drawer-close" aria-label="关闭目录" @click="tocOpen = false"><X class="size-4" /></button>
          </header>
          <ComicChapterGroupPicker class="c-toc-groups" :groups="directory.groups" :selected="tocGroup" @change="selectTocGroup"/>
          <div ref="tocList" class="rd-drawer-body c-toc-list">
            <template v-if="episodes.length">
              <button
                v-for="i in tocIndices"
                :key="i"
                class="c-toc-item"
                :class="{ on: episodes[i] === curEp }"
                :aria-current="episodes[i] === curEp ? 'true' : undefined"
                :title="episodes[i].title"
                @click="pickEpisode(episodes[i])"
              >
                <span class="c-toc-name">
                  <span v-if="curComic && shelf.positions.value[episodeKey(curComic, episodes[i])] != null" class="c-toc-saved" aria-label="有阅读进度">✓ </span>{{ episodes[i].group ? episodes[i].group + ' · ' : '' }}{{ episodes[i].title || `第 ${i + 1} 话` }}
                </span>
                <span v-if="episodes[i] === curEp" class="c-toc-now">当前</span>
              </button>
            </template>
            <div v-else class="rd-empty">这个书源没有返回章节</div>
          </div>
          <div v-if="tocPages>1" class="c-toc-pager"><PageNav :page="tocPage" :pages="tocPages" :jumpable="tocPages>7" @change="changeTocPage"/></div>
        </aside>
      </div>
    </Transition>

    <Transition name="rd-drawer">
      <div v-if="setOpen" class="rd-mask" @click.self="setOpen = false">
        <aside class="rd-drawer right c-set" role="dialog" aria-modal="true" aria-label="阅读设置">
          <header class="rd-drawer-head">
            <div class="rd-drawer-title"><h3>阅读设置</h3></div>
            <button class="rd-drawer-close" aria-label="关闭设置" @click="setOpen = false"><X class="size-4" /></button>
          </header>
          <div class="rd-drawer-body c-set-body">
            <div v-if="specificKey && specificEligible" class="c-set-row">
              <span class="c-set-label">本作品独立设置</span>
              <button v-if="specificMode === 'global'" class="c-chip" type="button" @click="enableSpecific">启用</button>
              <button v-else-if="specificMode === 'specific'" class="c-chip" type="button" @click="clearSpecific">清除并回到全局</button>
              <span v-else>下次进入生效</span>
            </div>
            <p v-if="specificKey && specificEligible" class="c-set-hint">{{ specificMode === 'specific' ? '仅此浏览器保存为本作品修改的设置，其他设置沿用全局。' : specificMode === 'untilExit' ? '当前排版不变，退出正文重新进入后使用全局；此间修改只在本次阅读生效。' : '启用后修改只记录到本作品，不改变全局；仅保存在此浏览器。' }}</p>
            <label v-if="images.length" class="c-set-row">
              <span class="c-set-label">第 {{ seekPreview ?? page + 1 }} / {{ images.length }} 张</span>
              <input type="range" aria-label="跳转到图片" min="1" :max="images.length" :value="seekPreview ?? page + 1"
                @input="seekPreview = Number(($event.target as HTMLInputElement).value)" @change="seekImage" @blur="seekPreview = null" />
            </label>
            <p v-if="rprefs.pages && rprefs.zoom === 100" class="c-set-hint">{{ tapToTurnPages
              ? '轻点两侧或左右滑动翻页，轻点中间显隐工具栏，放大后可拖动图片'
              : '左右滑动翻页，轻点显隐工具栏，放大后可拖动图片' }}</p>
            <div class="c-set-row">
              <span class="c-set-label">阅读模式</span>
              <div class="c-seg">
                <button v-for="(label, i) in ['条漫', '单页', '双页']" :key="label" :class="{ on: rprefs.pages === i }" @click="layout(i)">{{ label }}</button>
              </div>
            </div>
            <div class="c-set-row">
              <span class="c-set-label">{{ rprefs.pages ? '翻页方向' : '自动阅读' }}</span>
              <button v-if="rprefs.pages" class="c-chip" @click="rprefs.rtl = !rprefs.rtl; savePrefs('rtl')">{{ rprefs.rtl ? '从右到左' : '从左到右' }}</button>
              <button v-else class="c-chip" @click="toggleAuto(); setOpen = false">{{ auto ? '停止滚动' : '自动滚动' }}</button>
            </div>
            <div v-if="rprefs.pages" class="c-set-row">
              <span class="c-set-label">自动翻页</span>
              <button class="c-chip" type="button" :disabled="!auto && (loadingEp || !!err || !images.length || spreadEnd(page,images.length,rprefs.pages,singleCover)>=images.length)"
                @click="toggleAuto(); setOpen = false">{{ auto ? '停止翻页' : '开始翻页' }}</button>
            </div>
            <label v-if="rprefs.pages" class="c-set-row">
              <span class="c-set-label">翻页间隔 {{ autoPageSeconds }} 秒</span>
              <input type="range" aria-label="自动翻页间隔（秒）" min="1" max="20" step="1" v-model.number="autoPageSeconds" />
            </label>
            <p v-if="rprefs.pages" class="c-set-hint">仅在整页图片可视且已加载时翻页；放大、长图、后台及菜单打开时暂停，本话末尾停止。</p>
            <div v-if="rprefs.pages === 1" class="c-set-row">
              <span class="c-set-label">单页竖向翻页</span>
              <button class="c-chip" type="button" role="switch" aria-label="单页竖向翻页"
                :aria-checked="verticalSinglePage" @click="verticalSinglePage = !verticalSinglePage; savePrefs('verticalSinglePage')">
                {{ verticalSinglePage ? '开启' : '关闭' }}
              </button>
            </div>
            <p v-if="rprefs.pages === 1 && verticalSinglePage" class="c-set-hint">整页图片可视且未放大时，上下点按或滑动翻页；长图及放大时保留原生滚动。</p>
            <div v-if="rprefs.pages === 2" class="c-set-row">
              <span class="c-set-label">双页首页单图</span>
              <button class="c-chip" type="button" role="switch" aria-label="双页首页单图"
                :aria-checked="singleCover" :disabled="loadingEp || !!err || !images.length"
                @click="toggleSingleCover">{{ singleCover ? '开启' : '关闭' }}</button>
            </div>
            <div v-if="rprefs.pages" class="c-set-row">
              <span class="c-set-label">轻点两侧翻页</span>
              <button class="c-chip" type="button" role="switch" aria-label="轻点两侧翻页"
                :aria-checked="tapToTurnPages" @click="tapToTurnPages = !tapToTurnPages; savePrefs('tapToTurnPages')">
                {{ tapToTurnPages ? '开启' : '关闭' }}
              </button>
            </div>
            <div v-if="rprefs.pages && tapToTurnPages" class="c-set-row">
              <span class="c-set-label">反向轻点翻页</span>
              <button class="c-chip" type="button" role="switch" aria-label="反向轻点翻页"
                :aria-checked="reverseTapToTurnPages" @click="reverseTapToTurnPages = !reverseTapToTurnPages; savePrefs('reverseTapToTurnPages')">
                {{ reverseTapToTurnPages ? '开启' : '关闭' }}
              </button>
            </div>
            <div class="c-set-row">
              <span class="c-set-label">沉浸时显示页码</span>
              <button class="c-chip" type="button" role="switch" aria-label="沉浸时显示页码"
                :aria-checked="immersivePageNumber" @click="immersivePageNumber = !immersivePageNumber; savePrefs('immersivePageNumber')">
                {{ immersivePageNumber ? '开启' : '关闭' }}
              </button>
            </div>
            <div class="c-set-row">
              <label class="c-set-label" for="comic-zoom">缩放 {{ rprefs.zoom }}%</label>
              <input id="comic-zoom" type="range" min="100" max="250" step="10" v-model.number="rprefs.zoom" @change="savePrefs('zoom')">
            </div>
            <div class="c-set-row">
              <span class="c-set-label">图片宽度</span>
              <div class="c-seg">
                <button
                  v-for="w in WIDTHS"
                  :key="w.v"
                  :class="{ on: rprefs.width === w.v }"
                  @click="((rprefs.width = w.v), savePrefs('width'))"
                >
                  {{ w.name }}
                </button>
              </div>
            </div>
            <div class="c-set-row">
              <span class="c-set-label">图片间距</span>
              <div class="c-seg">
                <button
                  v-for="g in GAPS"
                  :key="g.v"
                  :class="{ on: rprefs.gap === g.v }"
                  @click="((rprefs.gap = g.v), savePrefs('gap'))"
                >
                  {{ g.name }}
                </button>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
/* ---- 发现页 ---- */
.c-detail {
  display: flex;
  flex-direction: column;
  gap: 28px;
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

}
@media (min-width: 640px) {
  .c-eps {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@media (min-width: 1024px) {
  .c-eps {
    grid-template-columns: repeat(6, minmax(0, 1fr));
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
  --c-pad-top: 8px;
  --c-pad-bottom: 10px;
  --c-pad-x: clamp(12px, 2vw, 24px);
  --rd-text: #eef1f7;
  --rd-muted: rgba(231, 235, 245, 0.64);
  --rd-bar-bg: rgba(8, 10, 16, 0.72);
  --rd-bar-border: rgba(255, 255, 255, 0.085);
  --rd-panel: #12151c;
  --rd-line: rgba(255, 255, 255, 0.09);
  --rd-btn-bg: rgba(255, 255, 255, 0.045);
  --rd-btn-border: rgba(255, 255, 255, 0.1);
  --rd-btn-bg-hover: rgba(255, 255, 255, 0.09);
  --rd-divider: rgba(255, 255, 255, 0.085);
  --rd-active-bg: rgba(182, 167, 243, 0.16);
  --rd-active-text: #f5eaff;
  --rd-active-border: rgba(182, 167, 243, 0.36);
  --rd-input-bg: rgba(255, 255, 255, 0.06);
  --rd-progress-track: rgba(255, 255, 255, 0.055);
  --rd-progress-bar: linear-gradient(90deg, #f29ac1 0%, #b6a7f3 52%, #8cbef8 100%);
  --rd-top-shadow: 0 10px 28px rgba(0, 0, 0, 0.32);
  --rd-bottom-shadow: 0 -14px 34px rgba(0, 0, 0, 0.34);
  position: relative;
  min-height: 100dvh;
  background: #0e0f12;
  color: #e6e7ea;
}
.c-immersive-page {
  position: fixed;
  z-index: 94;
  left: calc(12px + var(--rd-safe-left));
  bottom: calc(12px + var(--rd-safe-bottom));
  padding: 4px 8px;
  border: 1px solid rgba(255,255,255,.55);
  border-radius: 8px;
  color: #fff;
  background: #17191d;
  font-size: 13px;
  line-height: 1.4;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
  user-select: none;
}
.c-reader .rd-back {
  background: none;
  border: 0;
}
.c-content {
  padding: calc(var(--rd-top-h) + var(--c-pad-top)) max(var(--c-pad-x), var(--rd-safe-right)) calc(var(--rd-bottom-h) + var(--c-pad-bottom)) max(var(--c-pad-x), var(--rd-safe-left));
}
.c-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 100dvh;
  text-align: center;
  font-size: 14px;
  color: var(--rd-muted);
}
.c-state-text {
  max-width: 480px;
  line-height: 1.65;
  color: var(--rd-text);
}
.c-state-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}
.c-state-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 38px;
  padding: 0 14px;
  border: 1px solid var(--rd-btn-border);
  border-radius: 9px;
  background: var(--rd-btn-bg);
  color: var(--rd-text);
  font-size: 13px;
  font-weight: 600;
}
.c-state-btn:hover {
  background: var(--rd-btn-bg-hover);
}
.c-paged {
  display: flex;
  align-items: center;
  min-height: calc(100dvh - var(--rd-top-h) - var(--rd-bottom-h) - var(--c-pad-top) - var(--c-pad-bottom));
}
.c-paged .c-pages {
  flex: none;
}
.c-paged:not(.zoomed) {
  touch-action: pan-y pinch-zoom;
}
.c-paged.vertical-page-fit:not(.zoomed) {
  touch-action: pan-x pinch-zoom;
}
.c-pages {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.c-toc-groups { padding: 8px 10px 0; }
.c-toc-pager { padding: 4px 8px 12px; }
.c-toc-pager :deep(.pager){ padding-top:0; }
.c-toc-list {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 10px 12px;
}
.c-toc-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-height: 42px;
  padding: 9px 12px;
  border-radius: 9px;
  text-align: left;
  color: var(--rd-text);
  font-size: 13.5px;
  line-height: 1.45;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.c-toc-name {
  min-width: 0;
  overflow-wrap: anywhere;
}
.c-toc-item:hover {
  background: var(--rd-btn-bg-hover);
}
.c-toc-item.on {
  background: var(--rd-active-bg);
  color: var(--rd-active-text);
  font-weight: 600;
}
.c-toc-saved {
  color: #8cbef8;
  font-size: 11px;
  font-weight: 700;
}
.c-toc-now {
  flex: none;
  padding: 2px 6px;
  border: 1px solid var(--rd-active-border);
  border-radius: 999px;
  color: var(--rd-active-text);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.c-set-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-top: 16px;
  padding-bottom: 20px;
}
.c-set-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 40px;
}
.c-set-label {
  flex: none;
  font-size: 13px;
  color: var(--rd-muted);
}
.c-set-row input[type="range"] {
  flex: 1;
  min-width: 0;
  height: 32px;
  accent-color: #b6a7f3;
}
.c-set-hint {
  text-align: center;
  font-size: 12px;
  line-height: 1.55;
  color: var(--rd-muted);
}
.c-seg {
  display: flex;
  align-items: center;
  gap: 6px;
}
.c-seg button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 36px;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--rd-btn-border);
  border-radius: 8px;
  background: var(--rd-btn-bg);
  color: var(--rd-text);
  font-size: 12.5px;
  font-weight: 600;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.c-seg button:hover {
  background: var(--rd-btn-bg-hover);
}
.c-seg button.on {
  border-color: var(--rd-active-border);
  background: var(--rd-active-bg);
  color: var(--rd-active-text);
}
.c-chip {
  flex: none;
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid var(--rd-btn-border);
  border-radius: 9px;
  background: var(--rd-btn-bg);
  color: var(--rd-text);
  font-size: 12.5px;
  font-weight: 500;
  transition: background-color 0.15s ease;
}
.c-chip:hover {
  background: var(--rd-btn-bg-hover);
}

@media (max-width: 640px), (max-height: 500px) and (max-width: 960px) {
  .c-reader {
    --c-pad-top: 4px;
    --c-pad-bottom: 8px;
    --c-pad-x: 12px;
  }
  .c-toc-item {
    min-height: 46px;
    font-size: 14px;
  }
  .c-set-row input[type="range"] {
    height: 38px;
  }
  .c-seg button {
    min-width: 40px;
    height: 38px;
  }
  .c-chip {
    min-height: 40px;
  }
}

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
</style>
