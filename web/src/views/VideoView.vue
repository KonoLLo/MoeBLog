<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Compass,
  History,
  Link2,
  Loader2,
  Maximize2,
  MoreHorizontal,
  PictureInPicture2,
  Play,
  Search,
  Trash2,
  Tv,
  X,
} from 'lucide-vue-next'
import { api, del } from '@/lib/api'
import { toast } from '@/lib/toast'
import { immersive } from '@/lib/immersive'
import { useVideoPlayer, userKey, type VideoDetail } from '@/composables/useVideoPlayer'
import { aggregateSearch, type GroupedVideo } from '@/lib/videoSearch'
import MediaCard from '@/components/MediaCard.vue'
import MediaRow from '@/components/MediaRow.vue'
import PageNav from '@/components/PageNav.vue'
import BrowsePanel from '@/components/BrowsePanel.vue'
import SelectMenu from '@/components/SelectMenu.vue'

interface VideoItem {
  siteId: number
  siteName: string
  vodId: string
  name: string
  pic: string
  remarks?: string
  year?: string
  category?: string
}
interface ProgressItem {
  title: string
  episode: string
  position_sec: number
  duration_sec: number
  video_id: string
  site_name: string
}
interface AnimeItem {
  id: string
  title: string
  cover: string | null
  score: number | null
  url: string | null
}

const WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

type Stage = 'home' | 'search' | 'browse' | 'play'

const stage = ref<Stage>('home')
const q = ref('')
const loading = ref(true)
const searching = ref(false)
const err = ref('')
/** 分批回来的进度，用来在慢源还没返回时告诉用户「不是卡住了」 */
const searchDone = ref(0)
const searchTotal = ref(0)

const sections = ref<{ title: string; items: VideoItem[] }[]>([])
const homeErr = ref('')
/** 采集站的 id 和名字。播放记录里只有站名，续播要靠它换回 siteId */
const siteList = ref<{ id: number; name: string }[]>([])
const results = ref<GroupedVideo[]>([])
const history = ref<ProgressItem[]>([])
const anime = ref<AnimeItem[]>([])
const animeLabel = ref('')

/** 按站点浏览：'all' 聚合全部站，数字为单个采集站 */
const browseSite = ref<'all' | number>('all')
const browseItems = ref<VideoItem[]>([])
const browsePage = ref(1)
const browseHasNext = ref(false)
const browseLoading = ref(false)
const browseErr = ref('')
/** 浏览页筛选：排序和年份都在当前页结果里做，不额外压源站 */
const browseSort = ref<'default' | 'name'>('default')
const BROWSE_SORTS = [
  { value: 'default', label: '默认排序' },
  { value: 'name', label: '按片名' },
]
const browseYear = ref('')
const browseYears = computed(() => {
  const ys = new Set<string>()
  for (const it of browseItems.value) {
    const y = (it.year || '').match(/\d{4}/)?.[0]
    if (y) ys.add(y)
  }
  return [...ys].sort((a, b) => Number(b) - Number(a))
})
const browseYearOptions = computed(() => [
  { value: '', label: '全部年份' },
  ...browseYears.value.map((y) => ({ value: y, label: y })),
  ...(browseYear.value && !browseYears.value.includes(browseYear.value)
    ? [{ value: browseYear.value, label: browseYear.value }]
    : []),
])
const filteredBrowseItems = computed(() => {
  let list = browseItems.value
  if (browseYear.value) list = list.filter((it) => (it.year || '').includes(browseYear.value))
  return browseSort.value === 'name' ? [...list].sort((a, b) => a.name.localeCompare(b.name, 'zh')) : list
})
const detail = ref<VideoDetail | null>(null)
const epIndex = ref(-1)
/** 备选源：同一时间只放最快的那个，其余留在这里 */
const alternatives = ref<{ detail: VideoDetail; latency: number }[]>([])
/** 当前这个源的响应耗时，毫秒 */
const latency = ref(0)
const picking = ref(false)
/** 首个源已上屏、但其余源还在后台测速 */
const probing = ref(false)

/** 影院模式：收起导航、放大播放器、选集和播放源收进右侧抽屉 */
const cinema = ref(false)
const drawerOpen = ref(false)
const introOpen = ref(false)
/** 备用播放源默认折叠：11 个源全展开会把右栏拉到比播放器还高 */
const altsOpen = ref(false)
/** 右栏只有一张卡：用页签在「选集 / 换源」之间切换 */
const sideTab = ref<'eps' | 'src'>('eps')
/** 选集正序/倒序；换源按延迟从快到慢或从慢到快 */
const epsDesc = ref(false)
const srcSort = ref<'asc' | 'desc'>('asc')
/** 选集子行的「更多」菜单 */
const epsMenu = ref(false)
/** 从哪里进的播放页，返回时回到对应列表 */
const playBack = ref<Stage>('home')

const epList = ref<HTMLElement>()

const curEp = computed(() => detail.value?.episodes[epIndex.value] || null)
/** 选集网格按正/倒序展示，但按钮记的是原数组下标，播放不受排序影响 */
const epEntries = computed(() => {
  const list = (detail.value?.episodes || []).map((e, i) => ({ e, i }))
  return epsDesc.value ? [...list].reverse() : list
})
/** 简介太长才折叠，短的不需要按钮 */
const introLong = computed(() => (detail.value?.content?.length || 0) > 180)

const { mode, playerBox, play, warm, currentTime, destroy, isTried, copyLink, togglePip, toggleFull } = useVideoPlayer({
  detail,
  epIndex,
  onGiveUp: giveUp,
})

/** 豆瓣榜单：首页的热门分区。采集站只有片名没有热度，榜单告诉人现在什么火 */
interface DoubanItem {
  id: string
  title: string
  poster: string
  rate: string
  year: string
}

const DOUBAN_SECTIONS = [
  { title: '热门电影', type: 'movie', tag: '热门' },
  { title: '热门剧集', type: 'tv', tag: '热门' },
  { title: '最新电影', type: 'movie', tag: '最新' },
]

const douban = ref<{ title: string; items: DoubanItem[] }[]>([])

async function loadDouban() {
  const settled = await Promise.allSettled(
    DOUBAN_SECTIONS.map((s) =>
      api<{ list: DoubanItem[] }>(
        `/api/video/douban?type=${s.type}&tag=${encodeURIComponent(s.tag)}&limit=18`,
      ),
    ),
  )

  douban.value = DOUBAN_SECTIONS.map((s, i) => ({
    title: s.title,
    items: settled[i].status === 'fulfilled' ? settled[i].value.list : [],
  })).filter((s) => s.items.length)
}

/** 豆瓣条目没有采集站的 vodId，只能拿片名去搜 */
function searchByName(name: string) {
  q.value = name
  search()
}

async function loadHome() {
  loading.value = true
  homeErr.value = ''
  try {
    const r = await api<{ sections: { title: string; items: VideoItem[] }[] }>('/api/video/home')
    sections.value = r.sections || []
  } catch (e) {
    homeErr.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function loadHistory() {
  try {
    const r = await api<{ items: ProgressItem[] }>('/api/video/progress?key=' + encodeURIComponent(userKey()))
    history.value = r.items || []
  } catch {
    history.value = []
  }
}

async function loadSites() {
  try {
    const r = await api<{ sites: { id: number; name: string }[] }>('/api/video/sites')
    siteList.value = r.sites || []
  } catch {
    siteList.value = []
  }
}

/** 不搜索也能找片：按采集站翻最新列表，全部站聚合时每页 60 条 */
async function openBrowse(site: 'all' | number = 'all', page = 1) {
  stage.value = 'browse'
  browseSite.value = site
  browsePage.value = page
  browseLoading.value = true
  browseErr.value = ''
  if (page === 1) browseItems.value = []
  try {
    const qs = 'page=' + page + (site === 'all' ? '' : '&site=' + site)
    const r = await api<{ items: VideoItem[]; hasNext: boolean }>('/api/video/browse?' + qs)
    browseItems.value = r.items || []
    browseHasNext.value = !!r.hasNext
  } catch (e) {
    browseErr.value = e instanceof Error ? e.message : '加载失败'
    browseItems.value = []
    browseHasNext.value = false
  } finally {
    browseLoading.value = false
  }
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function gotoBrowsePage(page: number) {
  openBrowse(browseSite.value, page)
}

/** 切站点时把筛选归位，避免带着上一站的年份看空列表 */
function pickBrowseSite(site: 'all' | number) {
  browseSort.value = 'default'
  browseYear.value = ''
  openBrowse(site, 1)
}

function clearBrowseFilters() {
  browseSort.value = 'default'
  browseYear.value = ''
}

async function search() {
  const kw = q.value.trim()
  if (!kw || searching.value) return
  searching.value = true
  stage.value = 'search'
  err.value = ''
  results.value = []
  searchDone.value = 0
  searchTotal.value = 0

  if (!siteList.value.length) await loadSites()
  const ids = siteList.value.map((s) => s.id)
  if (!ids.length) {
    searching.value = false
    err.value = '还没有启用任何采集站，去后台「视频源」里加几个'
    return
  }

  try {
    await aggregateSearch(kw, ids, (merged, done, total) => {
      results.value = merged
      searchDone.value = done
      searchTotal.value = total
      // 第一批回来就撤骨架屏：剩下的源在下面那行进度里补
      if (done >= 1) searching.value = false
    })
    if (!results.value.length) err.value = '没搜到，换个片名试试'
  } catch (e) {
    err.value = e instanceof Error ? e.message : '搜索失败'
  } finally {
    searching.value = false
  }
}

/** 已经拿到详情的全部源。播放源列表由它派生，所以后台补回来会自动上榜 */
let probed: { detail: VideoDetail; latency: number }[] = []

/** 当前源之外的都算备用，按耗时排序 */
function syncAlternatives() {
  alternatives.value = probed
    .filter((x) => x.detail.siteId !== detail.value?.siteId)
    .sort((a, b) => (srcSort.value === 'asc' ? a.latency - b.latency : b.latency - a.latency))
}

watch(srcSort, syncAlternatives)

/** 选集「更多」菜单：定位当前集 / 从第一集开播 */
async function locateCurrent() {
  epsMenu.value = false
  await nextTick()
  epList.value?.querySelector('.ep.on')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

function playFirst() {
  epsMenu.value = false
  if (detail.value?.episodes.length) play(0)
}

function playEpisode(i: number) {
  epsMenu.value = false
  play(i)
}

watch(sideTab, () => (epsMenu.value = false))

/**
 * 打开播放页。
 *
 * 不再等所有源到齐：11 个源全回来要十几秒，而用户点进来第一件事是想立刻看到选集。
 * 所以谁先回来谁先上屏，其余源在后台陆续补进播放源列表——先上屏的那个通常也就是
 * 响应最快的；只有在用户还没选集时遇到更快的，才换下来，避免打断已经在播的东西。
 */
async function openDetail(
  sources: { siteId: number; siteName: string; vodId: string }[],
  back: Stage = 'home',
) {
  stage.value = 'play'
  playBack.value = back === 'play' ? 'home' : back
  detail.value = null
  latency.value = 0
  epIndex.value = -1
  err.value = ''
  alternatives.value = []
  altsOpen.value = false
  introOpen.value = false
  epsMenu.value = false
  sideTab.value = 'eps'
  picking.value = true
  probing.value = true
  probed = []
  destroy()

  await Promise.allSettled(
    sources.map(async (s) => {
      const t0 = performance.now()
      try {
        const r = await api<{ detail: VideoDetail }>(
          `/api/video/detail?site=${s.siteId}&id=${encodeURIComponent(s.vodId)}`,
        )
        if (!r.detail?.episodes?.length) return

        const item = { detail: r.detail, latency: Math.round(performance.now() - t0) }
        probed.push(item)

        if (!detail.value || (epIndex.value === -1 && item.latency < latency.value)) {
          detail.value = item.detail
          latency.value = item.latency
          picking.value = false
          /** 首集解析要跨洋抓播放页，趁人还在看选集先解掉 */
          warm(0)
        }
        syncAlternatives()
      } catch {
        /* 单个源挂了不影响其余源继续补进来 */
      }
    }),
  )

  picking.value = false
  probing.value = false
  syncAlternatives()

  if (!detail.value) err.value = '这些源都取不到播放地址'
}

/** 手动换源：切过去，原来那个自动退回备用列表；正在看的那集能对上就接着播 */
function switchSource(i: number) {
  const alt = alternatives.value[i]
  if (!alt || !detail.value) return
  const at = currentTime()
  const keep = epIndex.value >= 0 && alt.detail.episodes.length > epIndex.value ? epIndex.value : -1
  detail.value = alt.detail
  latency.value = alt.latency
  syncAlternatives()
  destroy()
  if (keep < 0) {
    epIndex.value = -1
    return toast('新源没有你正在看的这一集，重新选一集', 'info')
  }
  play(keep, at, true)
}

/**
 * 直连和代理都被源站拒掉时，按顺序退到下一个还没试过的采集站，
 * 而不是把播放器留在黑屏上只弹一句错误。
 */
function giveUp(reason: string) {
  const next = alternatives.value.findIndex((a) => !isTried(a.detail.siteId))

  if (next === -1) {
    destroy()
    toast('这些源都放不了这一集（' + reason + '），换一集或回列表挑别的片子', 'err')
    return
  }

  toast('这个源放不了，正在换源…', 'info')
  /** 保住 epIndex：switchSource 会带着当前集和进度在新源上重开 */
  switchSource(next)
}

/** 站名匹配时去掉 emoji 和分隔符：采集站名常带前缀，旧记录里可能没带 */
const bareName = (s: string) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** 继续观看：按记录里的站点和片名重新拉详情，找到那一集，从上次的位置接着播 */
async function resume(it: ProgressItem) {
  const want = bareName(it.site_name)
  const site = siteList.value.find((s) => bareName(s.name) === want)
  if (!site) return toast('这个源已经不在了', 'err')

  await openDetail([{ siteId: site.id, siteName: site.name, vodId: it.video_id }])
  if (!detail.value) return

  const idx = detail.value.episodes.findIndex((e) => e.name === it.episode)
  if (idx < 0) return toast('没找到这一集，可能已经下架', 'err')

  await play(idx, it.position_sec)
}

async function clearHistory() {
  if (!(await confirmDialog({ title: '清除播放记录', text: '清除全部播放记录？', okText: '清除', danger: true }))) return
  try {
    await del('/api/video/progress?key=' + encodeURIComponent(userKey()))
    history.value = []
    toast('已清除', 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '清除失败', 'err')
  }
}

function backHome() {
  destroy()
  detail.value = null
  stage.value = 'home'
}

/** 从播放页返回：搜索来的回搜索页，浏览来的回浏览页，其余回首页 */
function backFromPlay() {
  destroy()
  detail.value = null
  stage.value = playBack.value === 'search' || playBack.value === 'browse' ? playBack.value : 'home'
}

/** 今日番剧时刻表。和视频分区各拉各的，不互相等 */
async function loadAnime() {
  try {
    const src = localStorage.getItem('moehub_anime_src') || 'bangumi'
    const d = await api<{ days: { weekday: number; items: AnimeItem[] }[] }>(
      '/api/extra/schedule?source=' + src,
    )
    const wd = ((new Date().getDay() + 6) % 7) + 1
    const today = (d.days || []).find((x) => x.weekday === wd)
    anime.value = today?.items ?? []
    animeLabel.value = WEEK[wd - 1]
  } catch {
    anime.value = []
  }
}

/**
 * 新番不在采集站的列表里，但采集站大概率有同一部：拿片名去聚合搜索，
 * 命中就进站内播放页。确实一部都没有才退回 Bangumi 条目页。
 */
async function openAnime(it: AnimeItem) {
  toast('在采集站里找这部…', 'info')
  try {
    if (!siteList.value.length) await loadSites()
    const found = await aggregateSearch(it.title, siteList.value.map((s) => s.id))
    const want = bareName(it.title)
    // 采集站是模糊匹配，搜「一觉醒来…」能返回「美少女战士」。只认对得上的，
    // 宁可退回 Bangumi 也别把不相干的片子当这部播。
    const hit =
      found.find((x) => bareName(x.name) === want) ||
      found.find((x) => {
        const g = bareName(x.name)
        return g.length > 3 && (g.startsWith(want) || want.startsWith(g))
      })

    if (!hit?.sources?.length) {
      toast('采集站里没有这部，打开 Bangumi 条目', 'err')
      if (it.url) window.open(it.url, '_blank', 'noopener')
      return
    }
    await openDetail(hit.sources)
  } catch (e) {
    toast(e instanceof Error ? e.message : '找播放源失败', 'err')
  }
}

function pct(it: ProgressItem) {
  return it.duration_sec ? Math.min(100, Math.round((it.position_sec / it.duration_sec) * 100)) : 0
}

function fmtPos(sec: number) {
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return m + ':' + String(s).padStart(2, '0')
}

// 影院模式借用沉浸外壳隐藏导航和头图；离开播放页或离开页面都要复位
watch(cinema, (on) => (immersive.value = on && stage.value === 'play'))
watch(stage, (s) => {
  if (s !== 'play') {
    cinema.value = false
    immersive.value = false
  }
})

// 当前集自动滚进可视区域，长集数列表不用手动找
watch(epIndex, async () => {
  await nextTick()
  epList.value?.querySelector('.ep.on')?.scrollIntoView({ block: 'nearest' })
})

onMounted(() => {
  loadHistory()
  loadSites()
  loadAnime()
  loadDouban()
  // 导航栏搜索框跳过来时带着 ?q=，直接进搜索结果
  const kw = new URLSearchParams(location.search).get('q')
  if (kw) {
    q.value = kw
    search()
  } else {
    loadHome()
  }
})

onBeforeUnmount(() => (immersive.value = false))
</script>

<template>
  <!-- ===== 首页 ===== -->
  <div v-if="stage === 'home'" class="v-home">
    <section class="v-search">
      <div class="v-search-head">
        <h1>视频</h1>
        <p>多个采集站聚合。播放优先直连，被拦才走代理。</p>
      </div>

      <form class="v-search-form" @submit.prevent="search">
        <Search class="size-4 icon" />
        <input v-model="q" class="inp !pl-9" placeholder="搜索片名…" maxlength="40" />
        <button class="btn" type="submit" :disabled="searching || !q.trim()">
          <Loader2 v-if="searching" class="size-4 animate-spin" />
          搜索
        </button>
      </form>

      <p v-if="!siteList.length" class="v-hint">还没有启用任何采集站</p>

      <div class="v-discover">
        <button class="btn btn-soft btn-sm" type="button" @click="pickBrowseSite('all')">
          <Compass class="size-4" />浏览全部视频
        </button>
        <span>不知道看什么？按采集站翻最新上架，不用搜片名。</span>
      </div>
    </section>

    <!-- 继续观看：横向紧凑条目，不占首屏 -->
    <section v-if="history.length" class="v-continue">
      <div class="v-row-head">
        <h2 class="h-sec"><History class="size-4" />继续观看</h2>
        <button class="btn btn-ghost btn-sm text-err" @click="clearHistory">
          <Trash2 class="size-3.5" />清除
        </button>
      </div>

      <div class="v-continue-list">
        <button v-for="(it, i) in history.slice(0, 6)" :key="i" class="hist" @click="resume(it)">
          <span class="hist-play"><Play class="size-3.5 fill-current" /></span>
          <span class="min-w-0 flex-1">
            <b class="hist-title">{{ it.title || it.video_id }}</b>
            <span class="hist-sub">{{ it.episode }} · 上次到 {{ fmtPos(it.position_sec) }}</span>
            <span class="meter"><i :style="{ width: pct(it) + '%' }"></i></span>
          </span>
          <span class="hist-pct">{{ pct(it) }}%</span>
        </button>
      </div>
    </section>

    <!-- 新番放送 -->
    <MediaRow v-if="anime.length" :title="`新番放送 · ${animeLabel}`">
      <MediaCard
        v-for="it in anime"
        :key="it.id"
        :title="it.title"
        :cover="it.cover"
        :score="it.score"
        @click="openAnime(it)"
      />
    </MediaRow>

    <div v-if="loading" class="space-y-4">
      <div class="skel h-8 w-40"></div>
      <div class="grid grid-cols-3 gap-4 sm:grid-cols-6">
        <div v-for="i in 6" :key="i" class="skel aspect-[2/3]"></div>
      </div>
    </div>
    <div v-else-if="homeErr" class="card empty">{{ homeErr }}</div>

    <!-- 采集站最新列表：首行「最近更新」带更多入口，去按站点浏览页 -->
    <MediaRow
      v-for="(sec, i) in sections"
      :key="sec.title"
      :title="sec.title"
      :more="i === 0"
      @more="pickBrowseSite('all')"
    >
      <MediaCard
        v-for="it in sec.items"
        :key="it.siteId + '-' + it.vodId"
        :title="it.name"
        :cover="it.pic"
        :sub="it.remarks || it.year || ''"
        :tag="it.siteName"
        @click="openDetail([{ siteId: it.siteId, siteName: it.siteName, vodId: it.vodId }], 'home')"
      />
    </MediaRow>

    <!-- 豆瓣榜单：点击拿片名去采集站搜 -->
    <MediaRow v-for="sec in douban" :key="sec.title" :title="sec.title">
      <MediaCard
        v-for="it in sec.items"
        :key="it.id"
        :title="it.title"
        :cover="it.poster ? '/api/video/douban/img?url=' + encodeURIComponent(it.poster) : ''"
        :score="it.rate"
        @click="searchByName(it.title)"
      />
    </MediaRow>
  </div>

  <!-- ===== 搜索结果 ===== -->
  <div v-else-if="stage === 'search'" class="v-search-page">
    <div class="v-topbar">
      <button class="btn btn-ghost btn-sm" @click="backHome"><ArrowLeft class="size-4" />返回</button>
      <form class="v-search-form flex-1" @submit.prevent="search">
        <Search class="size-4 icon" />
        <input v-model="q" class="inp !pl-9" placeholder="搜索片名…" maxlength="40" />
        <button class="btn" type="submit" :disabled="searching || !q.trim()">
          <Loader2 v-if="searching" class="size-4 animate-spin" />
          搜索
        </button>
      </form>
    </div>

    <p v-if="results.length" class="v-count">
      找到 {{ results.length }} 部
      <span v-if="searchDone < searchTotal" class="text-faint">· 还有 {{ searchTotal - searchDone }} 批源在返回</span>
    </p>

    <div v-if="searching" class="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
      <div v-for="i in 12" :key="i" class="skel aspect-[2/3]"></div>
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>
    <div v-else-if="!results.length" class="card empty">没有找到相关内容</div>
    <div v-else class="stagger grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4 lg:grid-cols-6">
      <MediaCard
        v-for="v in results"
        :key="v.name"
        :title="v.name"
        :cover="v.pic ?? ''"
        :sub="v.sources.length > 1 ? `${v.sources.length} 个源` : v.remarks ?? ''"
        :tag="v.sources.length > 1 ? `${v.sources.length} 源` : ''"
        @click="openDetail(v.sources, 'search')"
      />
    </div>
  </div>

  <!-- ===== 按站点浏览 ===== -->
  <div v-else-if="stage === 'browse'" class="v-browse">
    <div class="v-topbar">
      <button class="btn btn-ghost btn-sm" @click="backHome"><ArrowLeft class="size-4" />返回</button>
      <h1 class="v-title">浏览视频</h1>
      <span class="text-[12.5px] text-faint">第 {{ browsePage }} 页</span>
    </div>

    <BrowsePanel title="分类">
      <template #pills>
        <button class="chip" :class="{ on: browseSite === 'all' }" @click="pickBrowseSite('all')">全部站点</button>
        <button
          v-for="s in siteList"
          :key="s.id"
          class="chip"
          :class="{ on: browseSite === s.id }"
          @click="pickBrowseSite(s.id)"
        >
          {{ s.name }}
        </button>
      </template>

      <template #filters>
        <SelectMenu v-model="browseSort" :options="BROWSE_SORTS" />
        <SelectMenu v-if="browseYearOptions.length > 1" v-model="browseYear" :options="browseYearOptions" />
        <span class="text-[12.5px] text-faint">{{ filteredBrowseItems.length }} 部</span>
        <button
          v-if="browseSort !== 'default' || browseYear"
          class="btn btn-ghost btn-sm"
          @click="clearBrowseFilters"
        >
          清除筛选
        </button>
      </template>

      <div v-if="browseLoading" class="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
        <div v-for="i in 12" :key="i" class="skel aspect-[2/3]"></div>
      </div>
      <div v-else-if="browseErr" class="empty">{{ browseErr }}</div>
      <div v-else-if="!browseItems.length" class="empty">这个站点暂时没有可浏览的内容</div>
      <div v-else-if="!filteredBrowseItems.length" class="empty">当前筛选下没有内容</div>
      <div v-else class="stagger grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4 lg:grid-cols-6">
        <MediaCard
          v-for="it in filteredBrowseItems"
          :key="it.siteId + '-' + it.vodId"
          :title="it.name"
          :cover="it.pic"
          :sub="it.remarks || it.year || ''"
          :tag="it.siteName"
          @click="openDetail([{ siteId: it.siteId, siteName: it.siteName, vodId: it.vodId }], 'browse')"
        />
      </div>

      <PageNav
        v-if="!browseLoading && browseItems.length"
        :page="browsePage"
        :pages="0"
        :has-next="browseHasNext"
        @change="gotoBrowsePage"
      />
    </BrowsePanel>
  </div>

  <!-- ===== 播放工作区 ===== -->
  <div v-else class="v-work" :class="{ cinema }">
    <div class="v-topbar">
      <button class="btn btn-ghost btn-sm" @click="backFromPlay"><ArrowLeft class="size-4" />返回</button>
      <h1 class="v-title">{{ detail?.name || '加载中…' }}</h1>
      <span v-if="detail" class="chip">{{ detail.siteName }}</span>
      <span v-if="curEp" class="chip">{{ curEp.name }}</span>
      <button class="btn btn-ghost btn-sm ml-auto" @click="cinema = !cinema">
        <Tv class="size-4" />{{ cinema ? '退出影院' : '影院模式' }}
      </button>
      <button v-if="cinema" class="btn btn-soft btn-sm" @click="drawerOpen = true">播放源 / 选集</button>
    </div>

    <div v-if="err" class="card empty">{{ err }}</div>

    <div class="v-grid">
      <!-- 播放器列 -->
      <div class="v-main">
        <div class="player">
          <div ref="playerBox" class="aspect-video w-full"></div>
          <div v-if="!curEp" class="absolute inset-0 grid place-items-center text-[14px] text-faint">
            {{ picking ? '正在测速，挑最快的源…' : '选一集开始播放' }}
          </div>
        </div>

        <!-- 播放控制：直连/代理是播放方式，采集站才是播放源 -->
        <div class="v-controls">
          <span v-if="mode" class="v-mode" :class="mode">
            {{ mode === 'direct' ? '直连播放（不消耗本站额度）' : '经代理播放' }}
          </span>
          <span v-else class="v-mode idle">未播放</span>

          <div class="v-actions">
            <button class="btn btn-soft btn-sm" @click="copyLink('direct')"><Link2 class="size-4" />直链</button>
            <button class="btn btn-soft btn-sm" @click="copyLink('proxy')"><Link2 class="size-4" />代理链接</button>
            <button class="btn btn-ghost btn-sm" @click="togglePip"><PictureInPicture2 class="size-4" />小窗</button>
            <button class="btn btn-ghost btn-sm" @click="toggleFull"><Maximize2 class="size-4" />全屏</button>
          </div>
        </div>

        <section v-if="detail?.content" class="card v-intro">
          <h2 class="h-sec mb-3">简介</h2>
          <p :class="{ 'line-clamp-3': introLong && !introOpen }">{{ detail.content }}</p>
          <button v-if="introLong" class="v-more" @click="introOpen = !introOpen">
            {{ introOpen ? '收起' : '展开' }}
            <ChevronUp v-if="introOpen" class="size-3.5" />
            <ChevronDown v-else class="size-3.5" />
          </button>
        </section>
      </div>

      <!-- 右栏：选集 + 播放源（影院模式下收进抽屉） -->
      <aside class="v-side" :class="{ 'is-drawer': cinema, open: drawerOpen }">
        <div v-if="cinema" class="v-drawer-head">
          <b>播放源 / 选集</b>
          <button class="ico" aria-label="关闭" @click="drawerOpen = false"><X class="size-4" /></button>
        </div>

        <!-- 选集和换源合成一张卡：等宽页签 + 子行操作 + 按钮网格 -->
        <section class="card v-panel">
          <div class="v-tabs" role="tablist" aria-label="选集与换源">
            <button
              type="button"
              role="tab"
              :aria-selected="sideTab === 'eps'"
              :class="{ on: sideTab === 'eps' }"
              @click="sideTab = 'eps'"
            >
              选集
              <span class="v-tab-count">{{ detail?.episodes.length || 0 }}</span>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="sideTab === 'src'"
              :class="{ on: sideTab === 'src' }"
              @click="sideTab = 'src'"
            >
              换源
              <span class="v-tab-count">{{ alternatives.length + (detail ? 1 : 0) }}</span>
            </button>
          </div>

          <div v-show="sideTab === 'eps'">
            <div class="v-subbar">
              <span class="v-subinfo">
                <template v-if="detail">
                  共 {{ detail.episodes.length }} 集<template v-if="curEp"> · 当前 {{ curEp.name }}</template>
                </template>
                <template v-else>选集</template>
              </span>
              <div class="v-subactions">
                <button
                  class="v-ico"
                  type="button"
                  :aria-label="epsDesc ? '改为正序' : '改为倒序'"
                  :title="epsDesc ? '当前倒序，点击改正序' : '当前正序，点击改倒序'"
                  @click="epsDesc = !epsDesc"
                >
                  <ArrowUpDown class="size-4" />
                </button>
                <div class="v-menu-wrap">
                  <button
                    class="v-ico"
                    type="button"
                    aria-label="更多选集操作"
                    :aria-expanded="epsMenu"
                    @click="epsMenu = !epsMenu"
                  >
                    <MoreHorizontal class="size-4" />
                  </button>
                  <div v-if="epsMenu" class="v-menu">
                    <button type="button" :disabled="epIndex < 0" @click="locateCurrent">定位当前集</button>
                    <button type="button" :disabled="!detail?.episodes.length" @click="playFirst">从第一集播放</button>
                  </div>
                </div>
              </div>
            </div>

            <div v-if="!detail" class="skel h-40"></div>
            <div v-else-if="!detail.episodes.length" class="empty !py-8">没有播放地址</div>
            <div v-else ref="epList" v-oscroll class="v-eps">
              <button
                v-for="{ e, i } in epEntries"
                :key="i"
                class="ep"
                :class="{ on: i === epIndex }"
                :title="e.name"
                @click="playEpisode(i)"
              >
                {{ String(i + 1).padStart(2, '0') }}
              </button>
            </div>

            <p class="v-note">直连优先：源站允许跨域时浏览器直接请求，不经过服务器。被拦时才走代理。</p>
          </div>

          <div v-show="sideTab === 'src'">
            <div class="v-subbar">
              <span class="v-subinfo">
                <template v-if="detail">当前：{{ detail.siteName }} · {{ latency }} ms</template>
                <template v-else>播放源</template>
              </span>
              <div class="v-subactions">
                <button
                  class="v-ico"
                  type="button"
                  :aria-label="srcSort === 'asc' ? '按延迟从慢到快' : '按延迟从快到慢'"
                  :title="srcSort === 'asc' ? '当前：快→慢' : '当前：慢→快'"
                  @click="srcSort = srcSort === 'asc' ? 'desc' : 'asc'"
                >
                  <ArrowUpDown class="size-4" />
                </button>
                <button
                  class="v-ico"
                  type="button"
                  aria-label="展开备用源"
                  :aria-expanded="altsOpen"
                  :disabled="!alternatives.length"
                  @click="altsOpen = !altsOpen"
                >
                  <MoreHorizontal class="size-4" />
                </button>
              </div>
            </div>

            <div v-if="picking" class="flex items-center gap-2 py-2 text-[13.5px] text-faint">
              <Loader2 class="size-4 animate-spin" />正在测速，挑最快的源…
            </div>

            <template v-else-if="detail">
              <div class="src on">
                <span class="src-name">{{ detail.siteName }}</span>
                <span class="src-state">正在使用</span>
                <span class="src-ms">{{ latency }} ms</span>
              </div>

              <div v-if="altsOpen" v-oscroll class="v-alts">
                <button
                  v-for="(alt, i) in alternatives"
                  :key="i"
                  class="src"
                  @click="switchSource(i)"
                >
                  <span class="src-name">{{ alt.detail.siteName }}</span>
                  <span class="src-state">备用 · 点击切换</span>
                  <span class="src-ms">{{ alt.latency }} ms</span>
                </button>
              </div>

              <button
                v-if="alternatives.length"
                class="v-alts-toggle"
                :aria-expanded="altsOpen"
                @click="altsOpen = !altsOpen"
              >
                <ChevronUp v-if="altsOpen" class="size-4" />
                <ChevronDown v-else class="size-4" />
                {{ altsOpen ? '收起备用源' : '展开其余 ' + alternatives.length + ' 个备用源' }}
              </button>

              <p v-if="probing" class="v-note">其余源还在测速，回来一个补一个…</p>
              <p v-else-if="!alternatives.length" class="v-note">只有这一个源能用</p>
            </template>

            <div v-else class="empty !py-8">还没有可用的播放源</div>
          </div>
        </section>
      </aside>
    </div>

    <!-- 影院模式：右栏收成抽屉，点遮罩关闭 -->
    <div v-if="cinema && drawerOpen" class="v-mask" @click="drawerOpen = false"></div>
  </div>
</template>

<style scoped>
/* ---- 首页 ---- */
.v-home,
.v-search-page,
.v-browse {
  display: flex;
  flex-direction: column;
  gap: 28px;
}

.v-search {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.v-search-head h1 {
  font-size: clamp(22px, 2.4vw, 28px);
  font-weight: 800;
  letter-spacing: -0.01em;
}
.v-search-head p {
  margin-top: 4px;
  font-size: 13.5px;
  color: var(--color-text-muted);
}
.v-search-form {
  position: relative;
  display: flex;
  gap: 8px;
}
.v-search-form .icon {
  position: absolute;
  left: 12px;
  top: 50%;
  margin-top: -8px;
  color: var(--color-text-subtle);
}
.v-hint {
  font-size: 12.5px;
  color: var(--color-text-subtle);
}
.v-discover {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  font-size: 12.5px;
  color: var(--color-text-subtle);
}

/* 浏览页的站点筛选收进 BrowsePanel 的分类胶囊，这里不再单独铺一行 */

.v-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.v-continue-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 12px;
}
.hist {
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
.hist:hover {
  border-color: var(--primary-line);
}
.hist-play {
  display: grid;
  place-items: center;
  flex: none;
  width: 32px;
  height: 32px;
  border-radius: var(--r-full);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.hist-title {
  display: block;
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hist-sub {
  display: block;
  margin-top: 2px;
  font-size: 12.5px;
  color: var(--color-text-subtle);
}
.hist-pct {
  flex: none;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--color-text-muted);
}
.meter {
  display: block;
  margin-top: 8px;
  height: 4px;
  overflow: hidden;
  border-radius: 99px;
  background: var(--color-border);
}
.meter i {
  display: block;
  height: 100%;
  border-radius: 99px;
  background: var(--color-primary);
}

/* ---- 搜索结果 ---- */
.v-topbar {
  display: flex;
  align-items: center;
  gap: 12px;
}
.v-count {
  font-size: 13.5px;
  color: var(--color-text-muted);
}

/* ---- 播放工作区：播放器约 70%，选集和播放源约 30% ---- */
.v-work {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.v-title {
  overflow: hidden;
  font-size: 18px;
  font-weight: 800;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.v-grid {
  display: grid;
  grid-template-columns: minmax(0, 7fr) minmax(260px, 3fr);
  gap: 20px;
  /* 用 stretch 而不是 start：右栏要撑到和左栏一样高，播放源卡片才贴得住播放器下沿 */
  align-items: stretch;
}
.v-main {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 16px;
}
.v-side {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.player {
  position: relative;
  overflow: hidden;
  border-radius: var(--radius-panel-lg);
  /* 播放器背景固定纯深色，不跟亮色主题走 */
  background: #0b0d12;
}

.v-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.v-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.v-mode {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding-inline: 10px;
  border-radius: var(--radius-tag);
  font-size: 12.5px;
  font-weight: 600;
}
.v-mode.direct {
  background: var(--ok-soft);
  color: var(--ok);
}
.v-mode.proxy {
  background: var(--warn-soft);
  color: var(--warn);
}
.v-mode.idle {
  background: var(--color-surface-muted);
  color: var(--color-text-subtle);
}

.v-intro {
  padding: 20px 24px;
}
.v-intro p {
  font-size: 14px;
  line-height: 1.75;
  color: var(--color-text-muted);
}
.v-more {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-primary);
}

.v-panel {
  position: relative;
  padding: 18px 20px;
}
.v-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
}

/* 选集 / 换源页签：等宽平分，底部主色下划线 */
.v-tabs {
  display: flex;
  margin-bottom: 12px;
  border-bottom: 1px solid var(--color-border);
}
.v-tabs button {
  position: relative;
  display: inline-flex;
  flex: 1 1 0;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 4px 10px;
  margin-bottom: -1px;
  font-size: 14px;
  font-weight: 700;
  color: var(--color-text-subtle);
  transition: color var(--dur-fast) var(--ease-out);
}
.v-tabs button::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2px;
  border-radius: 2px;
  background: transparent;
  transition: background var(--dur-fast) var(--ease-out);
}
.v-tabs button:hover {
  color: var(--color-text-muted);
}
.v-tabs button.on {
  color: var(--color-primary);
}
.v-tabs button.on::after {
  background: var(--color-primary);
}
.v-tab-count {
  min-width: 20px;
  padding-inline: 5px;
  height: 18px;
  border-radius: 999px;
  background: var(--color-surface-muted);
  font-size: 11px;
  font-weight: 700;
  line-height: 18px;
  text-align: center;
  color: var(--color-text-subtle);
}
.v-tabs button.on .v-tab-count {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

/* 页签下的子行：左侧当前集/源信息，右侧排序与更多操作 */
.v-subbar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}
.v-subinfo {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  font-size: 12.5px;
  color: var(--color-text-subtle);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.v-subactions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
}
.v-ico {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: var(--radius-tag);
  color: var(--color-text-subtle);
  transition:
    background var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}
.v-ico:hover:not(:disabled) {
  background: var(--color-surface-muted);
  color: var(--color-text);
}
.v-ico:disabled {
  opacity: 0.4;
}
.v-menu-wrap {
  position: relative;
}
.v-menu {
  position: absolute;
  top: 32px;
  right: 0;
  z-index: 20;
  display: flex;
  min-width: 132px;
  flex-direction: column;
  padding: 4px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  background: var(--color-surface);
  box-shadow: var(--sh-2);
}
.v-menu button {
  padding: 8px 10px;
  border-radius: var(--radius-tag);
  font-size: 12.5px;
  font-weight: 600;
  text-align: left;
  color: var(--color-text-muted);
}
.v-menu button:hover:not(:disabled) {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.v-menu button:disabled {
  opacity: 0.4;
}
.v-note {
  margin-top: 12px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--color-text-subtle);
}

/* 选集：紧凑网格，长列表在面板内滚动，不无限拉长页面 */
.v-eps {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  max-height: 320px;
  overflow-y: auto;
}
.ep {
  height: 36px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-muted);
  transition:
    background var(--dur-fast) var(--ease-out),
    border-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}
.ep:hover {
  border-color: var(--primary-line);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.ep.on {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--on-primary);
}

/* 播放源：状态条目，最快源和备用源一眼能分开 */
.src {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-control);
  text-align: left;
  transition: border-color var(--dur-fast) var(--ease-out);
}
.src + .src {
  margin-top: 8px;
}
.src:hover {
  border-color: var(--primary-line);
}
.src.on {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}
.src-name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  font-size: 13.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.src.on .src-name {
  color: var(--color-primary-hover);
}
.src-state {
  flex: none;
  font-size: 12px;
  color: var(--color-text-subtle);
}
.src-ms {
  flex: none;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text-muted);
}

/* 展开的备用源在卡片内滚，不把右栏顶出去 */
.v-alts {
  max-height: 232px;
  margin-top: 8px;
  overflow-y: auto;
}
.v-alts-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  margin-top: 10px;
  padding: 8px;
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-control);
  font-size: 12.5px;
  color: var(--color-text-muted);
  transition:
    border-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}
.v-alts-toggle:hover {
  border-color: var(--primary-line);
  color: var(--color-primary);
}

/* ---- 影院模式 ---- */
.v-work.cinema {
  max-width: 1680px;
  margin-inline: auto;
  padding-inline: clamp(16px, 3vw, 36px);
}
/* 影院模式下右栏收进抽屉，播放器吃满整行 */
.v-work.cinema .v-grid {
  grid-template-columns: minmax(0, 1fr);
}
.v-drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 4px;
}
.v-side.is-drawer {
  position: fixed;
  top: 0;
  right: 0;
  z-index: 130;
  width: min(380px, 92vw);
  height: 100dvh;
  padding: 18px 16px 24px;
  overflow-y: auto;
  background: var(--color-page);
  border-left: 1px solid var(--color-border);
  transform: translateX(100%);
  transition: transform var(--dur-normal) var(--ease-out);
}
.v-side.is-drawer.open {
  transform: translateX(0);
}
.v-mask {
  position: fixed;
  inset: 0;
  z-index: 120;
  background: rgba(12, 14, 28, 0.45);
}

/* ---- 平板与手机 ---- */
@media (max-width: 1100px) {
  .v-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .v-eps {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}
@media (max-width: 640px) {
  .v-continue-list {
    grid-template-columns: minmax(0, 1fr);
  }
  .v-eps {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .v-topbar {
    flex-wrap: wrap;
  }
}
</style>
