<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  ArrowLeft,
  History,
  Link2,
  Loader2,
  Maximize2,
  PictureInPicture2,
  Search,
  Trash2,
  Tv,
} from 'lucide-vue-next'
import { api, del, post } from '@/lib/api'
import { toast } from '@/lib/toast'
import MediaCard from '@/components/MediaCard.vue'
import MediaRow from '@/components/MediaRow.vue'

/** 搜索结果：同一个片子在多个采集站上的入口，由后端按片名聚合 */
interface GroupedVideo {
  name: string
  pic: string | null
  remarks: string | null
  year: string | null
  category: string | null
  sources: { siteId: number; siteName: string; vodId: string }[]
}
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
interface SiteStatus {
  site: string
  ok: boolean
  count: number
  error?: string
}
interface Episode {
  name: string
  direct: string
  proxy: string
}
interface Detail {
  name: string
  vodId: string
  siteId: number
  siteName: string
  srcName: string
  category: string
  year: string
  content: string
  episodes: Episode[]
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

const sections = ref<{ title: string; items: VideoItem[] }[]>([])
const sites = ref<SiteStatus[]>([])
// 二十几个源全铺开会占三四行，默认只列前 8 个
const showAllSites = ref(false)
const shownSites = computed(() => (showAllSites.value ? sites.value : sites.value.slice(0, 8)))
/** 采集站的 id 和名字。播放记录里只有站名，续播要靠它换回 siteId */
const siteList = ref<{ id: number; name: string }[]>([])
const results = ref<GroupedVideo[]>([])
const history = ref<ProgressItem[]>([])
const anime = ref<AnimeItem[]>([])
const animeLabel = ref('')

const detail = ref<Detail | null>(null)
const epIndex = ref(-1)
const mode = ref('')
/** 备选源：同一时间只放最快的那个，其余留在这里 */
const alternatives = ref<{ detail: Detail; latency: number }[]>([])
/** 当前这个源的响应耗时，毫秒 */
const latency = ref(0)
const picking = ref(false)
const playerBox = ref<HTMLDivElement>()

let art: any = null
let hls: any = null
let reportTimer: number | undefined

const curEp = computed(() => detail.value?.episodes[epIndex.value] || null)

function userKey() {
  let k = localStorage.getItem('moehub_uk')
  if (!k) {
    k = crypto.randomUUID()
    localStorage.setItem('moehub_uk', k)
  }
  return k
}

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
  err.value = ''
  try {
    const r = await api<{ sections: { title: string; items: VideoItem[] }[]; sites: SiteStatus[] }>('/api/video/home')
    sections.value = r.sections || []
    sites.value = r.sites || []
  } catch (e) {
    err.value = e instanceof Error ? e.message : '加载失败'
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
  try {
    const r = await api<{ results: GroupedVideo[]; sites: SiteStatus[] }>(
      '/api/video/search?q=' + encodeURIComponent(kw),
    )
    results.value = r.results || []
    sites.value = r.sites || []
  } catch (e) {
    err.value = e instanceof Error ? e.message : '搜索失败'
    results.value = []
  } finally {
    searching.value = false
  }
}

/**
 * 打开播放页。同一个片子有多个源时并发拉取，按响应耗时挑最快的那个，
 * 剩下的留在「换源」里备选。
 */
async function openDetail(sources: { siteId: number; siteName: string; vodId: string }[]) {
  stage.value = 'play'
  detail.value = null
  epIndex.value = -1
  err.value = ''
  alternatives.value = []
  picking.value = true
  destroyPlayer()

  const settled = await Promise.allSettled(
    sources.map(async (s) => {
      const t0 = performance.now()
      const r = await api<{ detail: Detail }>(
        `/api/video/detail?site=${s.siteId}&id=${encodeURIComponent(s.vodId)}`,
      )
      return { detail: r.detail, latency: Math.round(performance.now() - t0) }
    }),
  )

  const ok = settled
    .filter((r): r is PromiseFulfilledResult<{ detail: Detail; latency: number }> => r.status === 'fulfilled')
    .filter((r) => r.value.detail.episodes.length)
    .sort((a, b) => a.value.latency - b.value.latency)

  picking.value = false

  if (!ok.length) {
    err.value = '这些源都取不到播放地址'
    return
  }

  detail.value = ok[0].value.detail
  latency.value = ok[0].value.latency
  alternatives.value = ok.slice(1).map((r) => ({ detail: r.value.detail, latency: r.value.latency }))
}

/** 手动换源：把当前源和选中的那个对调 */
function switchSource(i: number) {
  const alt = alternatives.value[i]
  if (!alt || !detail.value) return
  alternatives.value[i] = { detail: detail.value, latency: latency.value }
  detail.value = alt.detail
  latency.value = alt.latency
  epIndex.value = -1
  destroyPlayer()
}

function destroyPlayer() {
  clearInterval(reportTimer)
  reportTimer = undefined
  try {
    hls?.destroy()
  } catch {
    /* 已销毁 */
  }
  hls = null
  try {
    art?.destroy()
  } catch {
    /* 已销毁 */
  }
  art = null
}

async function play(i: number, startAt = 0) {
  const raw = detail.value?.episodes[i]
  if (!raw || !playerBox.value) return
  epIndex.value = i
  mode.value = ''
  destroyPlayer()

  /**
   * 有些采集站给的是 /play/xxx、/share/xxx 这种播放页，真实 m3u8 写在页面里。
   * 放在这里解而不是 detail 里解：一部剧几十集，只有点到的那集需要多一次请求。
   */
  let ep = raw
  if (!/\.(m3u8|mp4|webm|flv|ts|m4v)(\?|$)/i.test(String(raw.direct).split('#')[0])) {
    try {
      const r = await api<{ direct: string; proxy: string }>(
        '/api/video/resolve?site=' + detail.value!.siteId + '&url=' + encodeURIComponent(raw.direct),
      )
      ep = { ...raw, direct: r.direct, proxy: r.proxy }
    } catch {
      /* 解不出来就拿原地址试，后面的直连→代理兜底会接手 */
    }
  }

  // 播放器体积大，只在真正播放时加载
  const [{ default: Artplayer }, { default: Hls }] = await Promise.all([
    import('artplayer'),
    import('hls.js'),
  ])

  /**
   * 苹果 CMS 给的不止 m3u8，还有 mp4 和浏览器根本放不了的 flv/rmvb。
   * 原来 type 写死 m3u8，mp4 会被 hls.js 当播放列表解析，必然失败。
   * 格式按直链地址判断——代理地址是没有后缀的签名路径，不能拿它猜。
   */
  const fmt = (() => {
    const p = String(ep.direct || '').split('?')[0].toLowerCase()
    if (p.endsWith('.m3u8')) return 'm3u8'
    if (/\.(mp4|webm|mov|m4v|ogg)$/.test(p)) return 'video'
    return 'unknown'
  })()

  if (fmt === 'unknown') {
    toast('这个源的视频格式浏览器放不了，换一个播放源', 'err')
    return
  }

  const build = (src: string, kind: 'direct' | 'proxy') => {
    const player = new Artplayer({
      container: playerBox.value!,
      url: src,
      type: fmt,
      autoplay: false,
      theme: getComputedStyle(document.documentElement).getPropertyValue('--primary').trim() || '#7c6cf0',
      setting: true,
      playbackRate: true,
      pip: true,
      screenshot: true,
      fullscreen: true,
      fullscreenWeb: true,
      miniProgressBar: true,
      playsInline: true,
      airplay: true,
      customType: {
        m3u8: (video: HTMLVideoElement, url: string) => {
          if (!Hls.isSupported()) {
            video.src = url
            return
          }
          const instance = new Hls({ enableWorker: true })
          instance.loadSource(url)
          instance.attachMedia(video)
          hls = instance
          instance.on(Hls.Events.ERROR, (_: unknown, data: any) => {
            if (!data.fatal) return
            if (kind === 'direct') {
              // 直连被拦，自动切到代理
              instance.destroy()
              player.destroy()
              build(ep.proxy, 'proxy')
            } else {
              toast('播放失败：' + (data.details || '未知错误'), 'err')
            }
          })
        },
      },
    })

    player.on('ready', () => (mode.value = kind))

    // mp4 直连被源站按 Referer 拦掉时不会触发 hls 事件，只能听 video 的 error
    if (fmt === 'video' && kind === 'direct') {
      player.on('video:error', () => {
        player.destroy()
        build(ep.proxy, 'proxy')
      })
    }
    art = player
    return player
  }

  // 直连优先：源站允许跨域时浏览器直接请求，不经过本站服务器
  const player = build(ep.direct, 'direct')
  const video = player.video as HTMLVideoElement

  // 续播：等元数据加载完再跳，不然 currentTime 会被重置
  if (startAt > 0) {
    video.addEventListener('loadedmetadata', () => (video.currentTime = startAt), { once: true })
  }

  const report = () => {
    if (!video.duration || !detail.value) return
    post('/api/video/progress', {
      key: userKey(),
      siteName: detail.value.siteName,
      videoId: detail.value.vodId,
      title: detail.value.name,
      episode: ep.name,
      position: Math.floor(video.currentTime),
      duration: Math.floor(video.duration),
    }).catch(() => {})
  }

  reportTimer = window.setInterval(report, 10_000)
  player.on('pause', report)
}

function copyLink(kind: 'direct' | 'proxy') {
  const ep = curEp.value
  if (!ep) return toast('先选一集')
  const text = kind === 'direct' ? ep.direct : location.origin + ep.proxy
  navigator.clipboard?.writeText(text)
  toast(kind === 'direct' ? '直链已复制' : '代理链接已复制', 'ok')
}

function togglePip() {
  if (document.pictureInPictureElement) document.exitPictureInPicture()
  else (art?.video as HTMLVideoElement | undefined)?.requestPictureInPicture?.().catch(() => toast('这个浏览器不支持画中画'))
}

function toggleFull() {
  const el = playerBox.value?.parentElement
  if (document.fullscreenElement) document.exitFullscreen()
  else el?.requestFullscreen?.()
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
  if (!confirm('清除全部播放记录？')) return
  try {
    await del('/api/video/progress?key=' + encodeURIComponent(userKey()))
    history.value = []
    toast('已清除', 'ok')
  } catch (e) {
    toast(e instanceof Error ? e.message : '清除失败', 'err')
  }
}

function backHome() {
  destroyPlayer()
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
    const r = await api<{ results: GroupedVideo[] }>('/api/video/search?q=' + encodeURIComponent(it.title))
    const want = bareName(it.title)
    // 采集站是模糊匹配，搜「一觉醒来…」能返回「美少女战士」。只认对得上的，
    // 宁可退回 Bangumi 也别把不相干的片子当这部播。
    const hit =
      r.results.find((x) => bareName(x.name) === want) ||
      r.results.find((x) => {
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

onBeforeUnmount(destroyPlayer)
</script>

<template>
  <!-- ===== 首页 ===== -->
  <div v-if="stage === 'home'" class="space-y-6">
    <section class="card p-4 sm:p-6">
      <h1 class="text-[19px] font-extrabold sm:text-[21px]">视频</h1>
      <p class="mt-1 hidden text-[13.5px] text-dim sm:block">多个采集站聚合。播放优先直连，被拦才走代理。</p>

      <form class="mt-3 flex gap-2 sm:mt-4" @submit.prevent="search">
        <input v-model="q" class="inp" placeholder="搜索片名…" maxlength="40" />
        <button class="btn" type="submit" :disabled="searching || !q.trim()">
          <Loader2 v-if="searching" class="size-4 animate-spin" />
          <Search v-else class="size-4" />
          搜索
        </button>
      </form>

      <div class="mt-3.5 flex flex-wrap items-center gap-1.5">
        <template v-if="sites.length">
          <span class="text-[12.5px] text-faint">来源：</span>
          <span v-for="s in shownSites" :key="s.site" class="chip" :class="s.ok ? 'text-ok' : 'text-warn'" :title="s.error || ''">
            {{ bareName(s.site) || s.site }} · {{ s.ok ? `${s.count} 条` : '不可用' }}
          </span>
          <button v-if="sites.length > 8" class="chip cursor-pointer" @click="showAllSites = !showAllSites">
            {{ showAllSites ? '收起' : `还有 ${sites.length - 8} 个` }}
          </button>
        </template>
        <span v-else class="text-[12.5px] text-faint">还没有启用任何采集站</span>
      </div>
    </section>

    <!-- 继续观看：放最上面，点一下从上次的位置接着播 -->
    <section v-if="history.length" class="card p-6">
      <div class="mb-4 flex items-center justify-between gap-2">
        <h2 class="h-sec"><History class="size-4" />继续观看</h2>
        <button class="btn btn-ghost btn-sm text-err" @click="clearHistory">
          <Trash2 class="size-3.5" />清除
        </button>
      </div>
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <button v-for="(it, i) in history.slice(0, 6)" :key="i" class="hist text-left" @click="resume(it)">
          <div class="min-w-0 flex-1">
            <b class="block truncate text-[14px]">{{ it.title || it.video_id }}</b>
            <span class="block truncate text-[12.5px] text-faint">
              {{ it.episode }} · {{ it.duration_sec ? Math.round((it.position_sec / it.duration_sec) * 100) : 0 }}%
            </span>
            <div class="meter"><i :style="{ width: (it.duration_sec ? Math.round((it.position_sec / it.duration_sec) * 100) : 0) + '%' }"></i></div>
          </div>
        </button>
      </div>
    </section>

    <!-- 新番放送 -->
    <MediaRow v-if="anime.length" title="新番放送">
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
    <div v-else-if="err" class="card empty">{{ err }}</div>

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
  <div v-else-if="stage === 'search'" class="space-y-5">
    <div class="flex items-center gap-3">
      <button class="btn btn-ghost btn-sm" @click="backHome"><ArrowLeft class="size-4" />返回</button>
      <form class="flex flex-1 gap-2" @submit.prevent="search">
        <input v-model="q" class="inp" placeholder="搜索片名…" maxlength="40" />
        <button class="btn" type="submit" :disabled="searching">搜索</button>
      </form>
    </div>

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

  <!-- ===== 播放 ===== -->
  <div v-else class="space-y-5">
    <div class="flex items-center gap-3">
      <button class="btn btn-ghost btn-sm" @click="backHome"><ArrowLeft class="size-4" />返回</button>
      <h1 class="truncate text-[18px] font-extrabold">{{ detail?.name || '加载中…' }}</h1>
      <span v-if="detail" class="chip">{{ detail.siteName }}</span>
      <span v-if="curEp" class="chip">{{ curEp.name }}</span>
      <span v-if="mode" class="chip" :class="mode === 'direct' ? 'text-ok' : 'text-warn'">
        <Tv class="size-3" />{{ mode === 'direct' ? '直连播放（不消耗本站额度）' : '经代理播放' }}
      </span>
    </div>

    <div v-if="err" class="card empty">{{ err }}</div>

    <div class="grid grid-cols-1 gap-5 lg:grid-cols-12">
      <div class="space-y-4 lg:col-span-8">
        <div class="player">
          <div ref="playerBox" class="aspect-video w-full"></div>
          <div v-if="!curEp" class="absolute inset-0 grid place-items-center text-[14px] text-faint">
            选一集开始播放
          </div>
        </div>

        <div class="card flex flex-wrap items-center gap-2 p-4">
          <button class="btn btn-soft btn-sm" @click="copyLink('direct')"><Link2 class="size-4" />直链</button>
          <button class="btn btn-soft btn-sm" @click="copyLink('proxy')"><Link2 class="size-4" />代理链接</button>
          <button class="btn btn-ghost btn-sm" @click="togglePip"><PictureInPicture2 class="size-4" />小窗</button>
          <button class="btn btn-ghost btn-sm" @click="toggleFull"><Maximize2 class="size-4" />全屏</button>
        </div>

        <section v-if="detail?.content" class="card p-6">
          <h2 class="h-sec mb-3">简介</h2>
          <p class="text-[14px] leading-relaxed text-dim">{{ detail.content }}</p>
        </section>
      </div>

      <aside class="lg:col-span-4">
        <section class="card mb-4 p-5">
          <div class="mb-3 flex items-center justify-between">
            <h2 class="h-sec">选集</h2>
            <span class="text-[12.5px] text-faint">{{ detail?.episodes.length || 0 }} 集</span>
          </div>

          <div v-if="!detail" class="skel h-40"></div>
          <div v-else-if="!detail.episodes.length" class="empty !py-8">没有播放地址</div>
          <div v-else class="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-3">
            <button
              v-for="(e, i) in detail.episodes"
              :key="i"
              class="h-10 truncate rounded-[var(--r-s)] border text-[13.5px] font-semibold transition-all"
              :class="
                i === epIndex
                  ? 'border-primary bg-primary text-on-primary shadow-1'
                  : 'border-line text-dim hover:border-primary-line hover:bg-primary-soft hover:text-primary-deep'
              "
              :title="e.name"
              @click="play(i)"
            >
              {{ String(i + 1).padStart(2, '0') }}
            </button>
          </div>

          <p class="mt-4 text-[12px] leading-relaxed text-faint">
            直连优先：源站允许跨域时浏览器直接请求，不经过服务器。被拦时才走代理。
          </p>
        </section>

        <!-- 播放源：进来时并发测速挑最快的，其余留在这里备选 -->
        <section v-if="picking || detail" class="card p-5">
          <div class="mb-3 flex items-center justify-between">
            <h2 class="h-sec">播放源</h2>
            <span v-if="detail" class="text-[12.5px] text-faint">{{ alternatives.length + 1 }} 个可用</span>
          </div>

          <div v-if="picking" class="flex items-center gap-2 text-[13.5px] text-faint">
            <Loader2 class="size-4 animate-spin" />正在测速，挑最快的源…
          </div>

          <template v-else-if="detail">
            <div class="mb-2 rounded-[var(--r-s)] border border-primary bg-primary-soft px-3 py-2">
              <div class="flex items-center justify-between gap-2">
                <span class="truncate text-[13.5px] font-bold text-primary-deep">{{ detail.siteName }}</span>
                <span class="shrink-0 text-[12px] font-semibold text-primary">{{ latency }} ms</span>
              </div>
            </div>

            <div v-if="alternatives.length" class="space-y-1">
              <button
                v-for="(alt, i) in alternatives"
                :key="i"
                class="flex w-full items-center justify-between gap-2 rounded-[var(--r-s)] border border-line px-3 py-2 text-left transition-colors hover:border-primary-line hover:bg-primary-soft"
                @click="switchSource(i)"
              >
                <span class="truncate text-[13.5px] font-semibold text-dim">{{ alt.detail.siteName }}</span>
                <span class="shrink-0 text-[12px] text-faint">{{ alt.latency }} ms</span>
              </button>
            </div>
            <p v-else class="text-[12px] text-faint">只有这一个源能用</p>
          </template>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.player {
  position: relative;
  overflow: hidden;
  border-radius: var(--r-l);
  background: #0b0d12;
  box-shadow: var(--sh-2);
}

.hist {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border-radius: var(--r);
  border: 1px solid var(--line);
  background: var(--surface-2);
}

.meter {
  margin-top: 7px;
  height: 5px;
  overflow: hidden;
  border-radius: 99px;
  background: var(--line);
}
.meter i {
  display: block;
  height: 100%;
  border-radius: 99px;
  background: linear-gradient(90deg, var(--primary), var(--accent));
}
</style>
