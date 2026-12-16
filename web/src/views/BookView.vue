<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch, watchEffect } from 'vue'
import { ArrowLeft, ArrowUp, ArrowUpDown, ChevronDown, ChevronLeft, ChevronRight, Compass, Loader2, Minus, Plus, Search, Settings2, Trash2, X } from 'lucide-vue-next'
import { api } from '@/lib/api'
import { toast } from '@/lib/toast'
import { immersive } from '@/lib/immersive'
import {
  bookInfo as loadBookInfo,
  content,
  explore as exploreCategory,
  parseExploreUrl,
  search as searchBooks,
  toc as loadToc,
  type BookInfo,
  type BookItem,
  type BookSource,
  type Chapter,
  type ExploreCategory,
} from '@/lib/bookSource'
import MediaCard from '@/components/MediaCard.vue'
import MediaRow from '@/components/MediaRow.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import PageNav from '@/components/PageNav.vue'
import BrowsePanel from '@/components/BrowsePanel.vue'
import BrowseHero from '@/components/BrowseHero.vue'
import BrowseBar from '@/components/BrowseBar.vue'
import SearchBar from '@/components/SearchBar.vue'
import MediaGrid from '@/components/MediaGrid.vue'
import RecentList from '@/components/RecentList.vue'

interface SourceRow {
  id: number
  name: string
  source_url?: string
  rule_json: string
}
interface ProgressItem {
  srcIndex: number
  bookUrl: string
  title: string
  chapter: string
  at: number
}

const PROG_KEY = 'moehub_book_progress'
const RSET_KEY = 'moehub_read_prefs'

type Stage = 'home' | 'browse' | 'section' | 'detail' | 'reader' | 'results'
const stage = ref<Stage>('home')

// 正文页收起站点导航和头图，换全屏阅读；退出阅读态就恢复
watch(stage, (s) => (immersive.value = s === 'reader'))

onBeforeUnmount(() => {
  immersive.value = false
  document.body.style.removeProperty('--reader-bg')
  document.body.style.removeProperty('--reader-scheme')
  document.documentElement.style.overflow = ''
  removeEventListener('scroll', onScroll)
})

const sources = ref<BookSource[]>([])
/** -1 表示不限定书源，全部一起搜 */
const srcIndex = ref(-1)
const q = ref('')

const booting = ref(true)
const searching = ref(false)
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

const book = ref<{ url: string; name: string } | null>(null)
const info = ref<BookInfo | null>(null)
const infoLoading = ref(false)
const coverBroken = ref(false)
const chapters = ref<Chapter[]>([])
const curChapter = ref<Chapter | null>(null)
const html = ref('')
const loadingChapter = ref(false)
const showSet = ref(false)

/** 书源列表默认折叠：源多的时候铺满 chips 会把搜索区挤没 */
const showSources = ref(false)

const tocQuery = ref('')
const tocDesc = ref(false)

/**
 * 目录只改显示，不动 chapters 本身：上下章是按书的先后走的，
 * 不该跟着排序或过滤后的视图变（chIndex 认的是原数组里的位置）。
 */
const shownChapters = computed(() => {
  const kw = tocQuery.value.trim().toLowerCase()
  const list = kw ? chapters.value.filter((c) => (c.name || '').toLowerCase().includes(kw)) : chapters.value
  return tocDesc.value ? [...list].reverse() : list
})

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
  if (r) openBook(r.srcIndex, r.bookUrl, r.title)
}

const R_SIZES = [14, 16, 17, 19, 22]
const R_LHS = [1.6, 1.8, 1.9, 2.1, 2.4]
const R_BGS: { id: string; color: string; name: string }[] = [
  { id: 'paper', color: '#f6f1e4', name: '纸色' },
  { id: 'green', color: '#dfeadb', name: '护眼' },
  { id: 'gray', color: '#d9dde2', name: '灰调' },
  { id: 'night', color: '#1a1c20', name: '夜间' },
]

const DEFAULT_PREFS = { size: 17, lh: 1.9, bg: 'paper' }
const rprefs = reactive({ ...DEFAULT_PREFS })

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
  const lock = stage.value === 'reader' && showSet.value
  document.documentElement.style.overflow = lock ? 'hidden' : ''
})

function loadPrefs() {
  try {
    Object.assign(rprefs, JSON.parse(localStorage.getItem(RSET_KEY) || '{}'))
  } catch {
    /* 用默认值 */
  }
}
function savePrefs() {
  localStorage.setItem(RSET_KEY, JSON.stringify(rprefs))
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

function readProgress(): Record<string, ProgressItem> {
  try {
    return JSON.parse(localStorage.getItem(PROG_KEY) || '{}')
  } catch {
    return {}
  }
}
function saveProgress(bookUrl: string, data: Partial<ProgressItem>) {
  const all = readProgress()
  all[bookUrl] = { ...(all[bookUrl] || {}), ...data, at: Date.now() } as ProgressItem
  localStorage.setItem(PROG_KEY, JSON.stringify(all))
  loadRecent()
}
function loadRecent() {
  const all = readProgress()
  progressAll.value = all
  recent.value = Object.values(all)
    .sort((a, b) => b.at - a.at)
    .slice(0, 8)
}

async function clearRecent() {
  if (!(await confirmDialog({ title: '清除阅读记录', text: '清除全部阅读记录？', okText: '清除', danger: true }))) return
  localStorage.removeItem(PROG_KEY)
  recent.value = []
  toast('已清除', 'ok')
}

const curSource = computed(() => sources.value[srcIndex.value])

const sourceOptions = computed(() => [
  { value: -1, label: '全部书源' },
  ...sources.value.map((s, i) => ({
    value: i,
    label: s.bookSourceName || s.name || `书源 ${i + 1}`,
  })),
])

/** 分类跟着下拉框选的源走；选「全部书源」时用第一个配了分类的 */
let pickSeq = 0

async function pickCatSource() {
  const seq = ++pickSeq
  const list = srcIndex.value === -1 ? sources.value : [sources.value[srcIndex.value]].filter(Boolean)
  catSources.value = []
  catItems.value = []
  curCat.value = ''
  catPage.value = 1
  catHasNext.value = false

  const parsed = await Promise.all(
    list
      // 没配列表规则的书源，分类页拉回来也解析不出东西，直接跳过
      .filter((s) => !!s.ruleExplore?.bookList)
      .map(async (s) => {
        // 解析不出分类也先留着：整站首页还能当「最近更新」用
        let cats: ExploreCategory[] = []
        try {
          cats = await parseExploreUrl(s)
        } catch {
          cats = []
        }
        return { src: s, cats }
      }),
  )

  // 期间切换了书源/重新进入，丢弃旧结果
  if (seq !== pickSeq) return
  catSources.value = parsed
  catSource.value = catSources.value[0]?.src ?? null
  categories.value = catSources.value[0]?.cats ?? []
  loadSections()
}

/* ---------- 分区行：热门榜单、最近更新，点「查看全部」进网格页 ---------- */

interface BookSection {
  key: string
  srcIndex: number
  sourceName: string
  title: string
  cat: ExploreCategory
  items: (BookItem & { srcIndex: number })[]
}

const sections = ref<BookSection[]>([])
const loadingSections = ref(false)
/** 两行标题固定，内容按分类名的语义挑，见 loadSections */
const ROW_TITLES = ['热门榜单', '最近更新']
/** 每行卡片数：一屏六七张，给够横向滑一会的量 */
const ROW_SIZE = 18
/** 哪些分类算「更新」、哪些算「热门」，只能按名字认 */
const UPDATE_RE = /更新|最新|近期|连载|上架|完本/
const HOT_RE = /热门|人气|排行|榜|必看|最热|点击|推荐/

let sectionsSeq = 0

async function loadSections() {
  const src = catSource.value
  const seq = ++sectionsSeq
  sections.value = []
  if (!src) {
    loadingSections.value = false
    return
  }
  loadingSections.value = true
  try {
    const idx = sources.value.indexOf(src)
    const name = src.bookSourceName || src.name || `书源 ${idx + 1}`
    const cats = categories.value
    const wrap = (list: BookItem[]) => list.filter((b) => b.name).map((b) => ({ ...b, srcIndex: idx }))

    /** 按分类名的语义挑：人气类进第一行，更新类进第二行，认不出就顺位取下一个 */
    const h = cats.find((c) => HOT_RE.test(c.name)) ?? cats.find((c) => !UPDATE_RE.test(c.name)) ?? cats[0]
    const u =
      cats.find((c) => c !== h && UPDATE_RE.test(c.name)) ?? cats.find((c) => c !== h)
    /** 完全没配分类的源，用源站首页当「最近更新」，不然整页一行都没有 */
    const homeCat: ExploreCategory = u ?? h ?? { name: '首页', url: '' }

    const one = async (cat: ExploreCategory | null, size: number) => {
      if (!cat) return []
      try {
        return (await exploreCategory(src, cat.url, 1)).slice(0, size)
      } catch {
        return []
      }
    }

    const [hRaw, uRaw] = await Promise.all([one(h ?? null, ROW_SIZE), one(homeCat, ROW_SIZE)])
    if (seq !== sectionsSeq) return
    const out: BookSection[] = []
    if (h && hRaw.length) {
      out.push({ key: `${idx}-hot`, srcIndex: idx, sourceName: name, title: ROW_TITLES[0], cat: h, items: wrap(hRaw) })
    }
    if (homeCat !== h && uRaw.length) {
      out.push({ key: `${idx}-upd`, srcIndex: idx, sourceName: name, title: ROW_TITLES[1], cat: homeCat, items: wrap(uRaw) })
    }

    sections.value = out
  } finally {
    if (seq === sectionsSeq) loadingSections.value = false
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
  const rest = categories.value.filter((c) => c !== cur).slice(0, 23)
  return cur ? [cur, ...rest] : rest
})
const sectionShown = computed(() =>
  sectionSort.value === 'name'
    ? [...sectionItems.value].sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    : sectionItems.value,
)
/** 详情是从分区页/结果页进来的，返回时回原列表 */
const fromStage = ref<Stage>('home')

async function openSection(sec: BookSection, page = 1) {
  const src = sources.value[sec.srcIndex]
  if (!src || loadingSection.value) return
  if (page === 1) {
    stage.value = 'section'
    sectionView.value = { srcIndex: sec.srcIndex, sourceName: sec.sourceName, title: sec.title, cat: sec.cat }
    sectionItems.value = []
  }
  loadingSection.value = true
  try {
    const list = (await exploreCategory(src, sec.cat.url, page)).filter((b) => b.name)
    // 「阅读」书源不告诉我们总页数，翻页只能靠探：翻到空页就是到底了
    if (page > 1 && !list.length) {
      sectionHasNext.value = false
      return
    }
    sectionItems.value = list.map((b) => ({ ...b, srcIndex: sec.srcIndex }))
    sectionPage.value = page
    sectionHasNext.value = list.length > 0
  } catch (e) {
    toast(e instanceof Error ? e.message : '这个分类加载失败', 'err')
  } finally {
    loadingSection.value = false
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
  try {
    const d = await api<{ sources: SourceRow[] }>('/api/read/sources')
    sources.value = (d.sources || []).map((s) => {
      let rule: Record<string, unknown> = {}
      try {
        rule = JSON.parse(s.rule_json) as Record<string, unknown>
      } catch {
        /* 规则损坏就当空规则 */
      }
      return {
        ...rule,
        bookSourceName: (rule.bookSourceName as string) || s.name,
        bookSourceUrl: String(rule.bookSourceUrl || s.source_url || ''),
        sourceId: s.id,
      } as BookSource
    })

    await pickCatSource()
  } catch (e) {
    err.value = e instanceof Error ? e.message : '书源加载失败'
  } finally {
    booting.value = false
  }
}

/**
 * 搜索。默认所有书源一起搜——不少书源压根没实现 search，或者搜索规则是 JS，
 * 只试一个源的话经常什么都搜不到。分批并发，失败或没结果的源直接跳过。
 */
async function search(page = 1) {
  const kw = q.value.trim()
  if (!kw || searching.value || !sources.value.length) return
  searching.value = true
  if (page === 1) {
    resultSrcFilter.value = -1
    stage.value = 'results'
    err.value = ''
    results.value = []
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const targets =
    srcIndex.value === -1 ? sources.value : [sources.value[srcIndex.value]].filter(Boolean)

  const settled: PromiseSettledResult<BookItem[]>[] = []
  for (let i = 0; i < targets.length; i += 6) {
    const batch = targets.slice(i, i + 6)
    settled.push(...(await Promise.allSettled(batch.map((s) => searchBooks(s, kw, page)))))
  }

  const list: (BookItem & { srcIndex: number })[] = []
  settled.forEach((r, i) => {
    if (r.status !== 'fulfilled') return
    const idx = sources.value.indexOf(targets[i])
    for (const b of r.value) if (b.name) list.push({ ...b, srcIndex: idx })
  })

  // 翻过头了：结果留着，只是不再给下一页
  if (!list.length && page > 1) {
    searchHasNext.value = false
    searching.value = false
    return
  }

  results.value = list
  searchPage.value = page
  searchHasNext.value = list.length > 0
  err.value = list.length ? '' : '这些书源都没搜到相关内容'
  searching.value = false
}

function gotoSearchPage(page: number) {
  search(page)
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

/**
 * 分类浏览：地址用分类里给的，解析规则走那个书源的 ruleExplore。
 * 当前源被源站拦了、或者规则解析不出东西时，顺着备选源往下试——
 * 不少书站对服务器 IP 有挑战页，只试一个源的话整块分类就永远是空的。
 * 翻页时认准当前这个源，不再换。
 */
async function loadCategory(cat: ExploreCategory, page = 1) {
  if (loadingCat.value || !catSources.value.length) return
  curCat.value = cat.name
  if (page === 1) {
    stage.value = 'browse'
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  loadingCat.value = true
  if (page === 1) catItems.value = []

  const primary = catSource.value
  const order =
    page === 1
      ? [
          ...catSources.value.filter((c) => c.src === primary),
          ...catSources.value.filter((c) => c.src !== primary),
        ]
      : catSources.value.filter((c) => c.src === primary)

  try {
    for (const { src, cats } of order) {
      const target = src === primary ? cat : cats[0]
      try {
        const list = await exploreCategory(src, target.url, page)
        const items = list.filter((b) => b.name)
        if (!items.length) continue

        catSource.value = src
        categories.value = cats
        curCat.value = target.name
        catItems.value = items.map((b) => ({ ...b, srcIndex: sources.value.indexOf(src) }))
        catPage.value = page
        catHasNext.value = true
        return
      } catch {
        /* 这个源不行，换下一个 */
      }
    }

    // 翻过头了：内容留着，只是不再给下一页
    if (page > 1) {
      catHasNext.value = false
      return
    }
    toast('这些书源的分类都没内容，可能被源站拦了', 'err')
  } finally {
    loadingCat.value = false
  }
}

/** 翻页后把这一块滚回视野顶部，不然人还停在上一页的位置 */
function gotoCatPage(page: number) {
  if (!curCat.value) return
  const cat = categories.value.find((c) => c.name === curCat.value)
  if (cat) loadCategory(cat, page)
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

const resultItems = computed(() => {
  let list: (BookItem & { srcIndex: number })[] = results.value
  if (resultSrcFilter.value !== -1) {
    list = list.filter((b) => b.srcIndex === resultSrcFilter.value)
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

async function openBook(idx: number, bookUrl: string, title: string) {
  const seq = ++detailSeq
  fromStage.value =
    stage.value === 'section' || stage.value === 'results' || stage.value === 'browse' ? stage.value : 'home'
  stage.value = 'detail'
  book.value = { url: bookUrl, name: title }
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
  const infoTask = hasInfo ? loadBookInfo(src, bookUrl).catch(() => null) : Promise.resolve(null)
  // 详情规则里带 tocUrl 时目录地址依赖详情结果；否则目录与详情并行拉，同 URL 请求会复用
  const tocTask = hasInfo && src.ruleBookInfo?.tocUrl
    ? infoTask.then((bi) => loadToc(src, bookUrl, bi?.tocUrl || undefined))
    : loadToc(src, bookUrl)

  try {
    const [bi, list] = await Promise.all([infoTask, tocTask])
    if (seq !== detailSeq) return
    if (bi) {
      info.value = bi
      if (bi.name && book.value) book.value = { ...book.value, name: bi.name }
    }
    chapters.value = list
  } catch (e) {
    if (seq !== detailSeq) return
    err.value = e instanceof Error ? e.message : '目录加载失败'
  } finally {
    if (seq === detailSeq) infoLoading.value = false
  }
}

async function read(chapter: Chapter) {
  const src = curSource.value
  const b = book.value
  if (!src || !b || loadingChapter.value) return
  loadingChapter.value = true
  stage.value = 'reader'
  html.value = ''
  curChapter.value = chapter
  try {
    html.value = await content(src, chapter.url)
    saveProgress(b.url, { srcIndex: srcIndex.value, bookUrl: b.url, title: b.name, chapter: chapter.name })
    prefetchNext(chapter)
  } catch (e) {
    err.value = e instanceof Error ? e.message : '正文加载失败'
  } finally {
    loadingChapter.value = false
  }
}

/**
 * 读完这章就悄悄把下一章取回来。正文走 /api/proxy/fetch，HTML 响应带
 * max-age=600，预取一次之后点「下一章」直接命中本地缓存，不用再等
 * 浏览器→Worker→书站 这两跳。只往前预取一章，不去刷人家的站。
 */
function prefetchNext(chapter: Chapter) {
  const src = curSource.value
  if (!src) return
  const next = chapters.value[chapters.value.indexOf(chapter) + 1]
  if (!next || next.url === chapter.url) return
  content(src, next.url).catch(() => {
    /* 预取失败不算事，真点的时候再走正常报错 */
  })
}

/** 目录页的「继续阅读」：按阅读记录里的章节名找回那一章 */
const recentChapter = computed(() => {
  const b = book.value
  if (!b) return null
  const rec = progressAll.value[b.url]
  if (!rec) return null
  return chapters.value.find((c) => c.name === rec.chapter) || null
})

function readFirst() {
  if (chapters.value.length) read(chapters.value[0])
}

function resumeBook() {
  if (recentChapter.value) read(recentChapter.value)
  else readFirst()
}

/** 按目录里的位置走上下章；curChapter 就是 chapters 里的那个对象，indexOf 够用 */
const chIndex = computed(() => (curChapter.value ? chapters.value.indexOf(curChapter.value) : -1))

function stepChapter(delta: number) {
  const i = chIndex.value + delta
  if (i < 0 || i >= chapters.value.length) return
  window.scrollTo({ top: 0, behavior: 'smooth' })
  read(chapters.value[i])
}

function backHome() {
  detailSeq += 1
  infoLoading.value = false
  stage.value = 'home'
  book.value = null
  info.value = null
  chapters.value = []
  html.value = ''
  err.value = ''
}

/** 详情页返回：回搜索/分类结果或分区页，保留原来的列表状态 */
function backFromBook() {
  detailSeq += 1
  infoLoading.value = false
  stage.value = fromStage.value
  fromStage.value = 'home'
  book.value = null
  info.value = null
  chapters.value = []
  html.value = ''
  err.value = ''
}

watch(srcIndex, () => {
  if (skipPick) {
    skipPick = false
    return
  }
  void pickCatSource()
})

const barDim = ref(false)
const showTop = ref(false)
let lastY = 0

/** 向下滚时把悬浮工具栏弱化，入口还在，不至于彻底找不到 */
function onScroll() {
  if (stage.value !== 'reader') return
  const y = scrollY
  showTop.value = y > 600
  barDim.value = y > 120 && y > lastY
  lastY = y
}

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
  <div v-if="stage === 'home'" class="flex flex-col gap-7">
    <BrowseHero
      title="小说"
      description="书源规则在浏览器里解析，服务器只做网络转发。正文提取后只保留白名单标签。"
    >
      <template #form>
        <div v-if="booting" class="flex items-center gap-2 text-[14px] text-faint">
          <Loader2 class="size-4 animate-spin" />加载书源…
        </div>
        <div v-else-if="!sources.length" class="empty !py-6">
          {{ err || '还没有添加书源。在后台「书源」里导入「阅读」App 格式的书源 JSON。' }}
        </div>
        <SearchBar
          v-else
          v-model="q"
          placeholder="搜索小说…"
          :busy="searching"
          @submit="search(1)"
        >
          <SelectMenu v-model="srcIndex" :options="sourceOptions" />
        </SearchBar>
      </template>

      <template #meta>
        <div v-if="sources.length" class="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button v-if="categories.length" class="btn btn-soft btn-sm" type="button" @click="openBrowseCat(0)">
            <Compass class="size-4" />浏览全部小说
          </button>
          <div>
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
              <span v-for="(s, i) in sources" :key="i" class="chip">{{ s.bookSourceName || s.name || `书源 ${i + 1}` }}</span>
            </div>
          </div>
        </div>
      </template>
    </BrowseHero>

    <RecentList v-if="recent.length" title="继续阅读" :items="recentEntries" @select="openRecent">
      <template #action>
        <button class="btn btn-ghost btn-sm text-err" @click="clearRecent">
          <Trash2 class="size-3.5" />清除
        </button>
      </template>
    </RecentList>

    <!-- 分区行：热门榜单、最近更新，点「查看全部」进网格页 -->
    <div v-if="loadingSections" class="flex flex-col gap-7">
      <div v-for="r in 2" :key="r" class="flex flex-col gap-4">
        <div class="skel h-8 w-40"></div>
        <MediaGrid loading :skeleton="6" />
      </div>
    </div>
    <div v-else-if="sections.length" class="flex flex-col gap-7">
      <MediaRow v-for="s in sections" :key="s.key" :title="s.title" more @more="onMore(s)">
        <MediaCard
          v-for="(b, i) in s.items"
          :key="i"
          :title="b.name"
          :cover="b.cover"
          :sub="b.author"
          @click="openBook(b.srcIndex, b.url, b.name)"
        />
      </MediaRow>
    </div>
  </div>

  <!-- ===== 搜索结果：直接替换主内容区 ===== -->
  <div v-else-if="stage === 'results'" class="flex flex-col gap-7">
    <BrowseBar back-label="返回首页" @back="clearResults">
      <span class="text-[12.5px] text-faint">共 {{ resultItems.length }} 本</span>
      <span v-if="q.trim()" class="chip on">{{ q.trim() }}</span>
      <span class="text-[12.5px] text-faint">
        已选 {{ srcIndex === -1 ? '全部书源' : sourceName(srcIndex) }}
      </span>
    </BrowseBar>

    <BrowsePanel title="搜索结果">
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
        <SelectMenu v-model="resultSort" :options="SORT_OPTIONS" />
        <button class="btn btn-ghost btn-sm" @click="clearResults">清除筛选</button>
      </template>

      <MediaGrid
        :loading="searching"
        :empty="!resultItems.length ? err || '这些书源都没搜到相关内容' : ''"
      >
        <MediaCard
          v-for="(b, i) in resultItems"
          :key="i"
          :title="b.name"
          :cover="b.cover"
          :sub="b.author"
          :tag="sourceName(b.srcIndex)"
          @click="openBook(b.srcIndex, b.url, b.name)"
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
      <span class="text-[12.5px] text-faint">共 {{ browseShown.length }} 本</span>
      <span v-if="curCat" class="chip on">{{ curCat }}</span>
    </BrowseBar>

    <BrowsePanel title="浏览全部小说">
      <template #pills>
        <button
          v-for="(c, i) in categories"
          :key="i"
          class="chip"
          :class="{ on: curCat === c.name }"
          @click="loadCategory(c)"
        >
          {{ c.name }}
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
          @click="openBook(b.srcIndex, b.url, b.name)"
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
          @click="openBook(b.srcIndex, b.url, b.name)"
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
  <div v-else-if="stage === 'detail'" class="space-y-5">
    <button class="btn btn-ghost btn-sm" @click="backFromBook"><ArrowLeft class="size-4" />返回</button>

    <section class="card p-6">
      <div class="flex gap-5">
        <div
          v-if="info?.cover && !coverBroken"
          class="h-[136px] w-[96px] shrink-0 overflow-hidden rounded-[var(--r-s)] border border-line bg-surface-2"
        >
          <img
            :src="info.cover"
            alt=""
            loading="lazy"
            decoding="async"
            referrerpolicy="no-referrer"
            class="h-full w-full object-cover"
            @error="coverBroken = true"
          />
        </div>
        <div class="min-w-0 flex-1">
          <h1 class="text-[20px] font-extrabold">{{ info?.name || book?.name }}</h1>
          <p class="mt-1 text-[13px] text-faint">
            {{ curSource?.bookSourceName || curSource?.name }} · 共 {{ chapters.length }} 章
            <template v-if="info?.author"> · {{ info.author }}</template>
          </p>
          <div v-if="kindTags.length" class="mt-2 flex flex-wrap gap-1.5">
            <span v-for="t in kindTags" :key="t" class="chip">{{ t }}</span>
          </div>
          <p v-if="info?.lastChapter || info?.updateTime || info?.wordCount" class="mt-2 text-[12.5px] text-faint">
            <template v-if="info?.lastChapter">最新：{{ info.lastChapter }}</template>
            <template v-if="info?.updateTime"> · {{ info.updateTime }}</template>
            <template v-if="info?.wordCount"> · {{ info.wordCount }}</template>
          </p>
          <div v-if="chapters.length" class="mt-4 flex flex-wrap gap-2">
            <button v-if="recentChapter" class="btn" @click="resumeBook">继续阅读</button>
            <button class="btn" :class="{ 'btn-soft': recentChapter }" @click="readFirst">
              {{ recentChapter ? '从头阅读' : '开始阅读' }}
            </button>
          </div>
        </div>
      </div>
      <p v-if="info?.intro" class="mt-4 whitespace-pre-line text-[13px] leading-relaxed text-dim">{{ info.intro }}</p>
      <p v-else-if="infoLoading" class="mt-4 flex items-center gap-2 text-[13px] text-faint">
        <Loader2 class="size-4 animate-spin" />加载书籍详情…
      </p>
    </section>

    <section class="card p-6">
      <div class="mb-4 flex flex-wrap items-center gap-2.5">
        <h2 class="h-sec">目录</h2>
        <span v-if="tocQuery.trim()" class="text-[12.5px] text-faint">
          匹配 {{ shownChapters.length }} / {{ chapters.length }} 章
        </span>
        <div class="ml-auto flex items-center gap-2">
          <div class="relative">
            <Search class="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
            <input
              v-model="tocQuery"
              type="search"
              class="inp !h-8 w-40 !pl-8 !text-[13px]"
              placeholder="搜章节名"
            />
          </div>
          <button class="btn btn-ghost btn-sm shrink-0" @click="tocDesc = !tocDesc">
            <ArrowUpDown class="size-3.5" />{{ tocDesc ? '倒序' : '正序' }}
          </button>
        </div>
      </div>
      <div v-if="err" class="empty">{{ err }}</div>
      <div v-else-if="!chapters.length" class="skel h-40"></div>
      <div v-else-if="!shownChapters.length" class="empty !py-8">没有匹配的章节</div>
      <div v-else class="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
        <button
          v-for="(c, i) in shownChapters"
          :key="i"
          class="truncate rounded-[var(--r-s)] border border-line px-3 py-2.5 text-left text-[13.5px] font-medium transition-all hover:border-primary-line hover:bg-primary-soft hover:text-primary-deep"
          :title="c.name"
          @click="read(c)"
        >
          {{ c.name }}
        </button>
      </div>
    </section>
  </div>

  <!-- ===== 阅读器 ===== -->
  <div v-else class="space-y-4">
    <header class="b-top" :class="{ dim: barDim }">
      <button class="b-top-btn" @click="stage = 'detail'"><ArrowLeft class="size-4" />目录</button>
      <span class="b-top-title">
        {{ book?.name }}<template v-if="curChapter?.name"> · {{ curChapter.name }}</template>
      </span>
      <button class="b-top-btn" aria-label="阅读设置" @click="showSet = !showSet"><Settings2 class="size-4" /></button>
      <button v-if="showTop" class="b-top-btn" aria-label="回到顶部" @click="scrollTop"><ArrowUp class="size-4" /></button>
    </header>

    <!-- 阅读设置：居中弹窗，移动端落成底部抽屉；底色与顶部导航条同一套 -->
    <Transition name="pop">
      <div v-if="showSet" class="b-set-mask" @click.self="showSet = false">
        <div class="b-set">
          <div class="b-set-head">
            <h3>阅读设置</h3>
            <button class="b-top-btn" aria-label="关闭设置" @click="showSet = false"><X class="size-4" /></button>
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
                @click="rprefs.bg = b.id; savePrefs()"
              ></button>
              <span class="b-val">{{ R_BGS.find((b) => b.id === rprefs.bg)?.name }}</span>
            </div>
          </div>

          <div class="b-set-row">
            <button class="b-reset" @click="resetPrefs">恢复默认</button>
          </div>
        </div>
      </div>
    </Transition>

    <div v-if="loadingChapter" class="flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载正文…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <!-- 正文来自源站，已经过白名单过滤。整页底色已跟着 data-bg 走，这里不再套卡片 -->
    <div v-else class="breader" :data-bg="rprefs.bg">
      <div
        class="prose"
        :style="{ fontSize: rprefs.size + 'px', lineHeight: String(rprefs.lh) }"
        v-html="html"
      ></div>
    </div>

    <div v-if="html" class="mt-6 flex justify-center">
      <div class="b-bar-end">
        <button class="b-nav" :disabled="chIndex <= 0" @click="stepChapter(-1)">
          <ChevronLeft class="size-4" />上一章
        </button>
        <button class="b-nav" @click="stage = 'detail'">目录</button>
        <button class="b-nav" :disabled="chIndex < 0 || chIndex >= chapters.length - 1" @click="stepChapter(1)">
          下一章<ChevronRight class="size-4" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.breader {
  padding: 32px clamp(20px, 4vw, 40px) 40px;
  transition: background 0.25s ease, color 0.25s ease;
}
.breader :deep(.prose) {
  margin-top: 0;
  max-width: 720px;
  margin-inline: auto;
  /* 长链接、长串不加约束会撑破 720px，整页多出一条横向滚动条 */
  overflow-wrap: anywhere;
}
.breader :deep(.prose p) {
  margin-block: 1.2em;
  text-indent: 2em;
}
.breader :deep(.prose img) {
  max-width: 100%;
  height: auto;
  margin-inline: auto;
}

.breader[data-bg='paper'] {
  background: #f6f1e4;
  color: #3a3328;
}
.breader[data-bg='green'] {
  background: #dfeadb;
  color: #2c3a2a;
}
.breader[data-bg='gray'] {
  background: #d9dde2;
  color: #2b3038;
}
.breader[data-bg='night'] {
  background: #1a1c20;
  color: #b9bec7;
}
.breader[data-bg='night'] :deep(.prose a) {
  color: #8ea2ff;
}

/* 正文末尾的翻章条：四种背景上都要看得清，所以固定用深色半透明 */
.b-bar-end {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 999px;
  background: rgba(20, 21, 25, 0.62);
  backdrop-filter: blur(10px);
}
.b-nav {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 32px;
  padding-inline: 12px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  color: #c9cbd1;
  transition: background 0.15s ease, color 0.15s ease;
}
.b-nav:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}
.b-nav:disabled {
  opacity: 0.35;
}

/* 顶部导航条与设置面板：和漫画阅读器同一套深色悬浮风格 */
.b-top {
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
.b-top.dim {
  opacity: 0.28;
}
.b-top:hover,
.b-top:focus-within {
  opacity: 1;
}
.b-top-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  font-size: 13px;
  font-weight: 600;
  color: #c9cbd1;
  transition: color var(--dur-fast) var(--ease-out);
}
.b-top-btn:hover {
  color: #fff;
}
.b-top-title {
  overflow: hidden;
  font-size: 12.5px;
  color: #9a9ca3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.b-set-mask {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 97;
  /* 用 100vw/100vh 而不是 inset:0：后者只盖到 client 区域，滚动条轨道会露在遮罩外面 */
  width: 100vw;
  height: 100vh;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.35);
}
.b-set {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(360px, 92vw);
  padding: 16px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: var(--radius-panel);
  background: rgba(24, 25, 30, 0.94);
  backdrop-filter: blur(12px);
}
.b-set-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.b-set-head h3 {
  font-size: 14.5px;
  font-weight: 800;
  color: #e6e7ea;
}
.b-set-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.b-set-label {
  font-size: 13px;
  color: #9a9ca3;
}
.b-seg {
  display: flex;
  align-items: center;
  gap: 4px;
}
.b-seg button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding-inline: 10px;
  border-radius: var(--radius-tag);
  background: rgba(255, 255, 255, 0.06);
  font-size: 12.5px;
  font-weight: 600;
  color: #c9cbd1;
  transition: background 0.15s ease, color 0.15s ease;
}
.b-seg button:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
}
.b-seg button.on {
  background: var(--color-primary);
  color: var(--on-primary);
}
.b-seg button:disabled {
  opacity: 0.35;
}
.b-val {
  min-width: 34px;
  text-align: center;
  font-size: 12.5px;
  font-weight: 600;
  color: #c9cbd1;
}
.b-seg .b-swatch {
  width: 28px;
  padding-inline: 0;
  border: 2px solid rgba(255, 255, 255, 0.18);
  border-radius: 999px;
}
.b-seg .b-swatch.on {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.2);
}
.b-reset {
  height: 28px;
  padding-inline: 12px;
  border-radius: var(--radius-tag);
  background: rgba(255, 255, 255, 0.06);
  font-size: 12.5px;
  font-weight: 600;
  color: #c9cbd1;
  transition: background 0.15s ease, color 0.15s ease;
}
.b-reset:hover {
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
}

@media (max-width: 640px) {
  .b-set-mask {
    place-items: end center;
    padding: 0;
  }
  .b-set {
    width: 100%;
    padding-bottom: 28px;
    border-radius: 22px 22px 0 0;
  }
  /* 触屏要够大：设计案 10.5「翻章按钮足够容易触摸」 */
  .b-nav {
    height: 40px;
    min-width: 84px;
  }
}
</style>
