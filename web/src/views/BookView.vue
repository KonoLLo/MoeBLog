<script setup lang="ts">
import {loadSiteConfig} from "@/lib/siteConfig"
import {mediaPages,PAGE_SIZE} from '@/lib/mediaPages'
const sectionPool=mediaPages<BookItem & {srcIndex:number}>(x=>JSON.stringify([x.srcIndex,x.url]))
const searchPool=mediaPages<BookItem & {srcIndex:number}>(x=>JSON.stringify([x.srcIndex,x.url]))

import { chapterUrls, findChapter, readable } from '@/lib/chapterChoice'
import { measure, firstValid, within, problem } from '@/lib/mediaRuntime'
import { NextChapter, runSources } from '@/lib/mediaTasks'
import { confirmDialog } from '@/lib/confirm'
import { offline,savedChapter,useShelf,type SavedEntry,type SavedText } from '@/lib/readerLocal'
import { computed,defineAsyncComponent,nextTick, onBeforeUnmount, onMounted, reactive, ref, watch, watchEffect } from 'vue'
import { ArrowLeft, ArrowUpDown, ChevronDown, ChevronsLeft, ChevronsRight, Compass, LayoutGrid, Loader2, Minus, Moon, Plus, Search, Settings2, Sun, Trash2, X } from 'lucide-vue-next'
import { bounded, canPrepareNext, pageLeft, pageMetrics, visibleParagraph } from '@/lib/bookPaging'
import { api } from '@/lib/api'
import { toast } from '@/lib/toast'
import { immersive } from '@/lib/immersive'
import { isAbortError, RequestScope, throwIfAborted } from '@/lib/abort'
import { cached, TTL } from '@/lib/sessionCache'
import {bookKind} from '@/lib/sourceSnapshot'
import { shencouCover } from '@/lib/shencouCover'
import Discovery from '@/components/Discovery.vue'
import {choose} from '@/lib/discoveryRows'
import {bookInfo as loadBookInfo,chapterContent,chapterMediaResource,chapterImageResources,sourceMediaKind,explore as exploreCategory,search as searchBooks,toc as loadToc,sanitize,parseExploreUrl,
  type BookInfo,
  type BookItem,
  type BookSource,
  type BookMediaKind,
  type Chapter,
  type ExploreCategory,
} from '@/lib/bookSource'
import MediaCard from '@/components/MediaCard.vue'
const ReaderImage=defineAsyncComponent(()=>import('@/components/ComicImage.vue'))
import MediaRow from '@/components/MediaRow.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import PageNav from '@/components/PageNav.vue'
import BrowsePanel from '@/components/BrowsePanel.vue'
import { swipeStep } from '@/lib/comicReading'
import { tapZone } from '@/lib/readerTap'
import BrowseHero from '@/components/BrowseHero.vue'
import DetailActions from '@/components/DetailActions.vue'
import { searchChapters } from '@/lib/chapterSearch'
import BrowseBar from '@/components/BrowseBar.vue'
import SearchBar from '@/components/SearchBar.vue'
import MediaGrid from '@/components/MediaGrid.vue'
import RecentList from '@/components/RecentList.vue'
import LazyImage from '@/components/LazyImage.vue'

import { chooseSearchSources, levelMap, loadSearchLevels, sourceLabel, type SourceLevels } from '@/lib/sourceSearch'
import { prepareLegadoAudioQueue, legadoAlbumIdentity, legadoChapterIdentity } from '@/music/legadoAudioQueue'
import { readAlbumProgress } from '@/music/progress'
import { enqueue } from '@/music/player'
import { parseLocalTxt, localTxtHtml, type LocalTxtBook, type TxtEncoding } from '@/lib/localTxt'

interface SourceRow {
  id: number
  name: string
  source_url?: string
  rule_json: string
  is_special?: number
}
interface ProgressItem {
  sourceId?:number
  srcIndex: number
  bookUrl: string
  title: string
  chapter: string
  chapterUrl?: string
  at: number
}

const PROG_KEY = 'moehub_book_progress'
const RSET_KEY = 'moehub_read_prefs'

type Stage = 'home' | 'browse' | 'section' | 'detail' | 'reader' | 'results'
const stage = ref<Stage>('home')
const localTxt=ref<LocalTxtBook>()
const localEncoding=ref<TxtEncoding>('auto')
const localLoading=ref(false)
const localError=ref('')
const localInput=ref<HTMLInputElement>()
const localRecent=ref<Chapter|null>(null)
const localPositions=new Map<string,number>()
let localOpenSeq=0
let localHomeError=''
let localFileReader:FileReader|undefined
function cancelLocalOpen(){
  localOpenSeq++
  if(localFileReader?.readyState===FileReader.LOADING)localFileReader.abort()
  localFileReader=undefined
  localLoading.value=false
}


// 正文页收起站点导航和头图，换全屏阅读；退出阅读态就恢复
watch(stage, (s) => {
  if(s!=='home'){cancelLocalOpen();localError.value=''}
  if (s !== 'detail') { legadoAudioScope.abort(); preparingAudio.value=false }
  immersive.value = s === 'reader'
  if (s !== 'reader') {
    readerScope.abort()
    prefetchScope.abort()
    showSet.value = false
    showToc.value = false
    chromeVisible.value = true
  }
})

const bootScope = new RequestScope()
const pickScope = new RequestScope()
const sectionsScope = new RequestScope()
const sectionScope = new RequestScope()
const categoryScope = new RequestScope()
const searchScope = new RequestScope()
const detailScope = new RequestScope()
const readerScope = new RequestScope()
const legadoAudioScope = new RequestScope()
// 小说预取的是正文，按正文缓存期限移交，避免慢源超过一分钟就被取消重拉。
const prefetchScope = new NextChapter<string>(TTL.content)

onBeforeUnmount(() => {
  cancelLocalOpen()
  clearLocalTxt()
  bootScope.abort()
  pickScope.abort()
  sectionsScope.abort()
  sectionScope.abort()
  categoryScope.abort()
  searchScope.abort()
  detailScope.abort()
  readerScope.abort()
  legadoAudioScope.abort()
  prefetchScope.abort()
  immersive.value = false
  document.body.style.removeProperty('--reader-bg')
  document.body.style.removeProperty('--reader-scheme')
  document.documentElement.style.overflow = ''
  removeEventListener('scroll', onScroll)
})

const sources = ref<BookSource[]>([])
/** -1 表示不限定书源，全部一起搜 */
const srcIndex = ref(-1)
const levels = ref<SourceLevels>(new Map())
const searchedScope = ref('')

const q = ref('')

const booting = ref(true)
const searching = ref(false)
const searchIssues = ref<string[]>([])
const err = ref('')

const results = ref<(BookItem & { srcIndex: number })[]>([])

const categories = ref<ExploreCategory[]>([])
/** 配了分类的书源，按顺序备选：当前源没内容时往下换 */
const catSources = ref<{ src: BookSource; cats: ExploreCategory[] }[]>([])
const catSource = ref<BookSource | null>(null)
const catItems = ref<(BookItem & { srcIndex: number })[]>([])
const curCat = ref('')
const loadingCat = ref(false)

/** 「阅读」书源不告诉我们总页数，翻页只能靠探：翻到空页就是到底了 */
const catPage = ref(1)
const catHasNext = ref(false)
const searchPage = ref(1)
const searchHasNext = ref(false)

const book = ref<{ url: string; name: string; mediaKind?: BookMediaKind } | null>(null)
const info = ref<BookInfo | null>(null)
const infoLoading = ref(false)
const coverBroken = ref(false)
const bookCover = computed(() => localTxt.value ? undefined : shencouCover(book.value?.url || '') || info.value?.cover)
const chapters = ref<Chapter[]>([])
const curChapter = ref<Chapter | null>(null)
const preparingAudio = ref(false)
const audioRecent = ref<Chapter | null>(null)
const html = ref('')
const imagePages=ref<string[]>([])
const imageRecent=ref<Chapter|null>(null)
const imagePositions=new Map<string,number>()
const loadingChapter = ref(false)
const showSet = ref(false)
const showToc = ref(false)
const chromeVisible = ref(true)

/** 书源列表默认折叠：源多的时候铺满 chips 会把搜索区挤没 */
const showSources = ref(false)

const tocQuery = ref('')
const tocDesc = ref(false)
try { tocDesc.value=localStorage.getItem('book.toc.desc')==='1' } catch {}
watch(tocDesc,v=>{try{localStorage.setItem('book.toc.desc',v?'1':'0')}catch{}})
const tocPage = ref(1)
const tocStart = ref<HTMLElement>()
const tocDrawerList = ref<HTMLElement>()
const tocPageSize = 120
watch([tocQuery, tocDesc], () => { tocPage.value = 1 }, { flush: 'sync' })

/**
 * 目录只改显示，不动 chapters 本身：上下章是按书的先后走的，
 * 不该跟着排序或过滤后的视图变（chIndex 认的是原数组里的位置）。
 */
const shownChapters = computed(() => {
  const list = searchChapters(chapters.value, tocQuery.value)
  return tocDesc.value ? [...list].reverse() : list
})
const tocPages = computed(() => Math.ceil(shownChapters.value.length / tocPageSize))
const tocRanges = computed(() => Array.from({ length: tocPages.value }, (_, i) => ({
  value: i + 1,
  label: `第 ${i * tocPageSize + 1}–${Math.min((i + 1) * tocPageSize, shownChapters.value.length)} 条`,
})))
const visibleChapters = computed(() => shownChapters.value.slice((tocPage.value - 1) * tocPageSize, tocPage.value * tocPageSize))
async function goToTocPage(page: number) {
  tocPage.value = page
  await nextTick()
  if (showToc.value) tocDrawerList.value?.scrollTo({ top: 0 })
  else tocStart.value?.scrollIntoView({ block: 'start' })
}

const recent = ref<ProgressItem[]>([])
/** 全部阅读记录：首页只展示最近 8 条，但目录页要按书找回那一章，不能只看这 8 条 */
const progressAll = ref<Record<string, ProgressItem>>({})

const recentEntries = computed(() =>
  recent.value.map((r) => ({
    title: r.title,
    sub: r.chapter || '继续',
    meta: '继续',
  })),
)

function openRecent(index: number) {
  const r = recent.value[index]
  if (!r)return
  const idx=r.sourceId==null?r.srcIndex:sources.value.findIndex(s=>s.sourceId===r.sourceId)
  if(!sources.value[idx])return toast('书源不可用','err')
  openBook(idx,r.bookUrl,r.title)
}

const R_SIZES = [14, 16, 17, 19, 22]
const R_LHS = [1.6, 1.8, 1.9, 2.1, 2.4]
const R_BGS: { id: string; color: string; name: string }[] = [
  { id: 'paper', color: '#f6f1e4', name: '纸色' },
  { id: 'green', color: '#dfeadb', name: '护眼' },
  { id: 'gray', color: '#d9dde2', name: '灰调' },
  { id: 'night', color: '#1a1c20', name: '夜间' },
]

const DEFAULT_PREFS = { pages:false,serif:false,spacing:1.2,size: 17, lh: 1.9, bg: 'paper', lightBg: 'paper' }
const shelf=useShelf('book')
const saved=ref<SavedEntry[]>([])
const savedOpen=ref<SavedText>()
const sourceKey=computed(()=>String(curSource.value?.sourceId??''))
const posKey=(url:string)=>JSON.stringify([sourceKey.value,url])
const activeKey=ref('')
const pageBox=ref<HTMLElement>()
let scrollTimer:number|undefined
function fillCovers(){
  void shelf.restoreCovers(async(entry,signal)=>{
    const src=sources.value.find(x=>String(x.sourceId)===entry.source)
    if(!src)return
    const listed=sections.value.find(r=>sources.value[r.srcIndex]===src)?.items.find(x=>x.url===entry.id)
    return shencouCover(entry.id) || listed?.cover || (await loadBookInfo(src,entry.id,{signal}))?.cover
  })
}

/** 列表页完全不提供封面字段时（例如台湾小说网），逐本进详情页按 ruleBookInfo.coverUrl 补封面 */
async function fillMissingCovers(items: (BookItem & { srcIndex: number })[], signal: AbortSignal) {
  const queue = items.filter((b) => {
    if (b.cover || !/^https?:\/\//i.test(b.url) || shencouCover(b.url)) return false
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
const displayShelf=computed(()=>shelf.items.value.map(item=>{
  const legacy=progressAll.value[item.id]
  const progress=progressAll.value[JSON.stringify([item.source,item.id])] ??
    (legacy && String(legacy.sourceId??sources.value[legacy.srcIndex]?.sourceId)===item.source ? legacy : undefined)
  return {...item,cover:shencouCover(item.id) || item.cover,resume:!!progress,
    sub:progress?.chapter?[item.sub,progress.chapter].filter(Boolean).join(' · '):item.sub}
}))
async function openSaved(i:number,resume=false){
  const entry=shelf.items.value[i]
  const idx=sources.value.findIndex(s=>String(s.sourceId)===entry.source)
  if(idx<0)return toast('书源不可用','err')
  await openBook(idx,entry.id,entry.title)
  if(resume && stage.value==='detail' && sourceKey.value===entry.source && book.value?.url===entry.id && recentChapter.value)resumeBook()
}
async function viewSaved(key:string) {
  savedOpen.value=await savedChapter(key).catch(()=>undefined)
  if(!savedOpen.value)toast('已保存章节不可用','err')
}
async function texts(action:'list'|'save'|'remove'|'clear',item?:SavedEntry|SavedText) {
  try {
    if(action==='clear' && !await confirmDialog({title:'清除本地正文',text:'删除所有已保存的章节？',okText:'清除',danger:true}))return
    if(action==='save'){
      if(localTxt.value||!html.value||!activeKey.value)return
      item={key:activeKey.value,title:book.value?.name+' · '+curChapter.value?.name,html:html.value,at:Date.now()}
      if(html.value.length>500000 || (saved.value.length>=40&&!saved.value.some(x=>x.key===item?.key)))return toast('单章过大或已达 40 章，请先清理','err')
    }
    saved.value=await offline(action,item)
    if(action==='save')toast('已保存到此浏览器','ok')
  }catch{if(action!=='list')toast('本地存储不可用','err')}
}
const pageNumber = ref(1)
const pageTotal = ref(1)
const readRatio = ref(0)
const showTop = ref(false)
let prepared = false

function position(box: HTMLElement, paged: boolean) {
  return paged ? pageMetrics(box).ratio
    : bounded(scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight))
}

function recordPosition() {
  const box = pageBox.value
  if(!box||stage.value!=='reader')return
  if(isImageReader.value&&imagePages.value.length&&curChapter.value){
    const ratio=position(box,false)
    readRatio.value=ratio;showTop.value=scrollY>innerHeight
    const key=curChapter.value.url
    if(!imagePositions.has(key)&&imagePositions.size>=64)imagePositions.delete(imagePositions.keys().next().value!)
    imagePositions.set(key,ratio)
    return
  }
  if (!activeKey.value || !html.value) return
  const ratio = position(box, readerPaged.value)
  readRatio.value = ratio
  if (readerPaged.value) {
    const { index, total } = pageMetrics(box)
    pageNumber.value = index + 1
    pageTotal.value = total
  } else {
    showTop.value = scrollY > innerHeight
  }
  if(localTxt.value){localPositions.set(activeKey.value,ratio);return}
  if (shelf.positions.value[activeKey.value] !== ratio) shelf.remember(activeKey.value, ratio)
}

function updateReading() {
  recordPosition()
  if(isImageReader.value||localTxt.value)return
  const box = pageBox.value
  if (prepared || !box || !curChapter.value || !activeKey.value || stage.value !== 'reader') return
  const screens = readerPaged.value ? pageTotal.value : document.documentElement.scrollHeight / Math.max(1, innerHeight)
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } }
  if (canPrepareNext(position(box, readerPaged.value), screens, document.hidden, !!connection?.saveData)) {
    prepared = true
    prefetchNext(curChapter.value)
  }
}

function restorePosition(ratio: number) {
  const box = pageBox.value
  if (!box) return
  const top = readerPaged.value ? 0 : bounded(ratio) * Math.max(0, document.documentElement.scrollHeight - innerHeight)
  window.scrollTo({ top, behavior: 'instant' })
  box.scrollTo({ left: readerPaged.value ? pageLeft(ratio, box) : 0, behavior: 'instant' })
}

function queuePosition() {
  clearTimeout(scrollTimer)
  scrollTimer = window.setTimeout(() => {
    const box = pageBox.value
    if (box && readerPaged.value) {
      const { index, width } = pageMetrics(box)
      if (Math.abs(index * width - box.scrollLeft) > 1)
        box.scrollTo({ left: index * width, behavior: 'instant' })
    }
    updateReading()
  }, 180)
}

function jumpPage(page: number) {
  const box = pageBox.value
  if (!box) return
  if (scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' })
  box.scrollTo({ left: (page - 1) * box.clientWidth, behavior: 'instant' })
  updateReading()
}

let touch: {x:number; y:number; at:number} | null = null
let ignoreClickUntil = 0
function bookTap(event: MouseEvent) {
  if (showSet.value || showToc.value || event.timeStamp < ignoreClickUntil) return
  const zone = tapZone(event)
  if (zone === null) return
  if (readerPaged.value && zone) {
    turnPage(zone)
    return
  }
  if (zone === 0) chromeVisible.value = !chromeVisible.value
}
function beginSwipe(event: TouchEvent) {
  touch = null
  if (showSet.value || showToc.value || event.touches.length !== 1 ||
      (window.visualViewport?.scale ?? 1) > 1 ||
      (event.target as Element).closest('a,button,input,select,textarea,[role="button"]')) return
  const t = event.touches[0]
  if (t.clientX >= 24 && t.clientX <= innerWidth - 24)
    touch = {x:t.clientX, y:t.clientY, at:event.timeStamp}
}
function finishSwipe(event: TouchEvent) {
  const start = touch
  touch = null
  if (!start || event.touches.length || !event.changedTouches.length) return
  const t = event.changedTouches[0]
  const dx = t.clientX - start.x
  const dy = t.clientY - start.y
  if (Math.hypot(dx, dy) > 12) ignoreClickUntil = event.timeStamp + 400
  if (!readerPaged.value || showSet.value || showToc.value ||
      (window.visualViewport?.scale ?? 1) > 1 || window.getSelection()?.isCollapsed === false) return
  const step = swipeStep(dx, dy, event.timeStamp - start.at, innerWidth, false)
  if (step) {
    if (event.cancelable) event.preventDefault()
    else ignoreClickUntil = event.timeStamp + 350
    turnPage(step)
  }
}

function turnPage(dir: number) {
  if (!pageBox.value) return
  const { index, total } = pageMetrics(pageBox.value)
  if (index + dir < 0 || index + dir >= total) stepChapter(dir, dir < 0)
  else jumpPage(index + dir + 1)
}

function readerKey(event: KeyboardEvent) {
  if (stage.value !== 'reader' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key === 'Escape') {
    if (showSet.value || showToc.value) {
      event.preventDefault()
      showSet.value = false
      showToc.value = false
    }
    return
  }
  if (showSet.value || showToc.value || !readerPaged.value || !html.value || (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]'))) return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    turnPage(event.key === 'ArrowLeft' ? -1 : 1)
  }
}

// 横竖屏切换、设置面板锁定滚动条都会改变分栏宽度。
watch(pageBox, (box, _, cleanup) => {
  if (!box || typeof ResizeObserver === 'undefined') return
  let width = box.clientWidth
  let height = box.clientHeight
  const observer = new ResizeObserver(() => {
    if (width === box.clientWidth && height === box.clientHeight) return
    width = box.clientWidth
    height = box.clientHeight
    if (pageBox.value !== box || !readerPaged.value || !activeKey.value || !width) return
    const ratio = (pageNumber.value - 1) / Math.max(1, pageTotal.value - 1)
    box.scrollTo({ left: pageLeft(ratio, box), behavior: 'instant' })
    updateReading()
  })
  observer.observe(box)
  cleanup(() => observer.disconnect())
})

function visibilityChanged() {
  if (document.hidden) recordPosition()
  else updateReading()
}

onMounted(() => {
  void texts('list')
  window.addEventListener('pagehide', recordPosition)
  document.addEventListener('visibilitychange', visibilityChanged)
  window.addEventListener('keydown', readerKey)
})
onBeforeUnmount(() => {
  clearTimeout(scrollTimer)
  recordPosition()
  window.removeEventListener('pagehide', recordPosition)
  document.removeEventListener('visibilitychange', visibilityChanged)
  window.removeEventListener('keydown', readerKey)
})
const rprefs = reactive({ ...DEFAULT_PREFS })
const isImageReader=computed(()=>stage.value==='reader'&&chapterKind(curChapter.value??undefined)==='image')
const readerPaged=computed(()=>rprefs.pages&&!isImageReader.value)

watch(() => [rprefs.pages, rprefs.size, rprefs.serif, rprefs.lh, rprefs.spacing] as const, async (_, [wasPaged]) => {
  const box = pageBox.value
  if (!box || stage.value !== 'reader' || !html.value) return
  const ratio = position(box, wasPaged)
  const anchor = ratio > 0 && ratio < 1 ? visibleParagraph(box, wasPaged, innerHeight) : undefined
  await nextTick()
  if (box !== pageBox.value || stage.value !== 'reader') return
  restorePosition(ratio)
  if (anchor && box.contains(anchor.el)) {
    const rect = anchor.el.getClientRects()[0]
    if (rect && rprefs.pages) {
      const x = box.scrollLeft + rect.left - box.getBoundingClientRect().left
      jumpPage(1 + Math.floor((x + 1) / Math.max(1, box.clientWidth)))
      return
    }
    if (rect) window.scrollBy({ top: rect.top - (wasPaged ? 72 : anchor.top), behavior: 'instant' })
  }
  updateReading()
})

/** 整页底色（含滚动条轨道）跟着所选背景走，否则会露出 reader.css 的默认深色 */
watchEffect(() => {
  if (stage.value !== 'reader') {
    document.body.style.removeProperty('--reader-bg')
    document.body.style.removeProperty('--reader-scheme')
    return
  }
  const c = R_BGS.find((b) => b.id === rprefs.bg)
  document.body.style.setProperty('--reader-bg', c?.color ?? '#f6f1e4')
  document.body.style.setProperty('--reader-scheme', rprefs.bg === 'night' ? 'dark' : 'light')
})

/**
 * 设置面板打开时收起滚动条。
 * 滚动条轨道是浏览器画在页面内容之上的，遮罩再宽也盖不到它，只能让它先别出现。
 */
watchEffect(() => {
  const lock = stage.value === 'reader' && (showSet.value || showToc.value)
  document.documentElement.style.overflow = lock ? 'hidden' : ''
})

function loadPrefs() {
  try {
    Object.assign(rprefs, JSON.parse(localStorage.getItem(RSET_KEY) || '{}'))
  } catch {
    /* 用默认值 */
  }
  if (!R_BGS.some((b) => b.id === rprefs.bg)) rprefs.bg = 'paper'
  if (!R_BGS.some((b) => b.id === rprefs.lightBg) || rprefs.lightBg === 'night')
    rprefs.lightBg = rprefs.bg === 'night' ? 'paper' : rprefs.bg
}
function savePrefs() {
  try { localStorage.setItem(RSET_KEY, JSON.stringify(rprefs)) } catch { /* 仅本次生效 */ }
}

const sizeIdx = computed(() => R_SIZES.indexOf(rprefs.size))

function stepSize(delta: number) {
  const i = sizeIdx.value + delta
  if (i < 0 || i >= R_SIZES.length) return
  rprefs.size = R_SIZES[i]
  savePrefs()
}

function resetPrefs() {
  Object.assign(rprefs, DEFAULT_PREFS)
  savePrefs()
}

const isNight = computed(() => rprefs.bg === 'night')

function setBg(id: string) {
  if (id !== 'night') rprefs.lightBg = id
  rprefs.bg = id
  savePrefs()
}

function toggleNight() {
  if (rprefs.bg === 'night') {
    rprefs.bg = rprefs.lightBg && rprefs.lightBg !== 'night' ? rprefs.lightBg : 'paper'
  } else {
    rprefs.lightBg = rprefs.bg
    rprefs.bg = 'night'
  }
  savePrefs()
}

function readProgress(): Record<string, ProgressItem> {
  try {
    const records = JSON.parse(localStorage.getItem(PROG_KEY) || '{}')
    if (!records || Array.isArray(records) || typeof records!=='object') return {}
    return Object.fromEntries(Object.entries<ProgressItem>(records).filter(([,item])=>item && Number.isFinite(item.at)))
  } catch {
    return {}
  }
}
function saveProgress(bookUrl: string, data: Partial<ProgressItem>) {
  const all = readProgress()
  const old=all[bookUrl]
  if(old && (old.sourceId==null?old.srcIndex===data.srcIndex:old.sourceId===data.sourceId)) delete all[bookUrl]
  all[posKey(bookUrl)] = { ...data, at: Date.now() } as ProgressItem
  try { localStorage.setItem(PROG_KEY, JSON.stringify(all)) } catch {
    toast('本机空间不足或浏览器禁止保存，未能记录阅读进度','err')
    return
  }
  loadRecent()
}
function syncProgress(event: StorageEvent) {
  if (event.key===PROG_KEY || event.key===null) loadRecent()
}
onMounted(()=>window.addEventListener('storage',syncProgress))
onBeforeUnmount(()=>window.removeEventListener('storage',syncProgress))
function loadRecent() {
  const all = readProgress()
  progressAll.value = all
  recent.value = Object.values(all)
    .sort((a, b) => b.at - a.at)
    .slice(0, 8)
}

async function clearRecent() {
  if (!(await confirmDialog({ title: '清除阅读记录', text: '清除全部阅读记录？', okText: '清除', danger: true }))) return
  shelf.clearPositions()
  progressAll.value={}
  try { localStorage.removeItem(PROG_KEY) } catch {}
  recent.value = []
  toast('已清除', 'ok')
}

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

/** 分类跟着下拉框选的源走；选「全部书源」时用第一个配了分类的 */
let pickSeq = 0

/** 小说书源列表走会话缓存，切页回来不再重复请求和解析 */
function loadSourceList(signal?: AbortSignal) {
  return cached<BookSource[]>(
    'book:sources:v2',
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
      })
    },
    signal,
    (list) => list.length > 0,
  )
}

async function pickCatSource() {
  const seq = ++pickSeq
  const signal = pickScope.next()
  sectionScope.abort()
  categoryScope.abort()
  searchScope.abort()
  sectionsScope.abort()
  sectionSeq += 1
  catSeq += 1
  searchSeq += 1
  loadingSection.value = false
  loadingCat.value = false
  loadingSections.value = true
  searching.value = false
  const list = srcIndex.value === -1 ? sources.value : [sources.value[srcIndex.value]].filter(Boolean)
  catSources.value = []
  catItems.value = []
  curCat.value = ''
  catPage.value = 1
  catHasNext.value = false

  categories.value = []
  catSource.value = null
  const pending = list
    .filter(s => !!s.ruleExplore?.bookList)
    .map(src => ({ src, dynamic: /^\s*(?:@js:|<js>)/.test(src.exploreUrl || '') }))
  const resolve = async ({ src }: { src: BookSource }) => {
    let cats: ExploreCategory[] = []
    try {
      cats = await within(signal, 15000, active => parseExploreUrl(src, { signal: active }))
    } catch (e) {
      if (isAbortError(e) || signal.aborted) return null
      // 没有分类时仍可尝试首页。
    }
    return { src, cats }
  }
  // 静态分类可以马上展示。脚本分类可能需要请求源站，后台补齐，不阻塞首屏。
  const dynamic = Promise.all(pending.filter(x => x.dynamic).map(resolve))
  const immediate = await Promise.all(pending.filter(x => !x.dynamic).map(resolve))
  if (seq !== pickSeq || signal.aborted) return
  catSources.value = immediate.filter(x => x !== null)
  const start = () => {
    const first = catSources.value.find(x => x.cats.length) ?? catSources.value[0]
    catSource.value = first?.src ?? null
    categories.value = first?.cats ?? []
    return loadSections()
  }
  const initial = catSources.value.length ? start() : null
  const initialSeq = sectionsSeq
  const late = (await dynamic).filter(x => x !== null)
  if (seq !== pickSeq || signal.aborted) return
  catSources.value.push(...late)
  if (!initial) {
    void start()
    return
  }
  if (!late.length) return
  await initial
  if (seq !== pickSeq || signal.aborted || initialSeq !== sectionsSeq) return
  if (!sections.value.length) {
    if (stage.value === 'home') void loadSections(false, late)
  } else if (!categories.value.length && stage.value === 'home') {
    const fallback = late.find(x => x.cats.length)
    if (fallback) {
      catSource.value = fallback.src
      categories.value = fallback.cats
    }
  }
}

/* ---------- 分区行：热门榜单、最近更新，点「查看全部」进网格页 ---------- */

interface BookSection {
  ranked?:boolean
  key: string
  srcIndex: number
  sourceName: string
  title: string
  cat: ExploreCategory
  items: (BookItem & { srcIndex: number })[]
}

const sections = ref<BookSection[]>([])
const loadingSections = ref(false)
/** 每行卡片数：一屏六七张，给够横向滑一会的量 */
const ROW_SIZE = 18

let sectionsSeq = 0
const sectionsErr = ref('')

/** 同一分类在不同源站只是路径别名，或者干脆返回同一批书时，用来判重 */
function listSignature(list: BookItem[]): string {
  return list
    .filter((b) => b.name)
    .map((b) => `${b.name}|${b.url}`)
    .join('\n')
}

async function loadSections(fresh=false, candidates = catSources.value) {
  const seq=++sectionsSeq
  const signal=sectionsScope.next()
  sectionsErr.value=''
  sections.value=[]
  loadingSections.value=true
  const chosen=candidates.slice()
  const blocked=new Map<BookSource,string>()
  try {
    let preferred=''
    try { preferred=localStorage.getItem('moe.explore.last')||'' } catch {}
    chosen.sort((a,b)=>Number(String(b.src.sourceId)===preferred)-Number(String(a.src.sourceId)===preferred))
    const seen=new Set<string>()
    const rows: BookSection[]=[]
    for(let slot=0;slot<2;slot++) {
      const choices=chosen.flatMap(({src,cats})=>{
        const cat=choose(cats,x=>x.name)[slot]?.value ?? (slot===0 && !cats.length ? {name:'书源首页',url:''}:undefined)
        if(!cat)return []
        return [{src,cat,cats}]
      })
      // 同类栏目之间可以竞速，普通分类仅在榜单或更新均不可用时补位。
      const preferredRows=choices.filter(({cat})=>slot===1
        ? choose([cat],x=>x.name)[0]?.ranked
        : /更新|上架|新着|updates/i.test(cat.name))
      const fallback=choices.filter(choice=>!preferredRows.includes(choice))
      // Some sources serve the same list at both URLs. Try one different chart per source.
      if(slot===1){
        for(const {src,cats,cat} of preferredRows.slice()){
          const alternate=cats.find(c=>c.url!==cat.url && choose([c],x=>x.name)[0]?.ranked)
          if(alternate)preferredRows.push({src,cats,cat:alternate})
        }
      }
      if(choices.length===1){
        const {src,cats}=choices[0]
        const used=new Set([...preferredRows,...fallback].map(c=>c.cat.url))
        for(const cat of cats.filter(c=>c.url&&!used.has(c.url)&&!rows.some(r=>r.cat.url===c.url)).slice(0,2))
          fallback.push({src,cat,cats})
      }
      const tryRows=(pool:typeof choices)=>firstValid(pool,signal,async ({src,cat,cats},active)=>{
        if(blocked.has(src))throw Error(blocked.get(src))
        const list=await measure('小说',src.sourceId??0,'发现',()=>exploreCategory(src,cat.url,1,{signal:active,fresh}),items=>items.length>0)
          .catch(e=>{
            if(e instanceof Error&&/浏览器验证|需要登录|返回 403/.test(e.message))blocked.set(src,e.message)
            throw e
          })
        const items=list.filter(b=>b.name && b.url).slice(0,ROW_SIZE)
        return {src,cat,cats,items}
      },x=>x.items.length>0&&!seen.has(listSignature(x.items)))
      const hit=(await tryRows(preferredRows)) ?? (await tryRows(fallback))
      if(seq!==sectionsSeq||signal.aborted)return
      if(!hit) continue
      const {src,cat,cats,items}=hit
      const idx=sources.value.indexOf(src)
      if(!rows.length) {
        catSource.value=src
        categories.value=cats
        try {localStorage.setItem('moe.explore.last',String(src.sourceId))} catch {}
      }
      seen.add(listSignature(items))
      rows.push({key:idx+'-'+slot,srcIndex:idx,sourceName:sourceName(idx),title:cat.name,ranked:choose([cat],x=>x.name)[0]?.ranked,cat,
        items:items.map(b=>({...b,srcIndex:idx}))})
      sections.value=rows.slice()
      const row = sections.value[rows.length - 1]
      if (row) void fillMissingCovers(row.items.slice(0, 6), signal)
    }
    if(!rows.length) sectionsErr.value=(chosen.length===1&&blocked.get(chosen[0].src))||'当前书源没有返回有效分区，可切换书源或使用搜索'
  } finally {
    if(seq===sectionsSeq && !signal.aborted) loadingSections.value=false
  }
}
function onMore(sec: BookSection) {
  openSection(sec)
}

const sectionView = ref<{ srcIndex: number; sourceName: string; title: string; cat: ExploreCategory } | null>(null)
const sectionItems = ref<(BookItem & { srcIndex: number })[]>([])
const sectionPage = ref(1)
const sectionHasNext = ref(false)
const loadingSection = ref(false)
/** 分区页也沿用分类页签 + 筛选 + 网格的浏览布局 */
const sectionSort = ref<'default' | 'name'>('default')
const sectionCatPills = computed(() => {
  const cur = sectionView.value?.cat
  const cats = catSources.value.find(x=>sources.value[sectionView.value?.srcIndex??-1]===x.src)?.cats ?? categories.value
  const rest = cats.filter((c) => c !== cur).slice(0, 23)
  return cur ? [cur, ...rest] : rest
})
const sectionShown = computed(() =>
  sectionSort.value === 'name'
    ? [...sectionItems.value].sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    : sectionItems.value,
)
/** 详情是从分区页/结果页进来的，返回时回原列表 */
const fromStage = ref<Stage>('home')

let sectionSeq = 0

async function openSection(sec: BookSection, page = 1) {
  const src = sources.value[sec.srcIndex]
  if (!src) return
  const seq = ++sectionSeq
  const signal = sectionScope.next()
  if (page === 1) {
    stage.value = 'section'
    sectionView.value = { srcIndex: sec.srcIndex, sourceName: sec.sourceName, title: sec.title, cat: sec.cat }
    sectionItems.value = []
  }
  loadingSection.value = true
  try {
    const batch=await sectionPool(page,signal,async n=>{
      let list=await exploreCategory(src,sec.cat.url,n,{signal})
      if(n===1&&!list.length)list=await exploreCategory(src,sec.cat.url,n,{signal,fresh:true})
      return {items:list.filter(x=>x.name&&x.url).map(x=>({...x,srcIndex:sec.srcIndex})),more:!!list.length}
    })
    if(seq!==sectionSeq||signal.aborted)return
    sectionHasNext.value=batch.more

    if(page>1&&!batch.items.length)return
    sectionItems.value=batch.items
    sectionPage.value=page
    void fillMissingCovers(sectionItems.value, signal)
  } catch (e) {
    if (isAbortError(e) || signal.aborted) return
    if (seq === sectionSeq) toast(e instanceof Error ? e.message : '这个分类加载失败', 'err')
  } finally {
    if (seq === sectionSeq && !signal.aborted) loadingSection.value = false
  }
}

function gotoSectionPage(page: number) {
  const v = sectionView.value
  if (!v) return
  openSection(
    { key: `${v.srcIndex}-${v.cat.name}`, srcIndex: v.srcIndex, sourceName: v.sourceName, title: v.title, cat: v.cat, items: [] },
    page,
  )
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

async function boot() {
  booting.value = true
  err.value = ''
  const signal = bootScope.next()
  try {
    const [list,cfg] = await Promise.all([loadSourceList(signal),loadSiteConfig().catch(()=>null)])
    if (signal.aborted) return
    sources.value = list
    levels.value = levelMap(list.map(s => ({ id: s.sourceId!, is_special: s.isSpecial })))
    const index=list.length?Math.max(0,list.findIndex(s=>String(s.sourceId)===cfg?.book_default)):-1
    if(srcIndex.value!==index){skipPick=true;srcIndex.value=index}
    if (!list.length) {
      err.value = '还没有添加小说源。请在后台「小说源」中导入 JSON 书源。'
      return
    }
    void pickCatSource()
  } catch (e) {
    if (isAbortError(e) || signal.aborted) return
    err.value = e instanceof Error ? e.message : '书源加载失败'
  } finally {
    if (!signal.aborted) booting.value = false
  }
}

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
    void fillMissingCovers(results.value, signal)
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

/**
 * 分类浏览：地址用分类里给的，解析规则走那个书源的 ruleExplore。
 * 当前源被源站拦了、或者规则解析不出东西时，顺着备选源往下试——
 * 不少书站对服务器 IP 有挑战页，只试一个源的话整块分类就永远是空的。
 * 翻页时认准当前这个源，不再换。
 */
const BROWSE_PAGE_SIZE = PAGE_SIZE
const MAX_SOURCE_PAGES = 50

/** 浏览全部按本地每页 18 本切；源站一页可能给 20~60 本，攒够 18 本再切，多出来的留给下一页 */
let catAccum: (BookItem & { srcIndex: number })[] = []
let catSeen = new Set<string>()
let catNextSourcePage = 1
let catSourceDone = false
let catPoolSrc: BookSource | null = null
let catPoolCat: ExploreCategory | null = null
let catPoolCats: ExploreCategory[] = []
let catPoolIdx = 0
let catSeq = 0

function resetCatPool() {
  catAccum = []
  catSeen = new Set<string>()
  catNextSourcePage = 1
  catSourceDone = false
  catPoolSrc = null
  catPoolCat = null
  catPoolCats = []
  catPoolIdx = 0
}

function itemKey(b: BookItem): string {
  return b.url || `${b.name}|${b.author}`
}

async function fillCatPool(
  src: BookSource,
  idx: number,
  cat: ExploreCategory,
  cats: ExploreCategory[],
  need: number,
  signal: AbortSignal,
  seq: number,
): Promise<{ ok: boolean; aborted: boolean }> {
  const fetchPage = (page: number, fresh: boolean) =>
    exploreCategory(src, cat.url, page, { signal, fresh }).catch((e) => {
      if (isAbortError(e) || signal.aborted) throw e
      return null
    })
  while (catAccum.length < need && !catSourceDone && catNextSourcePage <= MAX_SOURCE_PAGES) {
    throwIfAborted(signal)
    const sourcePage = catNextSourcePage
    let list = await fetchPage(sourcePage, false)
    if (seq !== catSeq || signal.aborted) return { ok: false, aborted: true }
    if ((!list || !list.length) && sourcePage === 1 && !signal.aborted) {
      list = await fetchPage(sourcePage, true)
      if (seq !== catSeq || signal.aborted) return { ok: false, aborted: true }
    }
    if (!list || !list.length) {
      catSourceDone = true
      break
    }
    const items = list.filter((b) => b.name)
    let added = 0
    for (const b of items) {
      const k = itemKey(b)
      if (!k || catSeen.has(k)) continue
      catSeen.add(k)
      catAccum.push({ ...b, srcIndex: idx })
      added += 1
    }
    catNextSourcePage += 1
    if (!added) {
      // 源站忽略页码反复返回同一页，别在原地死循环
      catSourceDone = true
      break
    }
  }
  if (seq !== catSeq || signal.aborted) return { ok: false, aborted: true }
  if (catNextSourcePage > MAX_SOURCE_PAGES) catSourceDone = true
  catPoolSrc = src
  catPoolCat = cat
  catPoolCats = cats
  catPoolIdx = idx
  return { ok: catAccum.length > 0, aborted: false }
}

/**
 * 分类浏览：地址用分类里给的，解析规则走那个书源的 ruleExplore。
 * 当前源被源站拦了、或者规则解析不出东西时，顺着备选源往下试。
 * 翻页时认准当前这个源，不再换；本地每页固定 18 本。
 */
async function loadCategory(cat: ExploreCategory, page = 1, opts?: { keepPool?: boolean }) {
  if (!catSources.value.length) return
  const seq = ++catSeq
  const signal = categoryScope.next()
  const keepPool =
    !!opts?.keepPool &&
    !!catPoolSrc &&
    !!catPoolCat &&
    catPoolCat.url === cat.url

  curCat.value = cat.name
  const reset = !keepPool && page === 1
  if (reset) {
    stage.value = 'browse'
    window.scrollTo({ top: 0, behavior: 'smooth' })
    resetCatPool()
  } else if (!keepPool) {
    resetCatPool()
  }
  loadingCat.value = true
  if (reset) catItems.value = []

  const primary = catPoolSrc || catSource.value
  const order =
    reset || (page === 1 && !keepPool)
      ? [
          ...catSources.value.filter((c) => c.src === primary),
          ...catSources.value.filter((c) => c.src !== primary),
        ]
      : catSources.value.filter((c) => c.src === primary)
  const need = page * BROWSE_PAGE_SIZE
  const start = (page - 1) * BROWSE_PAGE_SIZE

  try {
    let matched = false
    for (const { src, cats } of order) {
      throwIfAborted(signal)
      const target =
        keepPool && catPoolCat
          ? catPoolCat
          : src === primary
            ? cat
            : cats[0]
      if (!target) continue
      const idx = sources.value.indexOf(src)
      if (idx < 0) continue
      if (!keepPool) {
        // 换备选源时从第一页重新攒
        catAccum = []
        catSeen = new Set<string>()
        catNextSourcePage = 1
        catSourceDone = false
          }
      const res = await fillCatPool(src, idx, target, cats, need, signal, seq)
      if (res.aborted || seq !== catSeq) return
      if (!res.ok) continue
      matched = true
      catSource.value = src
      categories.value = cats
      curCat.value = target.name
      const slice = catAccum.slice(start, start + BROWSE_PAGE_SIZE)
      if (!slice.length && page > 1) {
        // 翻过头了：内容留着，只是不再给下一页
        catHasNext.value = false
        catPage.value = page - 1
        return
      }
      catItems.value = slice
      catPage.value = page
      catHasNext.value = catAccum.length > start + BROWSE_PAGE_SIZE || !catSourceDone
      void fillMissingCovers(catItems.value, signal)
      return
    }

    if (page > 1) {
      catHasNext.value = false
      return
    }
    catItems.value = []
    catHasNext.value = false
    toast('这些书源的分类都没内容，可能被源站拦了', 'err')
  } catch (e) {
    if (isAbortError(e) || signal.aborted) return
    if (seq === catSeq) toast(e instanceof Error ? e.message : '分类加载失败', 'err')
  } finally {
    if (seq === catSeq && !signal.aborted) loadingCat.value = false
  }
}
/** 翻页后把这一块滚回视野顶部，不然人还停在上一页的位置 */
function gotoCatPage(page: number) {
  if (!curCat.value) return
  const cat = categories.value.find((c) => c.name === curCat.value)
  if (cat) void loadCategory(cat, page, { keepPool: true })
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

/* ---------- 浏览页：完整分类筛选 + 网格 ---------- */

const browseSort = ref<'default' | 'name'>('default')
const browseShown = computed(() =>
  browseSort.value === 'name'
    ? [...catItems.value].sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    : catItems.value,
)
const browseEmpty = computed(() => {
  if (!catItems.value.length) return '这个分类没有内容'
  if (!browseShown.value.length) return '当前筛选下没有内容'
  return ''
})

/** 从首页分类胶囊 /「浏览全部小说」进入，带上对应分类筛选 */
function openBrowseCat(index: number) {
  const cat = categories.value[index]
  if (!cat) return
  browseSort.value = 'default'
  loadCategory(cat)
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
const otherBooks=computed(()=>{
  const b=results.value.find(x=>x.url===book.value?.url && x.srcIndex===srcIndex.value)
  return b?results.value.filter(x=>x.srcIndex!==b.srcIndex&&workKey(b)===workKey(x)):[]
})
async function changeBook(b:BookItem & {srcIndex:number}) {
  const previous=recentChapter.value?.name
  const origin=fromStage.value
  const seq=detailSeq+1
  await openBook(b.srcIndex,b.url,b.name)
  if(seq!==detailSeq)return
  fromStage.value=origin
  if(previous){
    const chapter=findChapter(chapters.value,previous)
    if(chapter)await read(chapter)
    else toast('未找到同名章节，请手动选择')
  }
}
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

/** 书源名：结果卡片右上角标出处 */
function sourceName(idx: number) {
  const s = sources.value[idx]
  return s?.bookSourceName || s?.name || ''
}

/** 清除搜索筛选，回到原来的首页内容 */
function clearResults() {
  searchScope.abort()
  searchSeq += 1
  searching.value = false
  categoryScope.abort()
  stage.value = 'home'
  q.value = ''
  results.value = []
  catItems.value = []
  curCat.value = ''
  err.value = ''
  resultSrcFilter.value = -1
  resultSort.value = 'default'
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

/** 打开详情前记住来源列表，返回时别把人丢回首页 */
let skipPick = false
let detailSeq = 0
let beforeBook = { top: 0, source: -1 }
const introOpen = ref(false)

const kindTags = computed(() =>
  [
    ...new Set(
      (info.value?.kind || '')
        .split(/[,，/|、·\s]+/)
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ].slice(0, 6),
)

function retryToc() {
  if(localTxt.value)return
  if (book.value) void openBook(srcIndex.value, book.value.url, book.value.name, true)
}

async function openBook(idx: number, bookUrl: string, title: string, fresh = false, mediaKind?: BookMediaKind) {
  cancelLocalOpen();clearLocalTxt()
  legadoAudioScope.abort()
  preparingAudio.value = false
  audioRecent.value = null
  if(book.value?.url!==bookUrl||srcIndex.value!==idx){imageRecent.value=null;imagePositions.clear()}
  imagePages.value=[]
  tocPage.value = 1
  tocQuery.value = ''
  const seq = ++detailSeq
  const signal = detailScope.next()
  readerScope.abort()
  prefetchScope.abort()
  if (!fresh && stage.value !== 'detail') {
    beforeBook = { top: window.scrollY, source: srcIndex.value }
    fromStage.value = stage.value === 'section' || stage.value === 'results' || stage.value === 'browse' ? stage.value : 'home'
  }
  introOpen.value = false
  stage.value = 'detail'
  window.scrollTo({top:0, behavior:'instant'})
  book.value = { url: bookUrl, name: title, ...(mediaKind ? {mediaKind} : {}) }
  info.value = null
  coverBroken.value = false
  chapters.value = []
  err.value = ''
  /** 换源会触发 watch(srcIndex) 重算分类；这次是程序改的，不该清掉结果页 */
  if (srcIndex.value !== idx) {
    skipPick = true
    srcIndex.value = idx
  }
  const src = sources.value[idx]
  if (!src) return

  const hasInfo = !!src.ruleBookInfo
  infoLoading.value = hasInfo
  const infoTask = hasInfo
    ? loadBookInfo(src, bookUrl, { signal, fresh }).catch((e) => {
        if (isAbortError(e) || signal.aborted) throw e
        return null
      })
    : Promise.resolve(null)
  // 详情规则里带 tocUrl 时目录地址依赖详情结果；否则目录与详情并行拉，同 URL 请求会复用
  const tocTask = hasInfo && src.ruleBookInfo?.tocUrl
    ? infoTask.then((bi) => {
        throwIfAborted(signal)
        return loadToc(src, bookUrl, bi?.tocUrl || undefined, { signal, fresh })
      })
    : loadToc(src, bookUrl, undefined, { signal, fresh })

  try {
    const [bi] = await Promise.all([infoTask, tocTask.then((list) => {
      if (seq !== detailSeq || signal.aborted) return
      chapters.value = list
      const at=recentChapter.value?shownChapters.value.indexOf(recentChapter.value):-1
      tocPage.value=at<0?1:Math.floor(at/tocPageSize)+1
      if (!list.length) err.value = '书源未返回可用章节，请重试或切换书源。'
    })])
    if (seq !== detailSeq || signal.aborted) return
    if (bi) {
      info.value = bi
      if (bi.name && book.value) book.value = { ...book.value, name: bi.name }
    }
    if (isAudioBook.value) await restoreLegadoResume(signal)
  } catch (e) {
    if (isAbortError(e) || signal.aborted || seq !== detailSeq) return
    err.value = e instanceof Error ? e.message : '目录加载失败'
  } finally {
    if (seq === detailSeq && !signal.aborted) infoLoading.value = false
  }
}

// The type of the actual item/episode takes precedence over the source's default.
// A mixed-source audiobook must never fall through to the HTML text reader.
function chapterKind(chapter?: Chapter): BookMediaKind {
  if(localTxt.value)return 'text'
  return chapter?.mediaKind || info.value?.mediaKind || book.value?.mediaKind ||
    (curSource.value ? sourceMediaKind(curSource.value) : 'text')
}
const isAudioBook = computed(() => chapterKind() === 'audio' ||
  (chapterKind()!=='image'&&chapters.value.some(ch => chapterKind(ch) === 'audio')))
function audioAllowed(chapter: Chapter) {
  return chapterKind(chapter) === 'audio' && !chapter.isVip && !chapter.isPay && !chapter.isVolume && !!chapter.url
}
const isImageBook=computed(()=>chapterKind()==='image'||(chapterKind()!=='audio'&&chapters.value.some(ch=>chapterKind(ch)==='image')))
function imageAllowed(chapter:Chapter){
  return chapterKind(chapter)==='image'&&!chapter.isVip&&!chapter.isPay&&!chapter.isVolume&&!!chapter.url
}
async function restoreLegadoResume(signal: AbortSignal) {
  const src=curSource.value, b=book.value
  if (!src?.sourceId || !b) return
  try {
    const {source,albumId}=await legadoAlbumIdentity(src.sourceId,b.url)
    if (signal.aborted) return
    const last=readAlbumProgress(albumId,undefined,source)
    const eligible=chapters.value.filter(audioAllowed)
    if (!last || last.index == null || !eligible[last.index]) return
    const candidate=eligible[last.index]
    if (await legadoChapterIdentity(albumId,candidate) === last.chapterId && !signal.aborted) {
      audioRecent.value=candidate
      const shown=shownChapters.value.indexOf(candidate)
      if(shown>=0) tocPage.value=Math.floor(shown/tocPageSize)+1
    }
  } catch { /* playback resume is optional; the directory remains usable */ }
}
async function playLegadoChapter(chapter: Chapter, restart = false) {
  if (!audioAllowed(chapter)) { toast('该章节不是已确认可播放的普通音频', 'err'); return }
  const src = curSource.value, b = book.value
  if (!src?.sourceId || !b) { toast('书源不可用', 'err'); return }
  const signal = legadoAudioScope.next()
  preparingAudio.value = true
  const rows = chapters.value.filter(audioAllowed)
  const selected = rows.indexOf(chapter)
  if (selected < 0) { preparingAudio.value = false; return }
  try {
    const queue = await prepareLegadoAudioQueue({
      sourceId: src.sourceId, albumUrl: b.url, title: b.name, artist: info.value?.author,
      sourceName: src.bookSourceName || src.name || '阅读有声书源', cover: bookCover.value,
      chapters: rows,
    }, selected, async (ch, active) => {
      // Recheck enabled state when a track starts, rather than retaining access
      // forever after an administrator has disabled a source. Browsing a special
      // source explicitly remains allowed; it still never participates in search.
      const current = await loadSearchLevels('read', active)
      if (!current.has(src.sourceId!)) throw Error('该书源已停用')
      return chapterMediaResource(src, {...ch, mediaKind: 'audio'}, {signal: active})
    }, signal)
    if (signal.aborted) return
    audioRecent.value = chapter
    enqueue(queue.rows, queue.index, restart ? 0 : undefined)
    if (rows.length > queue.rows.length) toast(`已加入本批 ${queue.rows.length} 集，可返回目录选择其他集`, 'info')
  } catch (e) {
    if (!signal.aborted && !isAbortError(e)) toast(e instanceof Error ? e.message : '加载音频失败', 'err')
  } finally {
    if (!signal.aborted) preparingAudio.value = false
  }
}

function clearLocalTxt(){
  if(!localTxt.value)return
  localTxt.value=undefined
  localRecent.value=null
  localPositions.clear()
  curChapter.value=null
  chapters.value=[]
  html.value=''
  activeKey.value=''
  tocQuery.value=''
  showSet.value=false;showToc.value=false
}
function releaseLocalOnPageHide(){
  if(localTxt.value){backHome()}
  else cancelLocalOpen()
}
onMounted(()=>window.addEventListener('pagehide',releaseLocalOnPageHide))
onBeforeUnmount(()=>window.removeEventListener('pagehide',releaseLocalOnPageHide))

async function openLocalTxt(event:Event){
  const input=event.target as HTMLInputElement
  const file=input.files?.[0]
  input.value=''
  if(!file||stage.value!=='home')return
  cancelLocalOpen()
  const seq=localOpenSeq
  const encoding=localEncoding.value
  localLoading.value=true;localError.value=''
  try{
    if(!/\.txt$/i.test(file.name))throw Error('请选择 .txt 纯文本文件')
    if(!file.size||file.size>4*1024*1024)throw Error('TXT 文件为空或超过 4 MiB')
    const pending=new Promise<ArrayBuffer>((ok,fail)=>{
      const reader=new FileReader()
      localFileReader=reader
      reader.onerror=()=>fail(Error('无法读取 TXT'))
      reader.onabort=()=>fail(Error('已取消打开 TXT'))
      reader.onload=()=>reader.result instanceof ArrayBuffer?ok(reader.result):fail(Error('无法读取 TXT'))
      reader.readAsArrayBuffer(file)
    })
    const buffer=await pending
    if(seq!==localOpenSeq||stage.value!=='home')return
    const parsed=parseLocalTxt(file.name,new Uint8Array(buffer),encoding)
    if(seq!==localOpenSeq||stage.value!=='home')return
    // Stop pre-existing ordinary source work; local text never goes through it.
    localHomeError=err.value||(booting.value||loadingSections.value?'书源加载已暂停，可重新加载或搜索':'')
    bootScope.abort();pickScope.abort();sectionsScope.abort();searchScope.abort()
    stopPageRequests();readingSeqReset();detailSeq++;sectionSeq++;catSeq++;sectionsSeq++;searchSeq++
    booting.value=false;loadingSections.value=false;loadingSection.value=false;loadingCat.value=false;searching.value=false
    infoLoading.value=false;loadingChapter.value=false
    clearLocalTxt()
    localTxt.value=parsed
    book.value=null;info.value=null;html.value='';imagePages.value=[];activeKey.value=''
    chapters.value=parsed.chapters.map((c,i)=>({name:c.name,url:'local-txt:'+i,index:i,mediaKind:'text'}))
    curChapter.value=null;localRecent.value=null;tocQuery.value='';tocPage.value=1
    err.value='';fromStage.value='home';stage.value='detail'
    window.scrollTo({top:0,behavior:'instant'})
  }catch(e){if(seq===localOpenSeq&&stage.value==='home')localError.value=e instanceof Error?e.message:'无法读取 TXT'}
  finally{if(seq===localOpenSeq){if(localFileReader?.readyState===FileReader.LOADING)localFileReader.abort();localFileReader=undefined;localLoading.value=false}}
}

async function readLocalTxt(chapter:Chapter,resume:boolean,fromEnd:boolean){
  const current=localTxt.value
  const index=chapters.value.findIndex(c=>c===chapter)
  if(!current||index<0||!current.chapters[index])return
  clearTimeout(scrollTimer);recordPosition();readerScope.abort();prefetchScope.abort()
  const seq=++readSeq
  activeKey.value='';html.value='';err.value='';showSet.value=false;showToc.value=false;chromeVisible.value=true
  curChapter.value=chapter;localRecent.value=chapter;loadingChapter.value=true;stage.value='reader'
  html.value=localTxtHtml(current.chapters[index])
  activeKey.value=chapter.url
  loadingChapter.value=false
  await nextTick()
  if(seq!==readSeq||localTxt.value!==current||stage.value!=='reader')return
  restorePosition(fromEnd?1:resume?localPositions.get(chapter.url)??0:0)
  updateReading()
}

let readSeq = 0

async function read(chapter: Chapter, resume=false, fresh=false, fromEnd=false) {
  if(localTxt.value){await readLocalTxt(chapter,resume,fromEnd);return}
  const kind = chapterKind(chapter)
  if (kind === 'audio') { await playLegadoChapter(chapter); return }
  if(kind==='image'&&!imageAllowed(chapter)){toast('该章节不是可直接阅读的普通图片','err');return}
  if (kind !== 'text' && kind!=='image') { toast('此媒体类型暂未接入阅读页', 'err'); return }
  clearTimeout(scrollTimer)
  prepared = false
  recordPosition()
  activeKey.value=''
  const src = curSource.value
  const b = book.value
  if (!src || !b) return
  const seq = ++readSeq
  const signal = readerScope.next()
  loadingChapter.value = true
  stage.value = 'reader'
  html.value = ''
  imagePages.value=[]
  err.value = ''
  showSet.value = false
  showToc.value = false
  chromeVisible.value = true
  curChapter.value = chapter
  try {
    if(kind==='image'){
      prefetchScope.abort()
      if(!src.sourceId)throw Error('书源不可用')
      const current=await loadSearchLevels('read',signal)
      if(!current.has(src.sourceId))throw Error('该书源已停用')
      const pages=await chapterImageResources(src,chapter,{signal,fresh})
      if(seq!==readSeq||signal.aborted)return
      imagePages.value=pages.urls
      imageRecent.value=chapter
      const offset=fromEnd?1:resume?(imagePositions.get(chapter.url)??0):0
      loadingChapter.value=false
      await nextTick()
      if(seq!==readSeq||signal.aborted)return
      restorePosition(offset)
      recordPosition()
      return
    }
    const keys = chapterUrls(chapter).map(posKey)
    const key = keys[0]
    const positionKey = keys.find(k => shelf.positions.value[k] != null)
    const offset = fromEnd ? 1 : resume && positionKey ? bounded(shelf.positions.value[positionKey]) : 0
    const savedKey = keys.find(k => saved.value.some(x => x.key === k))
    const local = !fresh && savedKey ? await savedChapter(savedKey).catch(() => undefined) : undefined
    if (seq !== readSeq || signal.aborted) return
    const stored = local ? sanitize(local.html) : ''
    if (fresh || readable(stored)) prefetchScope.abort()
    const text = readable(stored) ? stored : await prefetchScope.take(
      key, signal, active => chapterContent(src, chapter, { signal: active, fresh }),
    )
    if (seq !== readSeq || signal.aborted) return
    if (!readable(text)) throw new Error('书源未返回有效正文，请重试或返回目录换源。')
    html.value = text
    activeKey.value=key
    shelf.remember(key,offset)
    loadingChapter.value=false
    await nextTick()
    if(seq!==readSeq || signal.aborted)return
    restorePosition(offset)
    saveProgress(b.url, { sourceId:src.sourceId, srcIndex: srcIndex.value, bookUrl: b.url, title: b.name, chapter: chapter.name, chapterUrl: chapter.url })
    updateReading()
  } catch (e) {
    if (isAbortError(e) || signal.aborted || seq !== readSeq) return
    if (seq === readSeq) err.value = e instanceof Error ? e.message : '正文加载失败'
  } finally {
    if (seq === readSeq && !signal.aborted) loadingChapter.value = false
  }
}

/** 只预取一章，快速翻页时接手还没完成的任务。 */
function prefetchNext(chapter: Chapter) {
  if(localTxt.value)return
  const src = curSource.value
  if (!src) return
  const index = chapters.value.findIndex((item) => item.url === chapter.url)
  const next = index >= 0 ? chapters.value[index + 1] : undefined
  if (!next || next.url === chapter.url || chapterUrls(next).some(url => saved.value.some(x => x.key === posKey(url)))) return
  prefetchScope.prepare(posKey(next.url), async signal => {
    const text = await chapterContent(src, next, { signal })
    if (!readable(text)) throw new Error('预取正文为空')
    return text
  })
}

/** 目录页的「继续阅读」：优先匹配章节地址，旧记录仅在标题唯一时恢复 */
const recentChapter = computed(() => {
  if(localTxt.value)return localRecent.value
  if (isAudioBook.value) return audioRecent.value
  if(isImageBook.value)return imageRecent.value
  const b = book.value
  if (!b) return null
  const legacy=progressAll.value[b.url]
  const rec = progressAll.value[posKey(b.url)] ?? (legacy && (legacy.sourceId==null?legacy.srcIndex===srcIndex.value:legacy.sourceId===curSource.value?.sourceId) ? legacy : null)
  if (!rec) return null
  return findChapter(chapters.value, rec.chapter, rec.chapterUrl)
})

function readFirst() {
  const first = isAudioBook.value ? chapters.value.find(audioAllowed) : isImageBook.value ? chapters.value.find(imageAllowed) : chapters.value.find(ch => chapterKind(ch) === 'text' && !ch.isVolume)
  if (first) {
    if (chapterKind(first) === 'audio') void playLegadoChapter(first,true)
    else void read(first)
  } else toast('暂无可播放或阅读的普通章节', 'err')
}

function resumeBook() {
  if (recentChapter.value && (!isAudioBook.value || audioAllowed(recentChapter.value))) read(recentChapter.value,true)
  else readFirst()
}

/** 按目录里的位置走上下章；curChapter 就是 chapters 里的那个对象，indexOf 够用 */
const chIndex = computed(() => (curChapter.value ? chapters.value.indexOf(curChapter.value) : -1))

function stepChapter(delta: number, fromEnd = false) {
  const i = chIndex.value + delta
  if (i < 0 || i >= chapters.value.length) return
  read(chapters.value[i], false, false, fromEnd)
}

function openToc() {
  showSet.value = false
  showToc.value = true
  if (tocQuery.value) tocQuery.value = ''
  void nextTick(() => {
    const root = tocDrawerList.value
    if (!root) return
    const el = root.querySelector<HTMLElement>('[aria-current="true"]')
    if (el) root.scrollTop = Math.max(0, el.offsetTop - root.clientHeight / 2 + el.clientHeight / 2)
  })
}
function pickChapter(c: Chapter) {
  showToc.value = false
  void read(c)
}
function openSettings() {
  showToc.value = false
  showSet.value = true
}

function stopPageRequests() {
  sectionScope.abort()
  categoryScope.abort()
  detailScope.abort()
  readerScope.abort()
  prefetchScope.abort()
}

function findOtherEdition() {
  const title = book.value?.name
  if (!title) return
  backHome()
  q.value = title
  void search(1, srcIndex.value)
}

function backHome() {
  const homeError=localTxt.value?localHomeError:''
  localHomeError=''
  cancelLocalOpen();localError.value=''
  clearLocalTxt()
  detailSeq += 1
  sectionSeq += 1
  catSeq += 1
  stopPageRequests()
  loadingSection.value = false
  loadingCat.value = false
  infoLoading.value = false
  loadingChapter.value = false
  stage.value = 'home'
  book.value = null
  info.value = null
  chapters.value = []
  html.value = ''
  imagePages.value=[];imageRecent.value=null;imagePositions.clear()
  err.value = homeError
}

/** 详情页返回：回搜索/分类结果或分区页，保留原来的列表状态 */
function backFromBook() {
  if(localTxt.value){backHome();return}
  detailSeq += 1
  detailScope.abort()
  readerScope.abort()
  prefetchScope.abort()
  readingSeqReset()
  infoLoading.value = false
  const target = fromStage.value
  const { source, top } = beforeBook
  if (srcIndex.value !== source) {
    skipPick = true
    srcIndex.value = source
  }
  stage.value = target
  fromStage.value = 'home'
  void nextTick(() => {
    if (stage.value === target) window.scrollTo({top, behavior:'instant'})
  })
  book.value = null
  info.value = null
  chapters.value = []
  html.value = ''
  imagePages.value=[];imageRecent.value=null;imagePositions.clear()
  err.value = ''
}

function readingSeqReset() {
  readSeq += 1
  loadingChapter.value = false
}

/** 阅读器返回目录：中止在途正文与预取 */
function backToDetail() {
  // 正文加载失败不应盖住已经可用的目录。
  err.value = ''
  if (!shownChapters.value.some(c => c.url === curChapter.value?.url)) tocQuery.value = ''
  const index = shownChapters.value.findIndex(c => c.url === curChapter.value?.url)
  if (index >= 0) tocPage.value = Math.floor(index / tocPageSize) + 1
  recordPosition()
  activeKey.value=''
  readerScope.abort()
  prefetchScope.abort()
  readingSeqReset()
  stage.value = 'detail'
  imagePages.value=[]
  void nextTick(() => {
    const row = tocStart.value?.querySelectorAll('.toc-list button')[index % tocPageSize]
    if (stage.value === 'detail' && row) row.scrollIntoView({block: 'center', behavior:'instant'})
  })
}

const bookRows=computed(()=>sections.value.map(row=>({...row,items:row.items.map(b=>({...b,id:b.url,title:b.name,sourceKey:b.srcIndex,subTitle:b.author}))})))
watch(srcIndex, () => {
  if (skipPick) {
    skipPick = false
    return
  }
  void pickCatSource()
})

function syncScrollState() {
  const scrollable = document.documentElement.scrollHeight - innerHeight
  readRatio.value = scrollable > 0 ? bounded(scrollY / scrollable) : 0
  showTop.value = scrollY > innerHeight
}

function onScroll() {
  if (stage.value !== 'reader' || readerPaged.value) return
  queuePosition()
  syncScrollState()
}

const progressPct = computed(() => {
  if (readerPaged.value) return pageTotal.value > 0 ? Math.min(100, (pageNumber.value / pageTotal.value) * 100) : 0
  return Math.min(100, Math.max(0, readRatio.value * 100))
})

/** 模板里不能直接写 scrollTo：Vue 3 会编译成 _ctx.scrollTo，组件上没有就抛错 */
function scrollTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

onMounted(() => {
  loadPrefs()
  loadRecent()
  boot()
  addEventListener('scroll', onScroll, { passive: true })
})
</script>

<template>
  <!-- ===== 首页 ===== -->
  <template v-if="stage==='home'">
  <section class="card p-3 mb-3 flex flex-wrap items-center gap-2" aria-label="本地 TXT 阅读">
    <button type="button" class="btn btn-soft" @click="localInput?.click()">打开本地 TXT</button>
    <input ref="localInput" type="file" accept=".txt,text/plain" hidden @change="openLocalTxt" aria-label="选择本地 TXT 文件">
    <label class="text-sm text-dim">编码 <select v-model="localEncoding" class="inp" aria-label="TXT 编码"><option value="auto">UTF-8 / UTF-16 BOM</option><option value="gb18030">GB18030</option></select></label>
    <small class="text-dim">仅本次阅读 · 不上传 · 最大 4 MiB</small>
    <span v-if="localLoading" role="status" class="text-sm">正在打开…</span>
    <p v-if="localError" role="alert" class="text-sm text-dim w-full">{{localError}}</p>
  </section>
  <Discovery kind="小说" :snapshot-kind="bookKind(curSource?.bookSourceUrl)" v-model:query="q" v-model:source="srcIndex" :options="sourceOptions" :sections="bookRows" :loading="booting || loadingSections" @library="fillCovers" @restored="shelf.reload();loadRecent();fillCovers()" :error="err || sectionsErr" @retry="boot()" :canBrowse="!!categories.length" :shelf="displayShelf" @browse="openBrowseCat(0)" @search="search(1)" @pick="openBook" @saved="openSaved" @resume="openSaved($event,true)" @more="onMore"/>
  </template>
  <!-- ===== 搜索结果：直接替换主内容区 ===== -->
  <div v-else-if="stage === 'results'" class="book-results flex flex-col gap-7">
    <BrowseBar back-label="返回首页" @back="clearResults">
      <span class="text-[12.5px] text-faint" role="status">{{ searching ? '搜索中，已找到' : '共' }} {{ resultItems.length }} 本</span>
      <span v-if="q.trim()" class="chip on hidden sm:inline-flex">{{ q.trim() }}</span>
      <span class="text-[12.5px] text-faint">
        搜索范围：{{ searchedScope || '普通书源' }}
      </span>
    </BrowseBar>

    <SearchBar v-model="resultQuery" class="result-search" placeholder="搜索小说…" @submit="repeatSearch" />

    <BrowsePanel title="搜索结果">
      <p v-if="searchIssues.length" role="status" class="text-[13px] text-dim">
        {{ searchIssues.join('、') }}
      </p>
      <div v-if="!searching && searchIssues.length && excludedSource===-1 && levels.get(curSource?.sourceId ?? 0) === false && bookKind(curSource?.bookSourceUrl)" class="flex gap-2 flex-wrap">
        <button v-if="sources.length>1" class="btn btn-soft btn-sm" @click="search(1,srcIndex)">用其他书源搜索</button>
        <a v-if="bookKind(curSource?.bookSourceUrl)==='ixdzs8'" :href="'https://ixdzs8.com/bsearch?q='+encodeURIComponent(q.trim())+'&page=1'" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">原站搜索</a>
      </div>
      <template #pills>
        <button class="chip" :class="{ on: resultSrcFilter === -1 }" @click="resultSrcFilter = -1">
          全部书源
        </button>
        <button
          v-for="idx in searchSourceIdxs"
          :key="idx"
          class="chip"
          :class="{ on: resultSrcFilter === idx }"
          @click="resultSrcFilter = idx"
        >
          {{ sourceName(idx) || `书源 ${idx + 1}` }}
        </button>
      </template>

      <template #filters>
        <button class="chip" :class="{on:grouped}" @click="grouped=!grouped">合并同名同作者</button>
        <SelectMenu v-model="resultSort" :options="SORT_OPTIONS" />
        <button v-if="resultSrcFilter !== -1 || resultSort !== 'default' || !grouped" class="btn btn-ghost btn-sm"
          @click="resultSrcFilter = -1; resultSort = 'default'; grouped = true">清除筛选</button>
      </template>

      <MediaGrid
        :loading="searching && !resultItems.length"
        :empty="!resultItems.length ? err || '这些书源都没搜到相关内容' : ''"
      >
        <MediaCard
          v-for="(b, i) in resultItems"
          :key="i"
          :title="b.name"
          :cover="b.cover"
          :sub="b.author"
          :tag="sourceName(b.srcIndex)"
          @click="openBook(b.srcIndex, b.url, b.name, false, b.mediaKind)"
        />
      </MediaGrid>

      <PageNav
        v-if="!searching && resultItems.length"
        :page="searchPage"
        :pages="0"
        :has-next="searchHasNext"
        @change="gotoSearchPage"
      />
    </BrowsePanel>
  </div>

  <!-- ===== 浏览页：完整分类筛选 + 网格 ===== -->
  <div v-else-if="stage === 'browse'" class="flex flex-col gap-7">
    <BrowseBar back-label="返回首页" @back="backHome">
      <span class="hidden sm:inline text-[12.5px] text-faint">共 {{ browseShown.length }} 本</span>
      <span v-if="curCat" class="chip on hidden sm:inline-flex">{{ curCat }}</span>
    </BrowseBar>

    <BrowsePanel title="浏览全部小说" :category="curCat || '全部'">
      <template #pills>
        <button
          v-for="(c, i) in categories"
          :key="i"
          class="chip"
          :class="{ on: curCat === c.name }"
          @click="loadCategory(c)"
        >
          {{ shelf.positions.value[posKey(c.url)]!=null ? "✓ " : "" }}{{ c.name }}
        </button>
      </template>

      <template #filters>
        <SelectMenu v-model="browseSort" :options="SORT_OPTIONS" />
        <span v-if="catSource" class="chip">{{ catSource.bookSourceName || catSource.name }}</span>
        <span class="text-[12.5px] text-faint">{{ browseShown.length }} 本</span>
        <button v-if="browseSort !== 'default'" class="btn btn-ghost btn-sm" @click="browseSort = 'default'">
          清除筛选
        </button>
      </template>

      <MediaGrid :loading="loadingCat" :empty="browseEmpty">
        <MediaCard
          v-for="(b, i) in browseShown"
          :key="i"
          :title="b.name"
          :cover="b.cover"
          :sub="b.author"
          :tag="sourceName(b.srcIndex)"
          @click="openBook(b.srcIndex, b.url, b.name, false, b.mediaKind)"
        />
      </MediaGrid>

      <PageNav
        v-if="!loadingCat && catItems.length"
        :page="catPage"
        :pages="0"
        :has-next="catHasNext"
        @change="gotoCatPage"
      />
    </BrowsePanel>
  </div>

  <!-- ===== 分区页：某个分类的全部内容 ===== -->
  <div v-else-if="stage === 'section'" class="flex flex-col gap-7">
    <BrowseBar back-label="返回" @back="backHome" />

    <BrowsePanel :title="sectionView?.title || '分类浏览'">
      <template #pills>
        <button
          v-for="c in sectionCatPills"
          :key="c.name"
          class="chip"
          :class="{ on: sectionView?.cat.name === c.name }"
          @click="loadCategory(c)"
        >
          {{ c.name }}
        </button>
      </template>

      <template #filters>
        <SelectMenu v-model="sectionSort" :options="SORT_OPTIONS" />
        <span v-if="sectionView" class="chip">{{ sectionView.sourceName }}</span>
        <span class="text-[12.5px] text-faint">{{ sectionShown.length }} 本</span>
      </template>

      <MediaGrid :loading="loadingSection" :empty="!sectionItems.length ? '这个分类没有内容' : ''">
        <MediaCard
          v-for="(b, i) in sectionShown"
          :key="i"
          :title="b.name"
          :cover="b.cover"
          :sub="b.author"
          :tag="sourceName(b.srcIndex)"
          @click="openBook(b.srcIndex, b.url, b.name, false, b.mediaKind)"
        />
      </MediaGrid>

      <PageNav
        v-if="!loadingSection && sectionItems.length"
        :page="sectionPage"
        :pages="0"
        :has-next="sectionHasNext"
        @change="gotoSectionPage"
      />
    </BrowsePanel>
  </div>

  <!-- ===== 目录 ===== -->
  <div v-else-if="stage === 'detail'" class="book-detail space-y-5">
    <BrowseBar v-if="localTxt" back-label="关闭本地文件" @back="backHome" />
    <DetailActions v-else :origin="fromStage" unit="书架" :ready="!!book && !!chapters.length"
      :saved="!!book && shelf.contains(sourceKey,book.url)" @back="backFromBook"
      @toggle="book && shelf.toggle({source:sourceKey,id:book.url,title:book.name,sub:sourceName(srcIndex),cover:bookCover})" />
    <section class="card p-6">
      <div class="book-overview flex gap-5">
        <div
          v-if="bookCover && !coverBroken"
          class="h-[136px] w-[96px] shrink-0 overflow-hidden rounded-[var(--r-s)] border border-line bg-surface-2"
        >
          <LazyImage
            :src="bookCover"
            alt=""
            class="h-full w-full object-cover"
            @error="coverBroken = true"
          />
        </div>
        <div class="min-w-0 flex-1">
          <h1 class="text-[20px] font-extrabold">{{ localTxt?.title || info?.name || book?.name }}</h1>
          <p class="mt-1 text-[13px] text-faint">
            <span v-if="info?.author" class="block">{{ info.author }}</span>
            {{ localTxt ? '本地 TXT（仅本次阅读）' : curSource?.bookSourceName || curSource?.name }} · 共 {{ chapters.length }} {{isAudioBook ? '集' : '章'}}
          </p>
          <div v-if="!localTxt && kindTags.length" class="mt-2 flex flex-wrap gap-1.5">
            <span v-for="t in kindTags" :key="t" class="chip">{{ t }}</span>
          </div>
          <p v-if="info?.lastChapter || info?.updateTime || info?.wordCount" class="mt-2 text-[12.5px] text-faint">
            <template v-if="info?.lastChapter">最新：{{ info.lastChapter }}</template>
            <template v-if="info?.updateTime"> · {{ info.updateTime }}</template>
            <template v-if="info?.wordCount"> · {{ info.wordCount }}</template>
          </p>
        </div>
      </div>
      <div v-if="otherBooks.length && chapters.length" class="mt-3 flex flex-wrap gap-2">
        <button class="chip" v-for="b in otherBooks" :key="b.srcIndex+'-'+b.url" @click="changeBook(b)">换至 {{sourceName(b.srcIndex)}}</button>
      </div>
      <div v-if="chapters.length" class="book-actions mt-4 flex gap-2">
        <button v-if="recentChapter" class="btn" :disabled="preparingAudio" @click="resumeBook">{{ isAudioBook ? '继续听书' : '继续阅读' }}</button>
        <button class="btn" :class="{ 'btn-soft': recentChapter }" :disabled="preparingAudio" @click="readFirst">
          {{ preparingAudio ? '准备中…' : isAudioBook ? (recentChapter ? '从头听书' : '开始听书') : (recentChapter ? '从头阅读' : '开始阅读') }}
        </button>
      </div>
      <div v-if="info?.intro" class="mt-4 text-[13px] leading-relaxed text-dim">
        <p :class="{ 'intro-preview': !introOpen && info.intro.length > 80 }" class="whitespace-pre-line">{{ info.intro }}</p>
        <button v-if="info.intro.length > 80" class="intro-toggle" :aria-expanded="introOpen" @click="introOpen = !introOpen">{{ introOpen ? '收起简介' : '展开简介' }}</button>
      </div>
      <p v-else-if="infoLoading" class="mt-4 flex items-center gap-2 text-[13px] text-faint">
        <Loader2 class="size-4 animate-spin" />加载书籍详情…
      </p>
    </section>

    <section ref="tocStart" class="card p-6 scroll-mt-24">
      <div class="toc-tools">
        <div class="toc-heading">
          <h2 class="h-sec">目录</h2>
          <SelectMenu v-if="tocPages > 1" v-model="tocPage" :options="tocRanges" />
          <button class="btn btn-ghost btn-sm" :aria-pressed="tocDesc" @click="tocDesc = !tocDesc">
            <ArrowUpDown class="size-3.5" />{{ tocDesc ? '倒序' : '正序' }}
          </button>
        </div>
        <div class="toc-search relative">
          <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <input v-model="tocQuery" type="search" class="inp !pl-9" placeholder="搜索章名或章号"
            aria-label="搜索章名或章号" enterkeyhint="search" @keydown.enter="($event.target as HTMLInputElement).blur()" />
        </div>
        <div v-if="tocQuery.trim()" class="toc-range">
          <span role="status" class="text-[12.5px] text-faint">
            找到 {{ shownChapters.length }} 章
          </span>
          <button v-if="tocQuery" class="text-sm text-primary-deep" @click="tocQuery = ''">清空</button>
        </div>
      </div>
      <div v-if="err" class="empty">
        {{ err }}
        <template v-if="book && /^https:\/\/ixdzs8\.com\/read\//i.test(book.url)">
          <a :href="book.url" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm">原站目录</a>
          <button v-if="book.name && sources.length > 1" class="btn btn-soft btn-sm" @click="findOtherEdition">搜索同名书</button>
        </template>
        <button v-if="book" class="btn btn-soft btn-sm" @click="retryToc">重试目录</button>
      </div>
      <div v-else-if="!chapters.length" class="skel h-40"></div>
      <div v-else-if="!shownChapters.length" class="empty !py-8">没有匹配的章节</div>
      <div v-else class="toc-list grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
        <button
          v-for="c in visibleChapters"
          :key="c.url"
          :aria-current="recentChapter?.url === c.url ? 'true' : undefined"
          :class="{ 'bg-primary-soft text-primary-deep': recentChapter?.url === c.url }"
          class="truncate rounded-[var(--r-s)] border border-line px-3 py-2.5 text-left text-[13.5px] font-medium transition-all hover:border-primary-line hover:bg-primary-soft hover:text-primary-deep"
          :title="c.name"
          :disabled="preparingAudio || (chapterKind(c)==='audio' && !audioAllowed(c)) || (chapterKind(c)==='image' && !imageAllowed(c)) || c.isVolume"
          @click="read(c)"
        >
          {{ chapterKind(c) === 'audio' && audioAllowed(c) ? '▶ ' : '' }}{{ c.name }}
        </button>
      </div>
      <PageNav v-if="tocPages > 1" :page="tocPage" :pages="0" :has-next="tocPage < tocPages" @change="goToTocPage" />
    </section>
  </div>

  <!-- ===== 阅读器 ===== -->
  <div v-else class="b-reader breader rd-shell" :class="{ 'is-chrome-hidden': !chromeVisible }" :data-bg="rprefs.bg">
    <header class="rd-top b-top" :inert="!chromeVisible">
      <div class="rd-top-inner">
        <button class="rd-back" aria-label="返回目录" @click="backToDetail">
          <ArrowLeft />返回
        </button>
        <div class="rd-top-title" :title="[localTxt?.title || book?.name, curChapter?.name].filter(Boolean).join(' · ')">
          {{ localTxt?.title || book?.name }}<template v-if="curChapter?.name"><span class="sep">·</span>{{ curChapter.name }}</template>
        </div>
        <div class="rd-top-right">
          <button v-if="!readerPaged && showTop" class="rd-top-textbtn" @click="scrollTop">回到顶部</button>
          <span v-else-if="readerPaged && html" class="rd-page" aria-live="polite">
            <b>{{ pageNumber }}</b><span class="total">/{{ pageTotal }}</span>
          </span>
          <button class="rd-top-btn" :aria-label="isNight ? '切换为白天' : '切换为夜间'" :aria-pressed="isNight" @click="toggleNight">
            <component :is="isNight ? Sun : Moon" />
          </button>
          <button v-if="!isImageReader" class="rd-top-btn" aria-label="阅读设置" @click="openSettings"><Settings2 /></button>
        </div>
      </div>
    </header>

    <div v-if="loadingChapter" class="b-content b-state" role="status">
      <Loader2 class="size-5 animate-spin" />加载正文…
    </div>
    <div v-else-if="err" class="b-content b-state" role="alert">
      <p class="b-state-text">{{ err }}</p>
      <div class="b-state-actions">
        <a v-if="!isImageReader && curChapter && /^https?:\/\//i.test(curChapter.url)" :href="curChapter.url" target="_blank" rel="noopener noreferrer" class="b-state-btn">原站阅读</a>
        <button v-if="err.includes('爱下电子书') && book?.name && sources.length > 1" class="b-state-btn" @click="findOtherEdition">搜索同名书</button>
        <button v-if="curChapter" class="b-state-btn" @click="read(curChapter, true, true)">重试本章</button>
      </div>
    </div>

    <!-- 正文来自源站，已经过白名单过滤。整页底色已跟着 data-bg 走，这里不再套卡片 -->
    <div v-else class="b-content" @click="bookTap"
      @touchstart.passive="beginSwipe" @touchend="finishSwipe" @touchcancel.passive="touch = null">
      <div v-if="isImageReader" ref="pageBox" class="mx-auto w-full" @scroll="queuePosition">
        <ReaderImage v-for="(url,index) in imagePages" :key="index+'-'+url" :src="url" public-only
          :alt="'第 '+(index+1)+' 页'" :max-width="900" />
      </div>
      <div v-else
        ref="pageBox" class="prose" :class="{paged:readerPaged}" @scroll="queuePosition"
        :style="{ '--gap':rprefs.spacing+'em', fontFamily:rprefs.serif?'serif':undefined,fontSize: rprefs.size + 'px', lineHeight: String(rprefs.lh) }"
        v-html="html"
      ></div>
    </div>

    <footer class="rd-bottom b-bottom" :inert="!chromeVisible">
      <div class="rd-progress" aria-hidden="true"><span :style="{ width: progressPct + '%' }"></span></div>
      <div class="rd-actions">
        <button class="rd-action" :disabled="chIndex <= 0" @click="stepChapter(-1)">
          <ChevronsLeft /><span>上一章</span>
        </button>
        <button class="rd-action" :class="{ on: showToc }" :aria-expanded="showToc" @click="openToc">
          <LayoutGrid /><span>目录</span>
        </button>
        <button class="rd-action" :disabled="chIndex < 0 || chIndex >= chapters.length - 1" @click="stepChapter(1)">
          <ChevronsRight /><span>下一章</span>
        </button>
      </div>
    </footer>

    <Transition name="rd-drawer">
      <div v-if="showToc" class="rd-mask" @click.self="showToc = false">
        <aside class="rd-drawer left b-toc-drawer" role="dialog" aria-modal="true" aria-label="章节目录">
          <header class="rd-drawer-head">
            <div class="rd-drawer-title">
              <h3>目录</h3><span>{{ chapters.length }} 章</span>
            </div>
            <button class="rd-drawer-close" aria-label="关闭目录" @click="showToc = false"><X class="size-4" /></button>
          </header>
          <div class="b-toc-tools">
            <div class="b-toc-search">
              <Search />
              <input v-model="tocQuery" type="search" placeholder="搜索章名或章号"
                aria-label="搜索章名或章号" enterkeyhint="search"
                @keydown.enter="($event.target as HTMLInputElement).blur()" />
              <button v-if="tocQuery" class="b-toc-clear" aria-label="清空搜索" @click="tocQuery = ''">
                <X class="size-3.5" />
              </button>
            </div>
            <div class="b-toc-meta">
              <span role="status">{{ tocQuery.trim() ? `找到 ${shownChapters.length} 章` : `共 ${chapters.length} 章` }}</span>
              <button class="b-toc-sort" :aria-pressed="tocDesc" @click="tocDesc = !tocDesc">{{ tocDesc ? '倒序' : '正序' }}</button>
            </div>
          </div>
          <div ref="tocDrawerList" class="b-toc-list">
            <div v-if="err" class="rd-empty">
              <p>{{ err }}</p>
              <button class="b-toc-retry" @click="retryToc">重试目录</button>
            </div>
            <div v-else-if="!chapters.length" class="rd-empty">正在加载目录…</div>
            <div v-else-if="!shownChapters.length" class="rd-empty">没有匹配的章节</div>
            <template v-else>
              <button
                v-for="c in shownChapters"
                :key="c.url"
                class="b-toc-item"
                :class="{ on: curChapter?.url === c.url }"
                :aria-current="curChapter?.url === c.url ? 'true' : undefined"
                :title="c.name"
                @click="pickChapter(c)"
              >
                <span>{{ c.name }}</span>
                <span v-if="curChapter?.url === c.url" class="b-toc-now">当前</span>
              </button>
            </template>
          </div>
        </aside>
      </div>
    </Transition>

    <Transition name="rd-drawer">
      <div v-if="showSet" class="rd-mask" @click.self="showSet = false">
        <aside class="rd-drawer right b-set-drawer" role="dialog" aria-modal="true" aria-label="阅读设置">
          <header class="rd-drawer-head">
            <div class="rd-drawer-title"><h3>阅读设置</h3></div>
            <button class="rd-drawer-close" aria-label="关闭设置" @click="showSet = false"><X class="size-4" /></button>
          </header>
          <div class="rd-drawer-body b-set">
            <div class="b-set-group">
              <button class="b-set-chip" :class="{ on: rprefs.pages }" @click="rprefs.pages = !rprefs.pages; savePrefs()">{{ rprefs.pages ? '切为滚动' : '切为分页' }}</button>
              <button class="b-set-chip" :class="{ on: rprefs.serif }" @click="rprefs.serif = !rprefs.serif; savePrefs()">{{ rprefs.serif ? '默认字体' : '宋体' }}</button>
              <button v-if="!localTxt" class="b-set-chip" @click="texts('save')">保存本章</button>
            </div>
            <p v-if="rprefs.pages" class="b-set-hint">轻点两侧或左右滑动翻页 · 轻点中间显隐工具栏</p>
            <div v-if="rprefs.pages && pageTotal > 1" class="b-set-row">
              <span class="b-set-label">{{ pageNumber }}/{{ pageTotal }} 页</span>
              <input aria-label="跳转到分页" type="range" min="1" :max="pageTotal" :value="pageNumber" @input="jumpPage(($event.target as HTMLInputElement).valueAsNumber)" />
            </div>
            <div class="b-set-row">
              <span class="b-set-label">段间距</span>
              <input aria-label="段间距" type="range" min="0" max="2" step="0.2" v-model.number="rprefs.spacing" @change="savePrefs" />
            </div>
            <div class="b-set-row">
              <span class="b-set-label">字号</span>
              <div class="b-seg">
                <button aria-label="缩小字号" :disabled="sizeIdx <= 0" @click="stepSize(-1)">
                  <Minus class="size-4" />
                </button>
                <span class="b-val">{{ rprefs.size }}</span>
                <button aria-label="增大字号" :disabled="sizeIdx >= R_SIZES.length - 1" @click="stepSize(1)">
                  <Plus class="size-4" />
                </button>
              </div>
            </div>
            <div class="b-set-row">
              <span class="b-set-label">行距</span>
              <div class="b-seg">
                <button
                  v-for="l in R_LHS"
                  :key="l"
                  :class="{ on: rprefs.lh === l }"
                  @click="rprefs.lh = l; savePrefs()"
                >
                  {{ l }}
                </button>
              </div>
            </div>
            <div class="b-set-row">
              <span class="b-set-label">背景</span>
              <div class="b-seg">
                <button
                  v-for="b in R_BGS"
                  :key="b.id"
                  class="b-swatch"
                  :class="{ on: rprefs.bg === b.id }"
                  :style="{ background: b.color }"
                  :title="b.name"
                  :aria-label="b.name"
                  :aria-pressed="rprefs.bg === b.id"
                  @click="setBg(b.id)"
                ></button>
                <span class="b-val">{{ R_BGS.find((b) => b.id === rprefs.bg)?.name }}</span>
              </div>
            </div>
            <div class="b-set-footer">
              <button class="b-reset" @click="resetPrefs">恢复默认</button>
            </div>
          </div>
        </aside>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.b-reader {
  --b-page: #f6f1e4;
  --b-ink: #3a3328;
  --b-muted: #7f7564;
  --b-panel: #fbf8ef;
  --b-line: rgba(58, 51, 40, 0.13);
  --b-accent: #8a6236;
  --b-pad-top: 28px;
  --b-pad-bottom: 32px;
  --b-pad-x: clamp(20px, 5vw, 40px);
  --rd-text: var(--b-ink);
  --rd-muted: var(--b-muted);
  --rd-bar-bg: rgba(246, 241, 228, 0.86);
  --rd-bar-border: var(--b-line);
  --rd-panel: var(--b-panel);
  --rd-line: var(--b-line);
  --rd-btn-bg: rgba(58, 51, 40, 0.04);
  --rd-btn-border: var(--b-line);
  --rd-btn-bg-hover: rgba(58, 51, 40, 0.08);
  --rd-divider: rgba(58, 51, 40, 0.1);
  --rd-active-bg: rgba(138, 98, 54, 0.1);
  --rd-active-text: var(--b-accent);
  --rd-active-border: rgba(138, 98, 54, 0.32);
  --rd-input-bg: rgba(58, 51, 40, 0.055);
  --rd-progress-track: rgba(58, 51, 40, 0.08);
  --rd-progress-bar: linear-gradient(90deg, #c29968, #8a6236);
  --rd-top-shadow: 0 10px 28px rgba(58, 51, 40, 0.08);
  --rd-bottom-shadow: 0 -12px 30px rgba(58, 51, 40, 0.08);
  position: relative;
  min-height: 100dvh;
  background: var(--b-page);
  color: var(--b-ink);
  transition: background-color 0.25s ease, color 0.25s ease;
}
.b-reader[data-bg="green"] {
  --b-page: #dfeadb;
  --b-ink: #2c3a2a;
  --b-muted: #61745e;
  --b-panel: #e9f2e6;
  --b-line: rgba(44, 58, 42, 0.14);
  --b-accent: #4d7148;
  --rd-bar-bg: rgba(223, 234, 219, 0.88);
  --rd-btn-bg: rgba(44, 58, 42, 0.04);
  --rd-btn-bg-hover: rgba(44, 58, 42, 0.09);
  --rd-divider: rgba(44, 58, 42, 0.11);
  --rd-active-bg: rgba(77, 113, 72, 0.12);
  --rd-active-border: rgba(77, 113, 72, 0.32);
  --rd-input-bg: rgba(44, 58, 42, 0.055);
  --rd-progress-track: rgba(44, 58, 42, 0.08);
  --rd-progress-bar: linear-gradient(90deg, #95b78f, #4d7148);
  --rd-top-shadow: 0 10px 28px rgba(44, 58, 42, 0.09);
  --rd-bottom-shadow: 0 -12px 30px rgba(44, 58, 42, 0.09);
}
.b-reader[data-bg="gray"] {
  --b-page: #d9dde2;
  --b-ink: #2b3038;
  --b-muted: #68707d;
  --b-panel: #e7eaee;
  --b-line: rgba(43, 48, 56, 0.14);
  --b-accent: #4f627a;
  --rd-bar-bg: rgba(217, 221, 226, 0.88);
  --rd-btn-bg: rgba(43, 48, 56, 0.04);
  --rd-btn-bg-hover: rgba(43, 48, 56, 0.09);
  --rd-divider: rgba(43, 48, 56, 0.11);
  --rd-active-bg: rgba(79, 98, 122, 0.12);
  --rd-active-border: rgba(79, 98, 122, 0.32);
  --rd-input-bg: rgba(43, 48, 56, 0.055);
  --rd-progress-track: rgba(43, 48, 56, 0.08);
  --rd-progress-bar: linear-gradient(90deg, #8497ad, #4f627a);
  --rd-top-shadow: 0 10px 28px rgba(43, 48, 56, 0.09);
  --rd-bottom-shadow: 0 -12px 30px rgba(43, 48, 56, 0.09);
}
.b-reader[data-bg="night"] {
  --b-page: #1a1c20;
  --b-ink: #b9bec7;
  --b-muted: #8b92a0;
  --b-panel: #21242a;
  --b-line: rgba(255, 255, 255, 0.1);
  --b-accent: #d0a66d;
  --rd-text: #e7eaf0;
  --rd-muted: #98a1b0;
  --rd-bar-bg: rgba(20, 22, 26, 0.76);
  --rd-panel: #202329;
  --rd-line: rgba(255, 255, 255, 0.1);
  --rd-btn-bg: rgba(255, 255, 255, 0.05);
  --rd-btn-border: rgba(255, 255, 255, 0.11);
  --rd-btn-bg-hover: rgba(255, 255, 255, 0.1);
  --rd-divider: rgba(255, 255, 255, 0.09);
  --rd-active-bg: rgba(208, 166, 109, 0.14);
  --rd-active-text: #f0cf9f;
  --rd-active-border: rgba(208, 166, 109, 0.35);
  --rd-input-bg: rgba(255, 255, 255, 0.06);
  --rd-progress-track: rgba(255, 255, 255, 0.07);
  --rd-progress-bar: linear-gradient(90deg, #c29968, #e0bd86);
  --rd-top-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
  --rd-bottom-shadow: 0 -12px 30px rgba(0, 0, 0, 0.3);
}
.b-reader[data-bg="night"] :deep(.prose a) {
  color: #8ea2ff;
}
.b-reader .rd-back {
  background: none;
  border: 0;
}
.b-content {
  padding: calc(var(--rd-top-h) + var(--b-pad-top)) max(var(--b-pad-x), var(--rd-safe-right)) calc(var(--rd-bottom-h) + var(--b-pad-bottom)) max(var(--b-pad-x), var(--rd-safe-left));
  transition: background-color 0.25s ease, color 0.25s ease;
}
.b-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  min-height: 100dvh;
  text-align: center;
  color: var(--b-muted);
  font-size: 13.5px;
}
.b-state-text {
  max-width: 480px;
  line-height: 1.65;
  color: var(--b-ink);
}
.b-state-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}
.b-state-btn {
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
.b-state-btn:hover {
  background: var(--rd-btn-bg-hover);
}
.b-reader :deep(.prose) {
  max-width: 720px;
  margin-top: 0;
  margin-inline: auto;
  color: var(--b-ink);
  /* 长链接、长串不加约束会撑破 720px，整页多出一条横向滚动条 */
  overflow-wrap: anywhere;
}
.b-reader :deep(.prose blockquote) {
  color: var(--b-muted);
}
.b-reader :deep(.prose p) {
  margin-block: var(--gap, 1.2em);
  text-indent: 2em;
}
.b-reader :deep(.prose img) {
  max-width: 100%;
  height: auto;
  margin-inline: auto;
}
.b-reader .paged :deep(img) {
  max-height: calc(100dvh - var(--rd-top-h) - var(--rd-bottom-h) - var(--b-pad-top) - var(--b-pad-bottom));
  object-fit: contain;
}
.b-reader .paged {
  height: calc(100dvh - var(--rd-top-h) - var(--rd-bottom-h) - var(--b-pad-top) - var(--b-pad-bottom));
  column-width: 100vw;
  column-count: 1;
  column-gap: 0;
  overflow: hidden;
  touch-action: pan-y pinch-zoom;
}

.b-toc-tools {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 16px 10px;
}
.b-toc-search {
  position: relative;
  display: flex;
  align-items: center;
}
.b-toc-search > svg {
  position: absolute;
  left: 12px;
  width: 16px;
  height: 16px;
  color: var(--rd-muted);
  pointer-events: none;
}
.b-toc-search input {
  width: 100%;
  height: 40px;
  padding: 0 38px 0 36px;
  border: 1px solid var(--rd-line);
  border-radius: 10px;
  background: var(--rd-input-bg);
  color: var(--rd-text);
  font-size: 14px;
  outline: none;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.b-toc-search input:focus {
  border-color: var(--rd-active-border);
}
.b-toc-search input::placeholder {
  color: var(--rd-muted);
  opacity: 0.8;
}
.b-toc-search input::-webkit-search-cancel-button {
  display: none;
}
.b-toc-clear {
  position: absolute;
  right: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 999px;
  color: var(--rd-muted);
}
.b-toc-clear:hover {
  background: var(--rd-btn-bg-hover);
  color: var(--rd-text);
}
.b-toc-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  color: var(--rd-muted);
}
.b-toc-sort {
  min-height: 30px;
  padding: 0 10px;
  border: 1px solid var(--rd-line);
  border-radius: 8px;
  background: var(--rd-btn-bg);
  color: var(--rd-text);
  font-size: 12px;
  font-weight: 600;
}
.b-toc-sort:hover {
  background: var(--rd-btn-bg-hover);
}
.b-toc-list {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 2px 10px 10px;
}
.b-toc-item {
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
.b-toc-item > span:first-child {
  min-width: 0;
  overflow-wrap: anywhere;
}
.b-toc-item:hover {
  background: var(--rd-btn-bg-hover);
}
.b-toc-item.on {
  background: var(--rd-active-bg);
  color: var(--rd-active-text);
  font-weight: 600;
}
.b-toc-now {
  flex: none;
  padding: 2px 6px;
  border: 1px solid var(--rd-active-border);
  border-radius: 999px;
  color: var(--rd-active-text);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
}
.b-toc-retry {
  min-height: 34px;
  margin-top: 10px;
  padding: 0 14px;
  border: 1px solid var(--rd-btn-border);
  border-radius: 8px;
  background: var(--rd-btn-bg);
  color: var(--rd-text);
  font-size: 12.5px;
  font-weight: 600;
}

.b-set {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-top: 16px;
  padding-bottom: 20px;
}
.b-set-group {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.b-set-chip {
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid var(--rd-btn-border);
  border-radius: 9px;
  background: var(--rd-btn-bg);
  color: var(--rd-text);
  font-size: 13px;
  font-weight: 500;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.b-set-chip:hover {
  background: var(--rd-btn-bg-hover);
}
.b-set-chip.on {
  border-color: var(--rd-active-border);
  background: var(--rd-active-bg);
  color: var(--rd-active-text);
}
.b-set-hint {
  text-align: center;
  font-size: 12px;
  line-height: 1.5;
  color: var(--rd-muted);
}
.b-set-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 40px;
}
.b-set-label {
  flex: none;
  font-size: 13px;
  color: var(--rd-muted);
}
.b-set-row input[type="range"] {
  flex: 1;
  min-width: 0;
  height: 32px;
  accent-color: var(--b-accent);
}
.b-seg {
  display: flex;
  align-items: center;
  gap: 6px;
}
.b-seg button {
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
.b-seg button:hover:not(:disabled) {
  background: var(--rd-btn-bg-hover);
}
.b-seg button.on {
  border-color: var(--rd-active-border);
  background: var(--rd-active-bg);
  color: var(--rd-active-text);
}
.b-seg button:disabled {
  opacity: 0.35;
}
.b-val {
  min-width: 36px;
  text-align: center;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--rd-text);
}
.b-seg .b-swatch {
  width: 32px;
  min-width: 32px;
  height: 32px;
  padding: 0;
  border: 2px solid var(--rd-btn-border);
  border-radius: 999px;
  box-shadow: inset 0 0 0 1px rgba(127, 127, 127, 0.16);
}
.b-seg .b-swatch.on {
  border-color: var(--b-accent);
  box-shadow: 0 0 0 2px var(--rd-active-bg);
}
.b-set-footer {
  display: flex;
  padding-top: 2px;
}
.b-reset {
  height: 34px;
  padding: 0 14px;
  border: 1px solid var(--rd-btn-border);
  border-radius: 8px;
  background: var(--rd-btn-bg);
  color: var(--rd-muted);
  font-size: 12.5px;
  font-weight: 600;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.b-reset:hover {
  background: var(--rd-btn-bg-hover);
  color: var(--rd-text);
}

@media (max-width: 640px), (max-height: 500px) and (max-width: 960px) {
  .b-reader {
    --b-pad-top: 16px;
    --b-pad-bottom: 22px;
    --b-pad-x: 20px;
  }
  .b-toc-search input {
    height: 42px;
    font-size: 16px;
  }
  .b-toc-item {
    min-height: 46px;
    font-size: 14px;
  }
  .b-toc-sort {
    min-height: 34px;
  }
  .b-reader .rd-top-inner {
    grid-template-columns: auto minmax(0, 1fr) auto;
  }
  .b-set-chip {
    min-height: 40px;
  }
  .b-seg button {
    min-width: 40px;
    height: 38px;
  }
  .b-seg .b-swatch {
    width: 36px;
    min-width: 36px;
    height: 36px;
  }
  .b-set-row input[type="range"] {
    height: 38px;
  }
  .b-reset {
    height: 38px;
  }
}

.result-search, .intro-toggle { display: none; }
.toc-tools, .toc-range, .toc-heading { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.toc-tools { margin-bottom: 14px; }
.toc-search { min-width: 0; flex: 1 1 220px; }
.toc-search input { width: 100%; height: 44px; font-size: 16px; }
.toc-range > button, .toc-heading button { min-height: 44px; }
@media (max-width: 639px) {
  .book-detail > section { padding: 16px; margin-block: 12px 0; }
  .book-detail > :deep(.detail-actions) { margin-bottom: 0; }
  .book-overview { gap: 12px; overflow-wrap: anywhere; }
  .book-overview > div:first-child:not(:only-child) { width: 26%; height: auto; aspect-ratio: 3 / 4; align-self: flex-start; }
  .book-overview h1 { font-size: 18px; line-height: 1.4; }
  .book-actions .btn { flex: 1; min-height: 46px; justify-content: center; }
  .intro-preview { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
  .intro-toggle { display: block; font-weight: 600; color: var(--primary-deep); min-height: 40px; }
  .toc-tools { display: grid; grid-template-columns: minmax(0,1fr); margin-bottom: 6px; }
  .toc-heading { gap: 6px; flex-wrap: nowrap; }
  .toc-heading h2 { flex-shrink: 0; margin-right: auto; }
  .toc-heading > :deep(.inline-block) { min-width: 0; }
  .toc-heading > button { flex-shrink: 0; padding-inline: 9px; }
  .toc-heading :deep(.sel-btn) { min-height: 44px; padding-inline: 9px; font-size: 13px; gap: 3px; }
  .toc-range { justify-content: space-between; gap: 6px; }
  .toc-list { gap: 0; }
  .toc-list button {
    min-height: 48px; padding-inline: 4px; white-space: normal; overflow-wrap: anywhere;
    border: 0; border-bottom: 1px solid var(--line); border-radius: 0; font-size: 14px;
  }
  .toc-list button[aria-current] { padding-inline: 10px; border-radius: 10px; }
  .book-results { gap: 12px; }
  .book-results .result-search { display: grid; }
  .book-results :deep(.browse-bar > button), .book-results :deep(.browse-pills button) { min-height: 42px; }
  .book-results :deep(.browse-pills) { flex-wrap: nowrap; overflow-x: auto; }
  .book-results :deep(.browse-pills button) { flex: none; }
}
</style>
