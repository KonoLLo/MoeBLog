<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  History,
  Link2,
  Loader2,
  Maximize2,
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

type Stage = 'home' | 'search' | 'play'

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

const epList = ref<HTMLElement>()

const curEp = computed(() => detail.value?.episodes[epIndex.value] || null)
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

/** 当前源之外的都算备用，按耗时从快到慢 */
function syncAlternatives() {
  alternatives.value = probed
    .filter((x) => x.detail.siteId !== detail.value?.siteId)
    .sort((a, b) => a.latency - b.latency)
}

/**
 * 打开播放页。
 *
 * 不再等所有源到齐：11 个源全回来要十几秒，而用户点进来第一件事是想立刻看到选集。
 * 所以谁先回来谁先上屏，其余源在后台陆续补进播放源列表——先上屏的那个通常也就是
 * 响应最快的；只有在用户还没选集时遇到更快的，才换下来，避免打断已经在播的东西。
 */
async function openDetail(sources: { siteId: number; siteName: string; vodId: string }[]) {
  stage.value = 'play'
  detail.value = null
  latency.value = 0
  epIndex.value = -1
  err.value = ''
  alternatives.value = []
  altsOpen.value = false
  introOpen.value = false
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
        @click="openDetail(v.sources)"
      />
    </div>
  </div>

  <!-- ===== 播放工作区 ===== -->
  <div v-else class="v-work" :class="{ cinema }">
    <div class="v-topbar">
      <button class="btn btn-ghost btn-sm" @click="backHome"><ArrowLeft class="size-4" />返回</button>
      <h1 class="v-title">{{ detail?.name || '加载中…' }}</h1>
      <span v-if="detail" class="chip">{{ detail.siteName }}</span>
      <span v-if="curEp" class="chip">{{ curEp.name }}</span>
      <button class="btn btn-ghost btn-sm ml-auto" @click="cinema = !cinema">
        <Tv class="size-4" />{{ cinema ? '退出影院' : '影院模式' }}
      </button>
      <button v-if="cinema" class="btn btn-soft btn-sm" @click="drawerOpen = true">选集 / 播放源</button>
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
          <b>选集 / 播放源</b>
          <button class="ico" aria-label="关闭" @click="drawerOpen = false"><X class="size-4" /></button>
        </div>

        <section class="card v-panel">
          <div class="v-panel-head">
            <h2 class="h-sec">选集</h2>
            <span class="text-[12.5px] text-faint">{{ detail?.episodes.length || 0 }} 集</span>
          </div>

          <div v-if="!detail" class="skel h-40"></div>
          <div v-else-if="!detail.episodes.length" class="empty !py-8">没有播放地址</div>
          <div v-else ref="epList" class="v-eps">
            <button
              v-for="(e, i) in detail.episodes"
              :key="i"
              class="ep"
              :class="{ on: i === epIndex }"
              :title="e.name"
              @click="play(i)"
            >
              {{ String(i + 1).padStart(2, '0') }}
            </button>
          </div>

          <p class="v-note">直连优先：源站允许跨域时浏览器直接请求，不经过服务器。被拦时才走代理。</p>
        </section>

        <!-- 播放源：进来时并发测速挑最快的，其余默认折起来，卡片贴住右栏底部 -->
        <section v-if="picking || detail" class="card v-panel v-src">
          <div class="v-panel-head">
            <h2 class="h-sec">播放源</h2>
            <span v-if="detail" class="text-[12.5px] text-faint">{{ alternatives.length + 1 }} 个可用</span>
          </div>

          <div v-if="picking" class="flex items-center gap-2 text-[13.5px] text-faint">
            <Loader2 class="size-4 animate-spin" />正在测速，挑最快的源…
          </div>

          <template v-else-if="detail">
            <div class="src on">
              <span class="src-name">{{ detail.siteName }}</span>
              <span class="src-state">正在使用</span>
              <span class="src-ms">{{ latency }} ms</span>
            </div>

            <div v-if="altsOpen" class="v-alts">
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
.v-search-page {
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
  padding: 18px 20px;
}
.v-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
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
  scrollbar-width: thin;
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

/* 播放源卡片贴右栏底部，下沿与左栏播放器按钮行齐平（依赖 .v-grid 的 stretch） */
.v-src {
  margin-top: auto;
}
/* 抽屉是满高 fixed 容器，贴底只会让选集和播放源之间空出一大段 */
.v-side.is-drawer .v-src {
  margin-top: 0;
}
/* 展开的备用源在卡片内滚，不把右栏顶出去 */
.v-alts {
  max-height: 232px;
  margin-top: 8px;
  overflow-y: auto;
  scrollbar-width: thin;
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
