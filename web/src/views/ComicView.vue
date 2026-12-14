<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  ArrowLeft,
  ArrowUp,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-vue-next'
import { api } from '@/lib/api'
import { toast } from '@/lib/toast'
import { immersive } from '@/lib/immersive'
import { callSource, imagePipeline, loadSources, type Chapter, type Comic, type LoadedSource } from '@/lib/comicWorker'
import MediaCard from '@/components/MediaCard.vue'
import MediaRow from '@/components/MediaRow.vue'
import ComicImage from '@/components/ComicImage.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import PageNav from '@/components/PageNav.vue'
import BrowsePanel from '@/components/BrowsePanel.vue'

interface SourceRow {
  source_key: string
  script: string
  account?: string | null
  password?: string | null
}
interface ProgressItem {
  title: string
  sourceKey: string
  comicId: string
  ep: string
  at: number
}

const PROG_KEY = 'moehub_comic_progress'
/** 漫画阅读设置单独一个键，不和小说共用 moehub_read_prefs，免得两边互相覆盖 */
const PREF_KEY = 'moehub_comic_prefs'

type Stage = 'home' | 'section' | 'detail' | 'reader' | 'results'
const stage = ref<Stage>('home')
/** 结果页当前展示的是搜索还是分类 */
const resultKind = ref<'search' | 'category'>('search')

const sources = ref<LoadedSource[]>([])
/** 空字符串表示不限定书源，全部一起搜 */
const srcKey = ref('')
const q = ref('')

const booting = ref(true)
const searching = ref(false)
const err = ref('')

/** 书源列表默认折叠：源多的时候铺满 chips 会把搜索区挤没 */
const showSources = ref(false)

const results = ref<(Comic & { sourceKey: string })[]>([])

const detail = ref<Comic | null>(null)
const episodes = ref<Chapter[]>([])
const curComic = ref<{ sourceKey: string; comicId: string } | null>(null)

const images = ref<string[]>([])
/** 这个源的图要不要走 Worker 管线（加密、重组、强制请求头的源才要） */
const imageWorker = ref(false)
/** 各书源的封面要不要走 Worker 管线，按 sourceKey 记；源加载完就一次性问出来 */
const thumbWorker = reactive<Record<string, boolean>>({})
const curEp = ref<Chapter | null>(null)
const loadingEp = ref(false)

const recent = ref<ProgressItem[]>([])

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
  all[comicId] = { ...(all[comicId] || {}), ...data, at: Date.now() } as ProgressItem
  localStorage.setItem(PROG_KEY, JSON.stringify(all))
  loadRecent()
}

function loadRecent() {
  recent.value = Object.values(readProgress())
    .sort((a, b) => b.at - a.at)
    .slice(0, 8)
}

async function clearRecent() {
  if (!(await confirmDialog({ title: '清除阅读记录', text: '清除全部阅读记录？', okText: '清除', danger: true }))) return
  localStorage.removeItem(PROG_KEY)
  recent.value = []
  toast('已清除', 'ok')
}

/** 首页分区行：固定三行，每行是各书源同序号分区的聚合 */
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
  /** 「全部分类」行取自分类树，它的「查看全部」是去展开分类块，不是进分区页 */
  fromCats?: boolean
}

const sections = ref<SectionRow[]>([])
const loadingHome = ref(false)
const homeSection = ref<HTMLElement | null>(null)

/** 三行标题固定，内容按分区标题的语义从源里挑，见 pickRowJobs */
const ROW_TITLES = ['最近更新', '热门榜单', '全部分类']
/** 首页每行卡片数：一屏六七张，给够横向滑一会的量 */
const ROW_SIZE = 18
/** 分区页每页卡片数：聚合了多个源，给一屏多几行 */
const PAGE_SIZE = 60
/** 「全部分类」行每个分类只取一本，凑十几张 */
const MIX_SIZE = 12
/** 源里哪些分区算「更新」、哪些算「热门」，只能按标题认 */
const UPDATE_RE = /更新|最新|近期|连载|上架/
const HOT_RE = /热门|人气|排行|榜|必看|最热|点击/

/** 书源自己定义的分类。explore 只有两三排，category 才是完整的分类树 */
interface CategoryItem {
  label: string
  category: string
  param: string | null
}
interface CategoryPart {
  name: string
  items: CategoryItem[]
}

const catParts = ref<CategoryPart[]>([])
const catSource = ref<LoadedSource | null>(null)
const curCat = ref<CategoryItem | null>(null)

/** 分类跟小说页一样平铺成一片；分组名不上屏，铺不下就只放前 40 个 */
const CAT_LIMIT = 40
const showAllCats = ref(false)
/** 分类块默认收起：铺满 chips 会把下面的内容挤下去，选完分类自动收起让结果顶上来 */
const catOpen = ref(false)
const flatCats = computed(() => catParts.value.flatMap((p) => p.items))
const shownCats = computed(() => (showAllCats.value ? flatCats.value : flatCats.value.slice(0, CAT_LIMIT)))
const catItems = ref<(Comic & { sourceKey: string })[]>([])
const loadingCat = ref(false)
const catSection = ref<HTMLElement | null>(null)
const catPage = ref(1)
const catMaxPage = ref(0)
const catHasNext = ref(false)
/** 上一页的首本 id，用来识别源站翻页后还是同一批内容 */
const prevCatFirst = ref('')
const searchPage = ref(1)
const searchMaxPage = ref(0)
const searchHasNext = ref(false)

/**
 * 首页前两行（最近更新 / 热门榜单）的取数。
 *
 * Venera 书源的 explore 是数组属性（每项有 title、type 和 load），不是方法。
 * 实测八个源里五个只配了一个 explore 分区、标题就是源名，按序号贴标题会把
 * 松子漫画的「全部漫画 / 热血 / 玄幻」标成「最近更新 / 热门榜单 / 全部分类」。
 * 所以改成按标题认：更新类进第一行，人气类进第二行，认不出来就顺位取下一个
 * 可用分区；剩下没被点名的分区交给第三行当分类用。
 */
async function pickRowJobs(): Promise<{ upd: RowJob[]; hot: RowJob[]; rest: RowJob[] }> {
  // 选了具体源就只看那个源，选「全部书源」才并发拉前 8 个
  const targets = srcKey.value ? sources.value.filter((s) => s.key === srcKey.value) : sources.value.slice(0, 8)
  const pages = await Promise.allSettled(targets.map((s) => callSource<ExplorePage[]>(s.key, '__explorePages', [])))

  const upd: RowJob[] = []
  const hot: RowJob[] = []
  const rest: RowJob[] = []

  pages.forEach((p, i) => {
    const list = p.status === 'fulfilled' ? (p.value ?? []) : []
    if (!list.length) return
    const s = targets[i]
    const u = list.find((x) => UPDATE_RE.test(x.title)) ?? list[0]
    const h = list.find((x) => x !== u && HOT_RE.test(x.title)) ?? list.find((x) => x !== u)
    upd.push({ src: s, index: u.index })
    if (h) hot.push({ src: s, index: h.index })
    for (const x of list) {
      if (x !== u && x !== h) rest.push({ src: s, index: x.index })
    }
    // 只配了一个 explore 分区的源（漫蛙吧、紳士漫畫那种）没有第二个分区可用，
    // 热门这行就改用分类树里的分类顶上去：先认名字带人气排行的，认不出取第一个
    if (!h && catSource.value?.key === s.key && flatCats.value.length) {
      hot.push({ src: s, index: -1, cat: flatCats.value.find((x) => HOT_RE.test(x.label)) ?? flatCats.value[0] })
    }
  })

  return { upd, hot, rest }
}

/**
 * 第三行「全部分类」：每个分类取一本，卡片副标题写分类名。
 * 优先用书源自己的分类树；松子、豆包那种没分类树、把分类做进 explore 的，
 * 就用 pickRowJobs 剩下的分区顶替，一样是每个取一本。
 */
async function loadMixRow(rest: RowJob[]): Promise<SectionRow | null> {
  type Pick = { label: string; job: RowJob; method: 'cat' | 'explore'; args: unknown[] }
  const picks: Pick[] = []
  const cs = catSource.value
  const fromCats = !!(cs && flatCats.value.length)

  if (cs) {
    for (const it of flatCats.value) {
      if (picks.length >= MIX_SIZE) break
      picks.push({ label: it.label, job: { src: cs, index: -1 }, method: 'cat', args: [it.category, it.param, 1] })
    }
  }
  for (const j of rest) {
    if (picks.length >= MIX_SIZE) break
    picks.push({ label: '', job: j, method: 'explore', args: [j.index, 1] })
  }
  if (!picks.length) return null

  const items: (Comic & { sourceKey: string })[] = []
  for (let i = 0; i < picks.length; i += 6) {
    const batch = picks.slice(i, i + 6)
    const settled = await Promise.allSettled(
      batch.map((p) =>
        callSource<{ comics?: Comic[] }>(p.job.src.key, p.method === 'cat' ? '__categoryComics' : '__loadExplore', p.args),
      ),
    )
    settled.forEach((r, k) => {
      if (r.status !== 'fulfilled') return
      const hit = (r.value?.comics ?? []).find((c) => c.id)
      if (!hit) return
      const label = batch[k].label
      items.push({ ...hit, sourceKey: batch[k].job.src.key, subTitle: label || hit.subTitle })
    })
  }
  if (!items.length) return null

  return { key: 'mix', slot: 2, title: ROW_TITLES[2], items, jobs: rest, fromCats }
}

/** 某一行各源的第 N 页聚合起来；maxPage 取各源里最大的，anyMore 表示还有源能往后翻 */
async function fetchRow(jobs: RowJob[], page: number) {
  const items: (Comic & { sourceKey: string })[] = []
  let maxPage = 0
  let anyMore = false

  for (let i = 0; i < jobs.length; i += 6) {
    const batch = jobs.slice(i, i + 6)
    const settled = await Promise.allSettled(
      batch.map((j) =>
        callSource<{
          comics?: Comic[]
          parts?: { comics?: Comic[] }[]
          maxPage?: number | null
        }>(
          j.src.key,
          j.cat ? '__categoryComics' : '__loadExplore',
          j.cat ? [j.cat.category, j.cat.param, page] : [j.index, page],
        ),
      ),
    )
    settled.forEach((r, k) => {
      if (r.status !== 'fulfilled') return
      // page 类型直接给 comics；multiPartPage 类型是 parts，每部分各有标题和一批漫画
      const list = r.value?.comics ?? (r.value?.parts ?? []).flatMap((x) => x.comics ?? [])
      const got = list.filter((c) => c.id)
      for (const c of got) items.push({ ...c, sourceKey: batch[k].src.key })

      // 源站给的总页数不统一：给数字就是最后一页，给 null 表示后面还有
      const mp = r.value?.maxPage
      if (typeof mp === 'number' && mp > maxPage) maxPage = mp
      if (got.length && (mp == null || page < mp)) anyMore = true
    })
  }

  return { items, maxPage, anyMore }
}

async function loadHome() {
  if (!sources.value.length || loadingHome.value) return
  loadingHome.value = true
  try {
    const { upd, hot, rest } = await pickRowJobs()
    // 三行并行拉，行内再分批；串行三轮首屏要多等十几秒
    const rows = await Promise.all([
      upd.length
        ? fetchRow(upd, 1).then(({ items }) =>
            items.length
              ? { key: 'slot-0', slot: 0, title: ROW_TITLES[0], items: items.slice(0, ROW_SIZE), jobs: upd }
              : null,
          )
        : Promise.resolve(null),
      hot.length
        ? fetchRow(hot, 1).then(({ items }) =>
            items.length
              ? { key: 'slot-1', slot: 1, title: ROW_TITLES[1], items: items.slice(0, ROW_SIZE), jobs: hot }
              : null,
          )
        : Promise.resolve(null),
      loadMixRow(rest),
    ])
    sections.value = rows.filter((r): r is SectionRow => r !== null)
  } finally {
    loadingHome.value = false
  }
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
/** 详情是从分区页/结果页进来的，返回时回原列表 */
const fromStage = ref<Stage>('home')

async function openSection(row: SectionRow, page = 1) {
  if (loadingSection.value) return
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
    const { items, maxPage, anyMore } = await fetchRow(sectionJobs.value, page)
    const firstId = String(items[0]?.id ?? '')
    const repeated = page > 1 && firstId !== '' && firstId === prevSectionFirst.value
    prevSectionFirst.value = firstId

    sectionItems.value = items.slice(0, PAGE_SIZE)
    sectionPage.value = page
    sectionMaxPage.value = maxPage
    sectionHasNext.value = items.length > 0 && page < 50 && anyMore && !repeated
  } catch (e) {
    toast(e instanceof Error ? e.message : '这个分类加载失败', 'err')
  } finally {
    loadingSection.value = false
  }
}

/** 「全部分类」行取自分类树，它的出口是展开分类块；另外两行进分区页 */
function onMore(row: SectionRow) {
  if (row.fromCats) {
    catOpen.value = true
    catSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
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

/** 分类跟着下拉框选的源走；选「全部书源」时用第一个配了分类的 */
async function loadCategories() {
  catParts.value = []
  catItems.value = []
  curCat.value = null
  catSource.value = null
  catPage.value = 1
  catMaxPage.value = 0
  catHasNext.value = false
  if (!sources.value.length) return

  const targets = srcKey.value ? sources.value.filter((s) => s.key === srcKey.value) : sources.value
  const settled = await Promise.allSettled(
    targets.map((s) => callSource<{ parts?: CategoryPart[] }>(s.key, '__categoryParts', [])),
  )
  for (let i = 0; i < settled.length; i++) {
    const r = settled[i]
    if (r.status === 'fulfilled' && r.value?.parts?.length) {
      catSource.value = targets[i]
      catParts.value = r.value.parts
      return
    }
  }
}

async function loadCategory(item: CategoryItem, page = 1) {
  const src = catSource.value
  if (!src || loadingCat.value) return
  curCat.value = item
  catOpen.value = false
  if (page === 1) {
    resultKind.value = 'category'
    stage.value = 'results'
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  loadingCat.value = true
  catItems.value = []
  if (page === 1) prevCatFirst.value = ''
  try {
    const r = await callSource<{ comics?: Comic[]; maxPage?: number | null }>(src.key, '__categoryComics', [
      item.category,
      item.param,
      page,
    ])
    const list = (r?.comics ?? []).filter((c) => c.id)
    catItems.value = list.map((c) => ({ ...c, sourceKey: src.key }))
    catPage.value = page

    // 源站给的总页数不统一：给数字就是最后一页，给 null 表示后面还有。
    // 有的榜单只有一页内容，翻页后给的还是同一批，这种情况别让人一直翻。
    const mp = r?.maxPage
    const firstId = String(list[0]?.id ?? '')
    const repeated = page > 1 && firstId !== '' && firstId === prevCatFirst.value
    prevCatFirst.value = firstId

    catMaxPage.value = typeof mp === 'number' && mp > 0 ? mp : 0
    catHasNext.value = list.length > 0 && page < 50 && !repeated && (mp == null || page < mp)
  } catch (e) {
    toast(e instanceof Error ? e.message : '这个分类加载失败', 'err')
  } finally {
    loadingCat.value = false
  }
}

/** 翻页后回到顶部，不然人还停在上一页的位置 */
function gotoCatPage(page: number) {
  if (!curCat.value) return
  loadCategory(curCat.value, page)
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

/* ---------- 结果页：搜索和分类共用一套列表 ---------- */

const resultSort = ref<'default' | 'name'>('default')
const SORT_OPTIONS = [
  { value: 'default', label: '默认排序' },
  { value: 'name', label: '按名称' },
]
/** 搜索结果按书源过滤；分类结果本身就是一个源，用分类胶囊切换 */
const resultSrcFilter = ref('')
const searchSourceKeys = computed(() => {
  const seen = new Set<string>()
  for (const c of results.value) seen.add(c.sourceKey)
  return [...seen]
})
/** 分类页签：当前分类排最前，其余按书源给的顺序 */
const resultCatPills = computed(() => {
  const cur = curCat.value
  const rest = flatCats.value
    .filter((c) => !(cur && c.label === cur.label && c.param === cur.param && c.category === cur.category))
    .slice(0, 23)
  return cur ? [cur, ...rest] : rest
})

const resultItems = computed(() => {
  let list: (Comic & { sourceKey: string })[] = resultKind.value === 'search' ? results.value : catItems.value
  if (resultKind.value === 'search' && resultSrcFilter.value) {
    list = list.filter((c) => c.sourceKey === resultSrcFilter.value)
  }
  return resultSort.value === 'name'
    ? [...list].sort((a, b) => (a.title || a.id).localeCompare(b.title || b.id, 'zh'))
    : list
})
const resultLoading = computed(() => (resultKind.value === 'search' ? searching.value : loadingCat.value))
const resultPage = computed(() => (resultKind.value === 'search' ? searchPage.value : catPage.value))
const resultMaxPage = computed(() => (resultKind.value === 'search' ? searchMaxPage.value : catMaxPage.value))
const resultHasNext = computed(() => (resultKind.value === 'search' ? searchHasNext.value : catHasNext.value))

/** 书源名：结果卡片右上角标出处 */
function sourceName(key: string) {
  return sources.value.find((s) => s.key === key)?.name || key
}

function changeResultPage(page: number) {
  if (resultKind.value === 'search') gotoSearchPage(page)
  else gotoCatPage(page)
}

/** 清除搜索/分类筛选，回到原来的首页内容 */
function clearResults() {
  stage.value = 'home'
  q.value = ''
  results.value = []
  catItems.value = []
  curCat.value = null
  err.value = ''
  resultKind.value = 'search'
  resultSrcFilter.value = ''
  resultSort.value = 'default'
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

async function boot() {
  booting.value = true
  err.value = ''
  try {
    const d = await api<{ sources: SourceRow[] }>('/api/comic/sources')
    const rows = d.sources || []
    if (!rows.length) {
      err.value = '还没有添加漫画源。在后台「漫画源」里导入 Venera 的 .js 书源文件。'
      return
    }
    const res = await loadSources(
      rows.map((s) => ({ key: s.source_key, script: s.script, account: s.account, password: s.password })),
    )
    sources.value = res.loaded || []
    if (res.failed?.length) console.warn('部分书源加载失败', res.failed)
    if (res.loginErrors?.length) {
      const names = res.loginErrors.map((e) => `${e.key}：${e.error}`).join('；')
      toast(`书源登录失败，${names}`, 'err')
    }
    /**
     * 封面管线要逐个源问，问不出来的按直连处理。
     * 这里必须并发：串行 await 的话 7 个源就是 7 趟往返，全压在「加载书源…」那一步上。
     */
    await Promise.allSettled(
      sources.value.map(async (s) => {
        thumbWorker[s.key] = false
        try {
          thumbWorker[s.key] = (await imagePipeline(s.key)).thumb
        } catch {
          /* 保持直连 */
        }
      }),
    )
  } catch (e) {
    err.value = e instanceof Error ? e.message : '书源加载失败'
  } finally {
    booting.value = false
  }
}

/**
 * 搜索。默认所有书源一起搜——不少书源压根没实现 search，
 * 只试一个源的话经常什么都搜不到。分批并发，失败或没结果的源直接跳过。
 * 翻页时每个源各取自己的第 N 页。
 */
async function search(page = 1) {
  const kw = q.value.trim()
  if (!kw || searching.value || !sources.value.length) return
  searching.value = true
  if (page === 1) {
    resultKind.value = 'search'
    resultSrcFilter.value = ''
    stage.value = 'results'
    err.value = ''
    results.value = []
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const targets = srcKey.value ? sources.value.filter((s) => s.key === srcKey.value) : sources.value

  type SearchOut = { comics?: Comic[]; maxPage?: number | null }
  const settled: PromiseSettledResult<SearchOut>[] = []
  for (let i = 0; i < targets.length; i += 6) {
    const batch = targets.slice(i, i + 6)
    settled.push(...(await Promise.allSettled(batch.map((s) => callSource<SearchOut>(s.key, 'search', [kw, [], page])))))
  }

  const list: (Comic & { sourceKey: string })[] = []
  let maxPage = 0
  let anyMore = false
  settled.forEach((r, i) => {
    if (r.status !== 'fulfilled') return
    const got = (r.value?.comics ?? []).filter((c) => c.id)
    for (const c of got) list.push({ ...c, sourceKey: targets[i].key })

    // 每个源的总页数不一样，取最大的那个给页码导航
    const mp = r.value?.maxPage
    if (typeof mp === 'number' && mp > maxPage) maxPage = mp
    if (got.length && (mp == null || page < mp)) anyMore = true
  })

  // 翻过头了：结果留着，只是不再给下一页
  if (!list.length && page > 1) {
    searchHasNext.value = false
    searching.value = false
    return
  }

  results.value = list
  searchPage.value = page
  searchMaxPage.value = maxPage
  searchHasNext.value = page < 50 && anyMore
  err.value = list.length ? '' : '这些书源都没搜到相关内容'
  searching.value = false
}

function gotoSearchPage(page: number) {
  search(page)
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

async function openComic(sourceKey: string, comicId: string) {
  // 从分区页/结果页点进来的，返回时还回原列表，不把人丢回首页
  fromStage.value = stage.value === 'section' || stage.value === 'results' ? stage.value : 'home'
  stage.value = 'detail'
  detail.value = null
  episodes.value = []
  err.value = ''
  curComic.value = { sourceKey, comicId }
  try {
    const [d, eps] = await Promise.all([
      callSource<Comic>(sourceKey, 'loadComicDetails', [comicId]),
      callSource<{ episodes: Chapter[] }>(sourceKey, 'loadEpisodes', [comicId]),
    ])
    detail.value = d
    episodes.value = eps?.episodes ?? []
  } catch (e) {
    err.value = e instanceof Error ? e.message : '加载详情失败'
  }
}

async function openReader(ep: Chapter) {
  const ctx = curComic.value
  if (!ctx || loadingEp.value) return
  loadingEp.value = true
  stage.value = 'reader'
  images.value = []
  curEp.value = ep
  setOpen.value = false
  try {
    const r = await callSource<{ images: string[] }>(ctx.sourceKey, 'loadImages', [
      ctx.comicId,
      ep.id ?? ep.url ?? ep.title,
    ])
    images.value = r?.images ?? []
    // 有的源图是加密的或要重组（onImageLoad），那种必须走 Worker 管线，不能直接 <img src>
    imageWorker.value = await imagePipelineFor(ctx.sourceKey)
    saveProgress(ctx.comicId, {
      title: detail.value?.title || ctx.comicId,
      sourceKey: ctx.sourceKey,
      comicId: ctx.comicId,
      ep: ep.title || '',
    })
    prefetchNextEp(ep)
  } catch (e) {
    err.value = e instanceof Error ? e.message : '加载图片失败'
  } finally {
    loadingEp.value = false
  }
}

/**
 * 每个源的图片管线要不要走 Worker，整场阅读都不会变。
 * 原来每开一话都问一次，白白多一趟 Worker 往返。
 */
const pipelineMemo = new Map<string, Promise<boolean>>()

function imagePipelineFor(sourceKey: string) {
  let p = pipelineMemo.get(sourceKey + ':image')
  if (!p) {
    p = imagePipeline(sourceKey).then((r) => r.image)
    pipelineMemo.set(sourceKey + ':image', p)
  }
  return p
}

/**
 * 预取下一话的图片地址列表。列表接口是 JSON，代理层对 JSON 发的是 no-store
 * （有的源用请求时刻的时间戳加密响应，缓存下来必然乱码），所以只能靠
 * 提前取一次来省掉点击时的那一趟往返。只往前取一话，不去刷源站。
 */
function prefetchNextEp(ep: Chapter) {
  const ctx = curComic.value
  if (!ctx) return
  const next = episodes.value[episodes.value.indexOf(ep) + 1]
  if (!next) return
  callSource<{ images: string[] }>(ctx.sourceKey, 'loadImages', [
    ctx.comicId,
    next.id ?? next.url ?? next.title,
  ]).catch(() => {
    /* 预取失败不算事，真点开时再走正常报错 */
  })
}

function backHome() {
  stage.value = fromStage.value
  fromStage.value = 'home'
  detail.value = null
  episodes.value = []
  images.value = []
  err.value = ''
}

// 正文页收起站点导航和头图，换全屏阅读；退出阅读态就恢复
watch(stage, (s) => (immersive.value = s === 'reader'))
onBeforeUnmount(() => {
  immersive.value = false
  removeEventListener('scroll', onScroll)
  removeEventListener('keydown', onKey)
})

/** 上下话按目录位置走；curEp 就是 episodes 里的那个对象 */
const epIndex = computed(() => (curEp.value ? episodes.value.indexOf(curEp.value) : -1))

function stepEpisode(delta: number) {
  const i = epIndex.value + delta
  if (i < 0 || i >= episodes.value.length) return
  window.scrollTo({ top: 0, behavior: 'smooth' })
  openReader(episodes.value[i])
}

function backDetail() {
  stage.value = 'detail'
  images.value = []
  setOpen.value = false
}

/** 详情页的「继续阅读」：按阅读记录里的章节名找回那一话 */
const recentEp = computed(() => {
  const id = curComic.value?.comicId
  if (!id) return null
  const rec = recent.value.find((r) => r.comicId === id)
  if (!rec) return null
  return episodes.value.find((e) => e.title === rec.ep) || null
})

function resumeComic() {
  if (recentEp.value) openReader(recentEp.value)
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

const rprefs = reactive({ width: 900, gap: 6, autoHide: true })
const setOpen = ref(false)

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
  if (rprefs.autoHide) barDim.value = y > 120 && y > lastY
  lastY = y
}

function onKey(e: KeyboardEvent) {
  if (stage.value !== 'reader' || setOpen.value) return
  if (e.key === 'ArrowLeft') stepEpisode(-1)
  else if (e.key === 'ArrowRight') stepEpisode(1)
}

/** 模板里不能直接写 scrollTo：Vue 3 会编译成 _ctx.scrollTo，组件上没有就抛错 */
function scrollTop() {
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

// 换源后首页分区和分类都跟着换
/** 换源要重算三行，而第三行取自分类树，所以先等分类再拉行 */
async function reloadHome() {
  sections.value = []
  await loadCategories()
  loadHome()
}

watch(srcKey, reloadHome)

onMounted(async () => {
  loadPrefs()
  loadRecent()
  addEventListener('scroll', onScroll, { passive: true })
  addEventListener('keydown', onKey)
  await boot()
  await reloadHome()
})
</script>

<template>
  <!-- ===== 发现页 ===== -->
  <div v-if="stage === 'home'" class="c-home">
    <section class="card p-4 sm:p-6">
      <div class="mb-3 sm:mb-4">
        <h1 class="text-[19px] font-extrabold sm:text-[21px]">漫画</h1>
        <p class="mt-1 hidden text-[13.5px] text-dim sm:block">
          书源脚本在浏览器里执行，服务器只做网络转发。图片优先直连，被拦才走代理。
        </p>
      </div>

      <div v-if="booting" class="flex items-center gap-2 text-[14px] text-faint">
        <Loader2 class="size-4 animate-spin" />加载书源…
      </div>
      <div v-else-if="!sources.length" class="empty">{{ err || '还没有可用的漫画源' }}</div>

      <form v-else class="flex flex-wrap gap-2" @submit.prevent="search(1)">
        <input v-model="q" class="inp min-w-[200px] flex-1" placeholder="搜索漫画…" maxlength="40" />
        <SelectMenu v-model="srcKey" :options="sourceOptions" />
        <button class="btn" type="submit" :disabled="searching || !q.trim()">
          <Loader2 v-if="searching" class="size-4 animate-spin" />
          <Search v-else class="size-4" />
          搜索
        </button>
      </form>

      <div v-if="sources.length" class="mt-3.5">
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
          <span v-for="s in sources" :key="s.key" class="chip">{{ s.name || s.key }}</span>
          <span v-if="srcKey" class="c-cur">当前：{{ curSourceName || srcKey }}</span>
        </div>
      </div>
    </section>

    <!-- 最近阅读：记录里没有封面，用简约色块，不编造图片 -->
    <section v-if="recent.length" class="c-block">
      <div class="c-block-head">
        <h2 class="h-sec">最近阅读</h2>
        <button class="btn btn-ghost btn-sm text-err" @click="clearRecent">
          <Trash2 class="size-3.5" />清除
        </button>
      </div>
      <div class="c-recent">
        <button v-for="r in recent" :key="r.comicId" class="c-recent-item" @click="openComic(r.sourceKey, r.comicId)">
          <span class="c-cover-none"><BookOpen class="size-5" /></span>
          <span class="min-w-0 flex-1">
            <b class="c-recent-title">{{ r.title }}</b>
            <span class="c-recent-sub">{{ r.ep || '继续阅读' }}</span>
          </span>
          <span class="c-recent-go">继续</span>
        </button>
      </div>
    </section>

    <!-- 分类：跟小说页同一套，默认收起，点开才铺开 -->
    <section v-if="catParts.length" ref="catSection" class="card scroll-mt-24 p-6">
      <div class="mb-4 flex flex-wrap items-center gap-2">
        <h2 class="h-sec">分类</h2>
        <span v-if="catSource" class="chip">{{ catSource.name }}</span>
        <span v-if="curCat && !catOpen" class="chip on">{{ curCat.label }}</span>
        <button type="button" class="btn btn-ghost btn-sm ml-auto" @click="catOpen = !catOpen">
          <ChevronDown class="size-4 transition-transform duration-200" :class="{ 'rotate-180': catOpen }" />
          {{ catOpen ? '收起' : '展开分类' }}
        </button>
      </div>

      <div v-if="catOpen" class="flex flex-wrap gap-1.5">
        <button
          v-for="it in shownCats"
          :key="it.label + '-' + it.param"
          class="chip"
          :class="{ on: curCat?.label === it.label && curCat?.param === it.param }"
          @click="loadCategory(it)"
        >
          {{ it.label }}
        </button>
        <button v-if="!showAllCats && flatCats.length > CAT_LIMIT" class="chip" @click="showAllCats = true">
          展开全部 {{ flatCats.length }} 个
        </button>
      </div>
    </section>

    <!-- 分区行：每个书源分区一行，点「查看全部」进网格页 -->
    <div ref="homeSection" class="c-rows scroll-mt-24">
      <div v-if="loadingHome" class="c-rows">
        <div v-for="r in 3" :key="r">
          <div class="skel mb-4 h-8 w-40"></div>
          <div class="c-grid">
            <div v-for="i in 6" :key="i" class="skel aspect-[2/3]"></div>
          </div>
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

      <div v-if="!loadingHome && !sections.length" class="empty">这些书源没有可用的分区</div>
    </div>

  </div>

  <!-- ===== 搜索 / 分类结果：直接替换主内容区 ===== -->
  <div v-else-if="stage === 'results'" class="c-detail">
    <div class="flex flex-wrap items-center gap-2">
      <button class="btn btn-ghost btn-sm" @click="clearResults">
        <ArrowLeft class="size-4" />返回首页
      </button>
      <span class="text-[12.5px] text-faint">共 {{ resultItems.length }} 部</span>
      <span v-if="resultKind === 'search' && q.trim()" class="chip on">{{ q.trim() }}</span>
      <span v-else-if="resultKind === 'category' && curCat" class="chip on">{{ curCat.label }}</span>
      <span v-if="resultKind === 'search'" class="text-[12.5px] text-faint">
        已选 {{ srcKey ? sourceName(srcKey) : '全部书源' }}
      </span>
    </div>

    <BrowsePanel :title="resultKind === 'search' ? '搜索结果' : '分类浏览'">
      <template #pills>
        <template v-if="resultKind === 'category'">
          <button
            v-for="c in resultCatPills"
            :key="c.category + ':' + c.label + ':' + c.param"
            class="chip"
            :class="{ on: curCat?.label === c.label && curCat?.param === c.param && curCat?.category === c.category }"
            @click="loadCategory(c)"
          >
            {{ c.label }}
          </button>
        </template>
        <template v-else>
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
      </template>

      <template #filters>
        <SelectMenu v-model="resultSort" :options="SORT_OPTIONS" />
        <button class="btn btn-ghost btn-sm" @click="clearResults">清除筛选</button>
      </template>

      <div v-if="resultLoading" class="c-grid">
        <div v-for="i in 12" :key="i" class="skel aspect-[2/3]"></div>
      </div>
      <div v-else-if="!resultItems.length" class="empty">
        {{ resultKind === 'search' ? err || '这些书源都没搜到相关内容' : '这个分类没有内容' }}
      </div>
      <div v-else class="stagger c-grid">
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
      </div>

      <PageNav
        v-if="!resultLoading && resultItems.length"
        :page="resultPage"
        :pages="resultMaxPage"
        :has-next="resultHasNext"
        @change="changeResultPage"
      />
    </BrowsePanel>
  </div>

  <!-- ===== 分区页：某个分区的全部内容 ===== -->
  <div v-else-if="stage === 'section'" class="c-detail">
    <button class="btn btn-ghost btn-sm self-start" @click="backHome"><ArrowLeft class="size-4" />返回</button>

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

      <div v-if="loadingSection" class="c-grid">
        <div v-for="i in 12" :key="i" class="skel aspect-[2/3]"></div>
      </div>
      <div v-else-if="!sectionItems.length" class="empty">这个分区没有内容</div>
      <div v-else-if="!sectionShown.length" class="empty">当前筛选下没有内容</div>
      <div v-else class="stagger c-grid">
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
      </div>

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
    <button class="btn btn-ghost btn-sm self-start" @click="backHome"><ArrowLeft class="size-4" />返回</button>

    <div v-if="err" class="card empty">{{ err }}</div>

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
      <div class="min-w-0 flex-1">
        <h1>{{ detail.title }}</h1>
        <p v-if="detail.subTitle" class="c-info-sub">{{ detail.subTitle }}</p>
        <p v-if="curComic" class="c-info-src">书源：{{ curComicSourceName }}</p>
        <div v-if="detail.tags?.length" class="c-info-tags">
          <span v-for="t in detail.tags" :key="t" class="chip">{{ t }}</span>
        </div>
        <p v-if="detail.description" class="c-info-desc">{{ detail.description }}</p>

        <div v-if="episodes.length" class="c-info-actions">
          <button class="btn" @click="resumeComic">继续阅读</button>
          <button class="btn btn-soft" @click="readFirst">从头阅读</button>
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
          {{ e.title || `第 ${i + 1} 话` }}
        </button>
      </div>
      <div v-else class="empty !py-8">
        <span>这个书源没有返回章节</span>
        <!-- 单本漫画（紳士漫畫那种）的 chapters 就是空的，正文直接用漫画 id 加载 -->
        <button
          v-if="curComic"
          class="btn btn-sm mt-1"
          @click="openReader({ id: curComic.comicId, title: detail?.title || '正文' })"
        >
          直接阅读
        </button>
      </div>
    </section>
  </div>

  <!-- ===== 阅读器 ===== -->
  <div v-else class="c-reader">
    <header class="c-bar" :class="{ dim: barDim }">
      <button class="c-bar-btn" @click="backDetail"><ArrowLeft class="size-4" />章节目录</button>
      <span class="c-bar-title">
        {{ detail?.title }}<template v-if="curEp?.title"> · {{ curEp.title }}</template>
      </span>
      <button class="c-bar-btn" aria-label="阅读设置" @click="setOpen = !setOpen"><Settings2 class="size-4" /></button>
      <button v-if="showTop" class="c-bar-btn" aria-label="回到顶部" @click="scrollTop"><ArrowUp class="size-4" /></button>
    </header>

    <div v-if="setOpen" class="c-set">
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
      <button class="c-set-close" aria-label="关闭设置" @click="setOpen = false"><X class="size-4" /></button>
    </div>

    <div v-if="loadingEp" class="c-state">
      <Loader2 class="size-5 animate-spin" />加载图片…
    </div>
    <div v-else-if="err" class="c-state">{{ err }}</div>
    <div v-else-if="!images.length" class="c-state">这一话没有图片</div>

    <div v-else class="c-pages" :style="{ gap: rprefs.gap + 'px' }">
      <ComicImage
        v-for="(u, i) in images"
        :key="i"
        :src="u"
        :max-width="rprefs.width"
        :worker="imageWorker"
        :source-key="curComic?.sourceKey"
        :comic-id="curComic?.comicId"
        :ep-id="curEp?.id ?? curEp?.url ?? curEp?.title"
      />
    </div>

    <footer class="c-foot" :class="{ dim: barDim }">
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
.c-home,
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

.c-block {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
/* 分区行之间跟视频页首页同一套间距 */
.c-rows {
  display: flex;
  flex-direction: column;
  gap: 28px;
}
.c-block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.c-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}
@media (min-width: 640px) {
  .c-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
@media (min-width: 1024px) {
  .c-grid {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}

/* 最近阅读 */
.c-recent {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 12px;
}
.c-recent-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-panel);
  background: var(--color-surface);
  text-align: left;
  transition: border-color var(--dur-fast) var(--ease-out);
}
.c-recent-item:hover {
  border-color: var(--primary-line);
}
.c-cover-none {
  display: grid;
  place-items: center;
  flex: none;
  width: 44px;
  height: 60px;
  border-radius: var(--radius-tag);
  background: var(--color-surface-muted);
  color: var(--color-text-subtle);
}
.c-recent-title {
  display: block;
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.c-recent-sub {
  display: block;
  margin-top: 2px;
  font-size: 12.5px;
  color: var(--color-text-subtle);
}
.c-recent-go {
  flex: none;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--color-primary);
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
  min-height: 180px;
  flex: none;
  align-self: flex-start;
}
.c-info-cover {
  width: 100%;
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
  padding: 8px clamp(8px, 2vw, 24px) 96px;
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

.c-set {
  position: fixed;
  top: 64px;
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
.c-set .c-label {
  color: #9a9ca3;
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
.c-set-close {
  position: absolute;
  top: 10px;
  right: 10px;
  color: #9a9ca3;
}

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
  position: fixed;
  bottom: 12px;
  left: 50%;
  z-index: 95;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 999px;
  background: rgba(20, 21, 25, 0.62);
  backdrop-filter: blur(10px);
  transform: translateX(-50%);
  transition: opacity var(--dur-normal) var(--ease-out);
}
.c-foot.dim {
  opacity: 0.28;
}
.c-foot:hover,
.c-foot:focus-within {
  opacity: 1;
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

@media (max-width: 640px) {
  .c-reader {
    padding-inline: 0;
  }
  .c-foot {
    bottom: 10px;
  }
  /* 触屏要够大：设计案 9.4「工具栏按钮足够大」「底部上一话/下一话区域适合触屏」 */
  .c-nav {
    height: 40px;
    min-width: 84px;
  }
}
</style>
