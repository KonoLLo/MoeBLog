<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  Captions,
  CaptionsOff,
  ListMusic,
  Loader2,
  Music,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-vue-next'
import { loadSiteConfig, type SiteConfig } from '@/lib/siteConfig'
import { waitForTavernPreload } from '@/lib/postLoad'
import { prefs } from '@/lib/prefs'
import { toast } from '@/lib/toast'

/**
 * 侧栏音乐卡：照抄 Ethereal 的 firefly 播放器写法——自己拉 Meting 接口、
 * 自己放 <audio>、自己解析 LRC，不引 APlayer。
 * 好处是皮肤完全由本项目的 token 控制，不用和第三方深层选择器抢权重。
 */

interface Song {
  name: string
  artist: string
  url: string
  pic: string
  lrc: string
}
interface LrcLine {
  time: number
  text: string
}

const DEFAULT_API = 'https://api.i-meto.com/meting/api?server=:server&type=:type&id=:id&r=:r'
/** 自定义音源每行一首：歌名|歌手|音频地址|封面（可选）|歌词地址或正文（可选） */
const TRACK_SEP = /[|｜]/
const MODES = ['list', 'one', 'random'] as const
type Mode = (typeof MODES)[number]
const MODE_LABEL: Record<Mode, string> = { list: '列表循环', one: '单曲循环', random: '随机播放' }

const configured = ref(true)
const loading = ref(false)
const errText = ref('')
const autoplay = ref(false)

const songName = ref('音乐')
const songArtist = ref('未播放')
const cover = ref('')
const coverShown = ref(false)
const cur = ref(0)
const dur = ref(0)
const playing = ref(false)

/**
 * 播放时从封面附近升起的小音符。纯内联 SVG，绝对定位，
 * 不占任何文档流，关掉「特效」或暂停就整个不渲染。
 */
const NOTES = [
  { style: { left: '44px', top: '18px', width: '15px', height: '15px', animationDuration: '3.4s', animationDelay: '0s' } },
  { style: { left: '58px', top: '26px', width: '11px', height: '11px', animationDuration: '4.1s', animationDelay: '-1.3s' } },
  { style: { left: '36px', top: '30px', width: '9px', height: '9px', animationDuration: '4.8s', animationDelay: '-2.6s' } },
]
const NOTE_PATH = 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z'
const mode = ref<Mode>('list')
const vol = ref(0.7)
const muted = ref(false)
const list = ref<Song[]>([])
const lrc = ref<LrcLine[]>([])
const lrcIdx = ref(-1)
const drawer = ref<'' | 'lrc' | 'list'>('')

const audio = ref<HTMLAudioElement>()
const box = ref<HTMLElement>()
const lrcBox = ref<HTMLElement>()

let unmounted = false
let started = false
let lrcLoadedIdx = -1
let io: IntersectionObserver | undefined
let fallbackTimer = 0

const progress = computed(() => (dur.value > 0 ? cur.value / dur.value : 0))
const volPct = computed(() => (muted.value ? 0 : vol.value * 100))
const curText = computed(() => fmt(cur.value))
const durText = computed(() => fmt(dur.value))
/** 进度条滑块只在 hover 时弹出，位置跟着进度走 */
const thumbStyle = computed(() => ({
  /**
   * 圆点是绝对定位在 h-1(4px) 的轨道里、top:50%，只平移 X 的话
   * 整个点会挂在轨道下沿 12px 处，看着像掉出进度条了。Y 必须一起回中。
   */
  left: progress.value * 100 + '%',
  transform: 'translate(-50%, -50%)',
}))

function fmt(s: number) {
  if (!s || Number.isNaN(s)) return '0:00'
  const m = Math.floor(s / 60)
  const r = Math.floor(s % 60)
  return m + ':' + (r < 10 ? '0' : '') + r
}

/** 同一行可能有多个时间标签，逐个展开成独立行 */
function parseLrc(raw: string): LrcLine[] {
  if (!raw) return []
  const out: LrcLine[] = []
  const re = /\[(\d{2}):(\d{2})\.(\d{2,3})\]/g
  for (const line of raw.split('\n')) {
    const marks = [...line.matchAll(re)]
    if (!marks.length) continue
    const text = line.replace(re, '').trim()
    if (!text) continue
    for (const mk of marks) {
      const ms = Number.parseInt(mk[3], 10)
      out.push({
        time: Number.parseInt(mk[1], 10) * 60 + Number.parseInt(mk[2], 10) + ms / (mk[3].length === 3 ? 1000 : 100),
        text,
      })
    }
  }
  return out.sort((a, b) => a.time - b.time)
}

const ok = (u: unknown) => typeof u === 'string' && u.length > 0

/**
 * 后台填的固定音源。支持两种写法：JSON 数组（和 Meting 返回同构），
 * 或每行 `歌名|歌手|音频地址|封面|歌词`。固定音源不经过第三方接口，
 * 音频直连地址稳定时优先用它，Meting 只作为兜底。
 */
function parseTracks(raw?: string): Song[] {
  const text = String(raw || '').trim()
  if (!text) return []

  if (text.startsWith('[')) {
    try {
      const arr = JSON.parse(text)
      if (!Array.isArray(arr)) return []
      return arr
        .map((x: any) => ({
          name: String(x?.name || x?.title || '未知歌曲'),
          artist: String(x?.artist || x?.author || '未知'),
          url: String(x?.url || ''),
          pic: String(x?.pic || x?.cover || ''),
          lrc: String(x?.lrc || ''),
        }))
        .filter((x) => ok(x.url))
    } catch {
      return []
    }
  }

  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const [name, artist, url, pic, lrc] = line.split(TRACK_SEP).map((x) => x.trim())
      return { name: name || '未知歌曲', artist: artist || '未知', url: url || '', pic: pic || '', lrc: lrc || '' }
    })
    .filter((x) => ok(x.url))
}

async function fetchPlaylist(cfg: SiteConfig) {
  const tpl = cfg.music_api || DEFAULT_API
  const url = tpl
    .replace(':server', encodeURIComponent(cfg.music_server || 'netease'))
    .replace(':type', encodeURIComponent(cfg.music_type || 'playlist'))
    .replace(':id', encodeURIComponent(cfg.music_id || ''))
    .replace(':r', String(Math.random()))
  const res = await fetch(url + (url.includes('?') ? '&' : '?') + '_t=' + Date.now())
  if (!res.ok) throw new Error('HTTP ' + res.status)
  const data = await res.json()
  if (!Array.isArray(data)) return []
  return data
    .map((x: any) => ({
      name: x.title || x.name || 'Unknown',
      artist: x.author || x.artist || 'Unknown',
      url: x.url,
      pic: x.pic || x.cover || '',
      lrc: x.lrc || '',
    }))
    .filter((x: Song) => ok(x.url))
}

async function loadLrc(s: Song, index: number) {
  lrcLoadedIdx = index
  lrc.value = []
  lrcIdx.value = -1
  if (!ok(s.lrc)) return
  // 接口偶尔直接回传歌词正文，偶尔回传一个 .lrc 地址，两种都吃
  const isUrl = /^(https?:)?\/\//.test(s.lrc) || s.lrc.startsWith('/') || /\.(lrc|txt)(\?|#|$)/i.test(s.lrc)
  if (!isUrl) {
    lrc.value = parseLrc(s.lrc)
    return
  }
  try {
    const res = await fetch(s.lrc)
    lrc.value = parseLrc(await res.text())
  } catch {
    lrc.value = []
  }
}

/** 歌词行居中：滚动位置按当前行算，用户手动滚过就先让位 3 秒 */
let userScrolling = false
let scrollTimer = 0
function markLrc(t: number) {
  let lo = 0
  let hi = lrc.value.length - 1
  let hit = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lrc.value[mid].time <= t) {
      hit = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  if (hit === lrcIdx.value) return
  lrcIdx.value = hit
  if (hit < 0 || userScrolling || !lrcBox.value) return
  const el = lrcBox.value.querySelector<HTMLElement>(`[data-i="${hit}"]`)
  if (el) {
    lrcBox.value.scrollTo({
      top: el.offsetTop - lrcBox.value.clientHeight / 2 + el.offsetHeight / 2,
      behavior: 'smooth',
    })
  }
}

function show(idx: number, autoplay: boolean, loadMedia = true) {
  const s = list.value[idx]
  if (!s) return
  cur.value = idx
  songName.value = s.name
  songArtist.value = s.artist
  cover.value = ok(s.pic) ? s.pic : ''
  coverShown.value = false
  errText.value = ''
  dur.value = 0
  if (loadMedia) {
    if (audio.value) {
      audio.value.src = s.url
      /** 显式 load：iOS 上换 src 后不 load 偶尔会停在上一首的状态 */
      audio.value.load()
      if (autoplay) audio.value.play().catch(() => (playing.value = false))
    }
    void loadLrc(s, idx)
  } else {
    lrcLoadedIdx = -1
    lrc.value = []
    lrcIdx.value = -1
  }
}

/** 音频加载失败：同一首重试无意义，往下顺延最多两首，再失败就停住报错 */
let failCount = 0
function onAudioError() {
  playing.value = false
  if (!list.value.length) return
  if (failCount < 2) {
    failCount++
    errText.value = '音源加载失败，正在换一首…'
    play((cur.value + 1) % list.value.length, true)
    return
  }
  errText.value = '音源播放失败，请检查后台音源'
  toast('音源播放失败，请检查后台音源', 'err')
}

function syncDuration() {
  const a = audio.value
  if (!a || !Number.isFinite(a.duration)) return
  dur.value = a.duration
}

function onPlaying() {
  playing.value = true
  errText.value = ''
  failCount = 0
}

/** 有些条目地址是空的，往后顺延最多 5 个 */
function play(idx: number, autoplay = true, tries = 0) {
  if (idx < 0 || idx >= list.value.length) return
  if (!ok(list.value[idx].url) && tries < 5) {
    play((idx + 1) % list.value.length, autoplay, tries + 1)
    return
  }
  show(idx, autoplay)
}

function next(fromEnd: boolean) {
  if (!list.value.length) return
  if (mode.value === 'one' && fromEnd && audio.value) {
    audio.value.currentTime = 0
    audio.value.play()
    return
  }
  const i =
    mode.value === 'random'
      ? Math.floor(Math.random() * list.value.length)
      : (cur.value + 1) % list.value.length
  play(i)
}

function prev() {
  if (!list.value.length) return
  const i =
    mode.value === 'random'
      ? Math.floor(Math.random() * list.value.length)
      : (cur.value - 1 + list.value.length) % list.value.length
  play(i)
}

function toggle() {
  const a = audio.value
  if (!a) return
  if (!a.getAttribute('src')) {
    play(cur.value, true)
    return
  }
  if (a.paused) {
    a.play()
      .then(() => (playing.value = true))
      .catch(() => (playing.value = false))
  } else {
    a.pause()
    playing.value = false
  }
}

function pickSong(i: number) {
  if (i === cur.value && !audio.value?.paused) toggle()
  else play(i)
}

function cycleMode() {
  mode.value = MODES[(MODES.indexOf(mode.value) + 1) % MODES.length]
}

function setVol(ratio: number) {
  vol.value = Math.max(0, Math.min(1, ratio))
  muted.value = false
  if (audio.value) {
    audio.value.volume = vol.value
    audio.value.muted = false
  }
}

function setProgress(ratio: number) {
  const a = audio.value
  if (a?.duration) a.currentTime = Math.max(0, Math.min(1, ratio)) * a.duration
}

function onBarClick(e: MouseEvent, el: HTMLElement, apply: (r: number) => void) {
  const r = el.getBoundingClientRect()
  apply((e.clientX - r.left) / r.width)
}

function onVolKey(e: KeyboardEvent) {
  let v = vol.value
  if (e.key === 'ArrowRight' || e.key === 'ArrowUp') v += 0.05
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') v -= 0.05
  else if (e.key === 'Home') v = 0
  else if (e.key === 'End') v = 1
  else return
  e.preventDefault()
  setVol(v)
}

function onProgKey(e: KeyboardEvent) {
  const a = audio.value
  if (!a?.duration) return
  let r = a.currentTime / a.duration
  if (e.key === 'ArrowRight' || e.key === 'ArrowUp') r += 0.05
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') r -= 0.05
  else if (e.key === 'Home') r = 0
  else if (e.key === 'End') r = 1
  else return
  e.preventDefault()
  setProgress(r)
}

function toggleDrawer(which: 'lrc' | 'list') {
  const next = drawer.value === which ? '' : which
  drawer.value = next
  if (next === 'lrc' && lrcLoadedIdx !== cur.value) {
    const s = list.value[cur.value]
    if (s) void loadLrc(s, cur.value)
  }
}

/** 访客手动翻歌词时暂停自动跟随，3 秒没动再回到当前行 */
function holdScroll() {
  userScrolling = true
  window.clearTimeout(scrollTimer)
  scrollTimer = window.setTimeout(() => (userScrolling = false), 3000)
}

function onTimeUpdate() {
  const a = audio.value
  if (!a || Number.isNaN(a.duration)) return
  cur.value = a.currentTime
  dur.value = a.duration
  if (lrc.value.length) markLrc(a.currentTime)
}

onMounted(() => {
  const el = box.value
  const kick = () => {
    if (unmounted || started) return
    void waitForTavernPreload().then(() => {
      if (!unmounted) void start()
    })
  }
  if (!el) {
    kick()
    return
  }
  /**
   * 歌单和音频都走第三方接口（实测 meting 一次要 1.7–3 秒）。
   * 首屏就发请求会把首页拖慢，所以等卡片真正进入视口、且酒馆素材预取完成后再拉。
   */
  io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io?.disconnect()
        io = undefined
        window.clearTimeout(fallbackTimer)
        kick()
      }
    },
    { rootMargin: '120px' },
  )
  io.observe(el)
  /**
   * 兜底：观察器因为任何原因没回调（祖先隐藏、打印、极老的 WebView）时，
   * 3 秒后照样加载。首屏已经画完，这时再拉不影响卡顿，但保证播放器不会出现不了。
   */
  fallbackTimer = window.setTimeout(() => {
    io?.disconnect()
    io = undefined
    kick()
  }, 3000)
})

onBeforeUnmount(() => {
  unmounted = true
  io?.disconnect()
  io = undefined
  window.clearTimeout(fallbackTimer)
})

async function start() {
  if (started) return
  started = true
  let cfg: SiteConfig = {}
  try {
    cfg = await loadSiteConfig()
  } catch {
    errText.value = '音乐配置加载失败'
    return
  }

  const tracks = parseTracks(cfg.music_tracks)
  if (!cfg.music_id && !tracks.length) {
    configured.value = false
    return
  }

  autoplay.value = cfg.music_autoplay === 'true'
  mode.value = (MODES as readonly string[]).includes(cfg.music_play_mode || '')
    ? (cfg.music_play_mode as Mode)
    : 'list'
  const v = Number.parseFloat(cfg.music_volume || '0.7')
  vol.value = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.7

  loading.value = true
  try {
    /** 后台配了固定音源就直接用，不再依赖第三方歌单接口 */
    list.value = tracks.length ? tracks : await fetchPlaylist(cfg)
    if (!list.value.length) {
      errText.value = '暂无歌曲'
      return
    }
    if (audio.value) {
      audio.value.volume = vol.value
      audio.value.muted = muted.value
    }
    failCount = 0
    const initial = mode.value === 'random' ? Math.floor(Math.random() * list.value.length) : 0
    if (autoplay.value) {
      play(initial, true)
    } else {
      show(initial, false, false)
    }
  } catch {
    errText.value = '音乐加载失败'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <section ref="box" class="card card-soft pb-4">
    <h2 class="h-side">音乐</h2>

    <div v-if="!configured" class="px-2.5">
      <p class="px-3 text-[13px] leading-relaxed text-faint">
        还没有配置歌单。在后台「音乐」里填歌单 ID，播放器就会出现在这里。
      </p>
    </div>

    <div v-else class="relative px-2.5">
      <template v-if="prefs.decor && playing">
        <svg
          v-for="(n, i) in NOTES"
          :key="'note' + i"
          class="note"
          viewBox="0 0 24 24"
          :style="n.style"
          aria-hidden="true"
        >
          <path :d="NOTE_PATH" fill="currentColor" />
        </svg>
      </template>

      <div class="mb-2 flex items-center gap-2 px-3">
        <!-- 封面：播放时整圈转，没图时留一枚主色音符打底 -->
        <div
          class="relative z-10 flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-white bg-primary-soft shadow-2"
          :class="{ spinning: playing }"
        >
          <Music v-if="!coverShown" class="absolute size-6 text-primary opacity-40" aria-hidden="true" />
          <img
            v-if="cover"
            :src="cover"
            alt=""
            referrerpolicy="no-referrer"
            class="relative z-10 h-full w-full object-cover"
            :class="coverShown ? 'opacity-100' : 'opacity-0'"
            @load="coverShown = true"
          />
        </div>

        <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div class="flex items-center justify-between gap-2 overflow-hidden">
            <h3 class="min-w-0 flex-1 truncate text-[15px] font-bold leading-tight text-text" :title="songName">
              {{ errText || songName }}
            </h3>
            <button
              class="shrink-0 p-0.5 pr-2 text-faint transition-colors hover:text-primary active:scale-95"
              type="button"
              title="歌词"
              aria-label="歌词"
              @click="toggleDrawer('lrc')"
            >
              <Captions v-if="drawer === 'lrc'" class="size-5 text-primary" />
              <CaptionsOff v-else class="size-5" />
            </button>
          </div>

          <div class="min-w-0 overflow-hidden">
            <p class="truncate text-xs font-medium text-dim" :title="songArtist">{{ songArtist }}</p>
          </div>

          <div class="flex h-5 items-center gap-3 text-faint">
            <div class="flex h-full shrink-0 items-center gap-1 font-mono text-[10px]" aria-live="polite">
              <span>{{ curText }}</span><span class="opacity-50">/</span><span>{{ durText }}</span>
            </div>
            <div class="ml-auto flex h-full items-center gap-1">
              <button
                class="flex items-center rounded-[6px] p-0.5 transition-colors hover:text-primary"
                type="button"
                :title="muted ? '取消静音' : '音量'"
                aria-label="音量"
                @click="muted = !muted"
              >
                <VolumeX v-if="muted || vol === 0" class="size-[18px]" />
                <Volume2 v-else class="size-[18px]" />
              </button>
              <div class="flex w-16 items-center">
                <div
                  class="bar relative ml-1 h-1 w-16 cursor-pointer rounded-full bg-[var(--color-border)]"
                  role="slider"
                  aria-label="音量"
                  :aria-valuenow="Math.round(volPct)"
                  aria-valuemin="0"
                  aria-valuemax="100"
                  tabindex="0"
                  @click="onBarClick($event, $el, setVol)"
                  @keydown="onVolKey"
                >
                  <div
                    class="absolute left-0 top-0 h-full rounded-full bg-primary"
                    :style="{ width: volPct + '%' }"
                  ></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="px-3">
        <div
          class="bar group relative mb-2 mt-2 h-1 w-full cursor-pointer touch-none rounded-full bg-[var(--color-surface-strong)]"
          role="slider"
          aria-label="播放进度"
          :aria-valuenow="Math.round(progress * 100)"
          aria-valuemin="0"
          aria-valuemax="100"
          tabindex="0"
          @click="onBarClick($event, $el, setProgress)"
          @keydown="onProgKey"
        >
          <div
            class="absolute left-0 top-0 h-full origin-left rounded-full bg-primary transition-transform duration-100"
            :style="{ transform: 'scaleX(' + progress + ')' }"
          ></div>
          <div
            class="absolute top-1/2 size-3 rounded-full bg-primary opacity-0 shadow-1 ring-2 ring-white transition-opacity duration-200 group-hover:opacity-100"
            :style="thumbStyle"
          ></div>
        </div>
      </div>

      <div class="flex select-none items-center justify-between px-3">
        <button
          class="p-2 text-faint transition-colors hover:text-primary active:scale-95"
          type="button"
          :title="'播放模式：' + MODE_LABEL[mode]"
          aria-label="播放模式"
          @click="cycleMode"
        >
          <Repeat v-if="mode === 'list'" class="size-5" />
          <Repeat1 v-else-if="mode === 'one'" class="size-5 text-primary" />
          <Shuffle v-else class="size-5 text-primary" />
        </button>
        <button
          class="p-2 text-dim transition-colors hover:text-primary active:scale-95"
          type="button"
          title="上一首"
          aria-label="上一首"
          @click="prev"
        >
          <SkipBack class="size-7" />
        </button>
        <button
          class="flex size-12 items-center justify-center rounded-full transition-all duration-300 active:scale-95"
          :class="playing ? 'bg-primary text-on-primary' : 'bg-[var(--color-surface-muted)] text-primary'"
          type="button"
          :title="playing ? '暂停' : '播放'"
          :aria-label="playing ? '暂停' : '播放'"
          @click="toggle"
        >
          <Pause v-if="playing" class="size-7" />
          <Play v-else class="ml-0.5 size-7" />
        </button>
        <button
          class="p-2 text-dim transition-colors hover:text-primary active:scale-95"
          type="button"
          title="下一首"
          aria-label="下一首"
          @click="next(false)"
        >
          <SkipForward class="size-7" />
        </button>
        <button
          class="p-2 text-faint transition-colors hover:text-primary active:scale-95"
          type="button"
          title="播放列表"
          aria-label="播放列表"
          @click="toggleDrawer('list')"
        >
          <ListMusic class="size-5" />
        </button>
      </div>

      <!-- 抽屉用 grid-rows 0fr→1fr 展开，高度自适应不用写死。
           这里走内联 style：Tailwind 的 grid-rows-[1fr] 在本项目分层下压不住默认值 -->
      <div
        class="grid transition-all duration-300 ease-out"
        :style="{ gridTemplateRows: drawer === 'lrc' ? '1fr' : '0fr', opacity: drawer === 'lrc' ? 1 : 0 }"
      >
        <div class="min-h-0 overflow-hidden">
          <div class="mx-3 mt-2 border-t border-line pt-2">
            <div
              ref="lrcBox"
              v-oscroll class="lrc-box relative flex h-48 flex-col items-center gap-2 overflow-y-auto scroll-smooth p-4 py-10 text-center"
              role="listbox"
              aria-label="歌词"
              @wheel="holdScroll"
              @touchstart="holdScroll"
            >
              <div v-if="!lrc.length" class="py-10 text-sm text-faint">暂无歌词</div>
              <div
                v-for="(l, i) in lrc"
                :key="i"
                :data-i="i"
                role="option"
                class="cursor-pointer py-1 text-sm transition-all duration-300 hover:text-primary"
                :class="i === lrcIdx ? 'text-[15px] font-bold text-primary' : 'text-faint'"
                @click="audio && (audio.currentTime = l.time)"
              >
                {{ l.text }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div
        class="grid transition-all duration-300 ease-out"
        :style="{ gridTemplateRows: drawer === 'list' ? '1fr' : '0fr', opacity: drawer === 'list' ? 1 : 0 }"
      >
        <div class="min-h-0 overflow-hidden">
          <div class="mx-3 mt-2 border-t border-line pt-2">
            <div v-oscroll class="lrc-box flex max-h-48 flex-col gap-1 overflow-y-auto pb-1 pr-1" role="listbox" aria-label="播放列表">
              <div v-if="!list.length" class="py-6 text-center text-sm text-faint">暂无歌曲</div>
              <!-- 抽屉没打开就不渲染：列表里每首歌一张封面，187 条就是 187 个外部请求，
                   收起状态下也照样会把它们全下下来 -->
              <template v-if="drawer === 'list'">
                <button
                  v-for="(s, i) in list"
                :key="i"
                type="button"
                class="group flex w-full cursor-pointer items-center gap-3 rounded-[10px] p-2 text-left transition-colors hover:bg-[var(--color-surface-muted)]"
                :class="{ 'bg-[var(--color-surface-muted)]': i === cur }"
                @click="pickSong(i)"
              >
                <span class="relative size-8 shrink-0 overflow-hidden rounded-[8px] bg-[var(--color-surface-strong)]">
                  <img
                    v-if="s.pic"
                    :src="s.pic"
                    :alt="s.name"
                    loading="lazy"
                    referrerpolicy="no-referrer"
                    class="h-full w-full object-cover"
                  />
                  <Music v-else class="absolute inset-0 m-auto size-4 text-primary opacity-40" />
                </span>
                <span class="min-w-0 flex-1">
                  <span
                    class="block truncate text-xs font-bold transition-colors"
                    :class="i === cur ? 'text-primary' : 'text-dim group-hover:text-primary'"
                    >{{ s.name }}</span
                  >
                  <span class="block truncate text-[10px] text-faint">{{ s.artist }}</span>
                </span>
              </button>
              </template>
            </div>
          </div>
        </div>
      </div>

      <div
        v-if="loading"
        class="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-[14px] bg-[color-mix(in_oklch,var(--color-surface)_70%,transparent)] backdrop-blur-[2px]"
        aria-busy="true"
      >
        <Loader2 class="size-8 animate-spin text-primary" />
      </div>

      <!-- 不要加 crossorigin：音源大多没有 CORS 头，匿名模式会让整首歌直接播不了。
           声音状态一律以 audio 事件为准，避免自动播放被拦后按钮还显示「播放中」 -->
      <audio
        ref="audio"
        preload="metadata"
        @timeupdate="onTimeUpdate"
        @play="playing = true"
        @playing="onPlaying"
        @pause="playing = false"
        @ended="next(true)"
        @loadedmetadata="syncDuration"
        @durationchange="syncDuration"
        @error="onAudioError"
      />
    </div>
  </section>
</template>

<style scoped>
/* 封面旋转：Web Animations 太绕，直接 CSS 挂播放态 */
.spinning img {
  animation: disc 10s linear infinite;
}
@keyframes disc {
  to {
    transform: rotate(360deg);
  }
}

.bar:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 3px;
}

/* 播放时从封面附近升起的小音符 */
.note {
  position: absolute;
  z-index: 2;
  color: color-mix(in oklch, var(--color-primary) 72%, white);
  pointer-events: none;
  opacity: 0;
  animation-name: note-rise;
  animation-timing-function: ease-out;
  animation-iteration-count: infinite;
}
@keyframes note-rise {
  0% {
    transform: translate(0, 0) rotate(-6deg) scale(0.7);
    opacity: 0;
  }
  22% {
    opacity: 0.9;
  }
  100% {
    transform: translate(12px, -48px) rotate(11deg) scale(1);
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .note {
    animation: none;
    opacity: 0.75;
  }
}
</style>
