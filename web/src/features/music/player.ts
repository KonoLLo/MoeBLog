import { computed, ref, watch } from 'vue'
import { loadSiteConfig, useSiteConfig, type SiteConfig } from '@/lib/siteConfig'
import { identity, mediaUrl, directMediaUrl, metingMediaUrl, type Song } from './tracks'
import { sanitizeMetingValue } from '@shared/media/metingConfig'
import { parseLrc, seekSeconds, sliderRatio, type LrcLine } from './timing'
export { parseLrc } from './timing'

export const MODES = ['list', 'one', 'random'] as const
type Mode = (typeof MODES)[number]
export const MODE_LABEL: Record<Mode, string> = { list: '列表循环', one: '单曲循环', random: '随机播放' }

export const configured = ref(true)
export const loading = ref(false)
export const errText = ref('')
export const autoplay = ref(false)

export const songName = ref('音乐')
export const songArtist = ref('未播放')
export const cover = ref('')
export const coverShown = ref(false)
export const cur = ref(0)
export const dur = ref(0)
export const playing = ref(false)

/**
 * 播放时从封面附近升起的小音符。纯内联 SVG，绝对定位，
 * 不占任何文档流，关掉「特效」或暂停就整个不渲染。
 */
export const NOTES = [
  {
    style: {
      left: '44px',
      top: '18px',
      width: '15px',
      height: '15px',
      animationDuration: '3.4s',
      animationDelay: '0s',
    },
  },
  {
    style: {
      left: '58px',
      top: '26px',
      width: '11px',
      height: '11px',
      animationDuration: '4.1s',
      animationDelay: '-1.3s',
    },
  },
  {
    style: {
      left: '36px',
      top: '30px',
      width: '9px',
      height: '9px',
      animationDuration: '4.8s',
      animationDelay: '-2.6s',
    },
  },
]
export const NOTE_PATH =
  'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z'
export const mode = ref<Mode>('list')
export const vol = ref(0.7)
export const muted = ref(false)
export const list = ref<Song[]>([])
export const lrc = ref<LrcLine[]>([])
export const lrcIdx = ref(-1)
export const drawer = ref<'' | 'lrc' | 'list'>('')

export const audio = ref(new Audio())
export const current = computed(() => list.value[cur.value])
let loadedSong:Song|undefined
let playRequested = false
let remainingFallbacks = 0
let homeRequest:AbortController|undefined
let lyricRequest:AbortController|undefined

// 音频跨路由播放。若在后台关闭了播放器，已卸载的侧栏无法再提供停止控件。
const siteConfig = useSiteConfig()
watch(() => siteConfig.value.music_api, endpoint => {
  if (!endpoint) stop()
})

// 侧栏跟随首页挂载，音频和队列由模块持有。离页时仅清理视图状态，
// 未取得歌单则中止初始化，避免离开后才触发自动播放。
export function detachCard() {
  if (!list.value.length) {
    stop()
    return
  }
  drawer.value = ''
  window.clearTimeout(scrollTimer)
  userScrolling = false
}

export function stop(){
  homeRequest?.abort();homeRequest=undefined
  lyricRequest?.abort();lyricRequest=undefined
  window.clearTimeout(scrollTimer);userScrolling=false
  started=false;loadedSong=undefined;loading.value=false;playing.value=false
  playRequested=false;remainingFallbacks=0
  audio.value.pause();audio.value.removeAttribute('src');audio.value.load()
  list.value=[];cur.value=0;dur.value=0;elapsed.value=0
  cover.value='';coverShown.value=false;drawer.value='';lrc.value=[];lrcIdx.value=-1;lrcLoadedIdx=-1
  errText.value='';configured.value=true;songName.value='音乐';songArtist.value='未播放'
  if(typeof navigator!=='undefined'&&'mediaSession' in navigator)navigator.mediaSession.metadata=null
}
export const box = ref<HTMLElement>()
export const lrcBox = ref<HTMLElement>()

let started = false
let lrcLoadedIdx = -1
export const elapsed = ref(0)
export const progress = computed(() => (dur.value > 0 ? elapsed.value / dur.value : 0))
export const volPct = computed(() => (muted.value ? 0 : vol.value * 100))
export const curText = computed(() => fmt(elapsed.value))
export const durText = computed(() => dur.value>0?fmt(dur.value):'--:--')
/** 进度条滑块只在 hover 时弹出，位置跟着进度走 */
export const thumbStyle = computed(() => ({
  /**
   * 圆点是绝对定位在 h-1(4px) 的轨道里、top:50%，只平移 X 的话
   * 整个点会挂在轨道下沿 12px 处，看着像掉出进度条了。Y 必须一起回中。
   */
  left: progress.value * 100 + '%',
  transform: 'translate(-50%, -50%)',
}))

export function fmt(s: number) {
  if (!Number.isFinite(s) || s <= 0) return '0:00'
  const m = Math.floor(s / 60)
  const r = Math.floor(s % 60)
  return m + ':' + (r < 10 ? '0' : '') + r
}

function knownDuration(value:unknown):number{
  if(typeof value==='string'){const m=value.match(/^(\d{1,3}):(\d{2})$/);if(m&&Number(m[2])<60)value=Number(m[1])*60+Number(m[2]);else if(/^\d+(?:\.\d+)?$/.test(value))value=Number(value)}
  return typeof value==='number'&&Number.isFinite(value)&&value>0&&value<=86400?value:0
}

export const ok = (u: unknown) => typeof u === 'string' && u.length > 0

/** Optional owner-configured Meting metadata; never use an implicit service. */
export function metingRequestUrl(cfg: SiteConfig): string {
  const raw = sanitizeMetingValue('music_api', cfg.music_api || '')
  const server = sanitizeMetingValue('music_server', cfg.music_server || 'netease')
  const type = sanitizeMetingValue('music_type', cfg.music_type || 'playlist')
  const id = sanitizeMetingValue('music_id', cfg.music_id || '')
  if (!raw || !server || !type || id === null) return ''
  try {
    const url = new URL(raw)
    const values = { server, type, id, r: String(Math.random()) }
    for (const key of ['server','type','id','r'] as const) {
      const value = url.searchParams.get(key)
      if (key === 'r' && value === null) continue
      if (value === ':' + key || value === null) {
        if (!values[key]) return ''
        url.searchParams.set(key, values[key])
      }
    }
    return url.href
  } catch { return '' }
}

export async function fetchMetingPlaylist(cfg: SiteConfig, signal?:AbortSignal): Promise<Song[]> {
  const url = metingRequestUrl(cfg)
  if (!url||signal?.aborted) return []
  const controller = new AbortController()
  const cancel=()=>controller.abort()
  signal?.addEventListener('abort',cancel,{once:true})
  const timer = setTimeout(cancel, 6000)
  try {
    const response = await fetch(url, { mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store', signal: controller.signal })
    if (!response.ok || !response.body) return []
    const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true })
    let bytes = 0, json = ''
    try {
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) break
        bytes += chunk.value.byteLength
        if (bytes > 512 * 1024) { await reader.cancel(); return [] }
        json += decoder.decode(chunk.value, {stream:true})
      }
      json += decoder.decode()
    } finally { reader.releaseLock() }
    const rows: unknown = JSON.parse(json)
    if (!Array.isArray(rows)) return []
    const list: Song[] = []
    const field = (v: unknown, max: number) => typeof v === 'string' && v.length <= max ? v : ''
    const publicUrl = (v: unknown) => typeof v === 'string' && v.startsWith('https://') ? mediaUrl(v) : ''
    for (const row of rows.slice(0, 200)) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue
      const audio = metingMediaUrl(row.url)
      if (!audio) continue
      const lyric = field(row.lrc, 16384)
      list.push({ name: field(row.title || row.name, 256) || '未知歌曲', artist: field(row.author || row.artist, 256) || '未知',
        url: audio, pic: publicUrl(row.pic || row.cover), lrc: lyric.startsWith('https://') ? publicUrl(lyric) : lyric.startsWith('[') ? lyric : '',
        duration: knownDuration(row.duration ?? row.interval) || undefined })
    }
    return list
  } catch { return [] } finally { clearTimeout(timer);signal?.removeEventListener('abort',cancel) }
}

export async function loadLrc(s: Song, index: number) {
  lyricRequest?.abort();lyricRequest=undefined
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
  const url = directMediaUrl(s.lrc)
  if (!url) return
  const request = new AbortController()
  lyricRequest = request
  try {
    const res = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: request.signal })
    if (!res.ok) return
    const text = await res.text()
    if (lyricRequest === request && !request.signal.aborted && current.value === s) lrc.value = parseLrc(text)
  } catch {
    if (lyricRequest === request && !request.signal.aborted && current.value === s) lrc.value = []
  } finally {
    if (lyricRequest === request) lyricRequest = undefined
  }
}

/** 歌词行居中：滚动位置按当前行算，用户手动滚过就先让位 3 秒 */
let userScrolling = false
let scrollTimer = 0
export function markLrc(t: number) {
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

export function show(idx: number, autoplay: boolean, loadMedia = true) {
  const s = list.value[idx]
  if (!s) return
  const prior= current.value
  const priorDuration=prior&&identity(prior)===identity(s)?dur.value:0
  loadedSong = undefined
  cur.value = idx
  elapsed.value = 0
  songName.value = s.name
  songArtist.value = s.artist
  const nextCover=directMediaUrl(s.pic)
  if(nextCover!==cover.value){cover.value=nextCover;coverShown.value=false}
  else if(!nextCover)coverShown.value=false
  errText.value = ''
  dur.value = knownDuration(s.duration)||priorDuration
  if (loadMedia) {
    if (audio.value) {
      const url = metingMediaUrl(s.url)
      if(!url){
        audio.value.pause();audio.value.removeAttribute('src');audio.value.load()
        errText.value='Meting 音频地址不受支持或需要授权'
        return
      }
      // Public media uses ordinary native HTMLAudio playback, not a JS byte fetch.
      audio.value.removeAttribute('crossorigin')
      loadedSong = s
      audio.value.src = url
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

export function onAudioError() {
  playing.value = false
  if (!list.value.length || !loadedSong || !audio.value.error) return
  // Preloading is not permission to start playback. During playback, retain
  // the original player's bounded next-track behavior for unavailable songs.
  if (playRequested && remainingFallbacks > 0 && audio.value.error.code !== 1) {
    remainingFallbacks--
    show((cur.value + 1) % list.value.length, true)
    return
  }
  const wasPlaying = playRequested
  playRequested = false
  remainingFallbacks = 0
  errText.value = wasPlaying
    ? '音频播放失败，请检查公开音源或选择其他歌曲'
    : '音频预加载失败，可以手动重试或选择其他歌曲'
}
export function syncDuration() {
  const a = audio.value
  if (!a||!loadedSong||loadedSong!==current.value||!Number.isFinite(a.duration)||a.duration<=0) return
  dur.value = a.duration
}

export function onPlaying() {
  const song = current.value
  if (!song||loadedSong!==song)return
  playing.value=true
  remainingFallbacks = Math.min(2, list.value.length - 1)
  errText.value=''
  if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
    navigator.mediaSession.metadata = new MediaMetadata({ title: song.name, artist: song.artist })
  }
}

export function play(idx:number,autoplay=true){
  if(idx<0||idx>=list.value.length)return
  playRequested=autoplay
  remainingFallbacks=autoplay ? Math.min(2,list.value.length-1) : 0
  show(idx,autoplay)
}
export function next(fromEnd:boolean){
  if(!list.value.length)return
  if(mode.value==='one'&&fromEnd){audio.value.currentTime=0;void audio.value.play().catch(()=>{});return}
  const i=mode.value==='random'?Math.floor(Math.random()*list.value.length):(cur.value+1)%list.value.length
  play(i)
}
export function prev() {
  if (!list.value.length) return
  const i =
    mode.value === 'random'
      ? Math.floor(Math.random() * list.value.length)
      : (cur.value - 1 + list.value.length) % list.value.length
  play(i)
}

export function toggle(){
  const a=audio.value
  if(!current.value||!a)return
  if(!a.getAttribute('src')||a.error){play(cur.value);return}
  if(a.paused){
    playRequested=true
    remainingFallbacks=Math.min(2,list.value.length-1)
    if(lrcLoadedIdx!==cur.value)void loadLrc(current.value,cur.value)
    void a.play().catch(()=>{playing.value=false})
  }else{playRequested=false;remainingFallbacks=0;a.pause();playing.value=false}
}
export function pickSong(i: number) {
  if (i === cur.value && !audio.value?.paused) toggle()
  else play(i)
}

export function cycleMode() {
  mode.value = MODES[(MODES.indexOf(mode.value) + 1) % MODES.length]
}

export function setVol(ratio: number) {
  if (!Number.isFinite(ratio)) return
  vol.value = Math.max(0, Math.min(1, ratio))
  muted.value = false
  if (audio.value) {
    audio.value.volume = vol.value
    audio.value.muted = false
  }
}

export function setProgress(ratio: number) {
  const a = audio.value
  const time = a ? seekSeconds(a.duration, ratio) : null
  if (time !== null) a.currentTime = time
}

export function onBarClick(e: MouseEvent, el: HTMLElement, apply: (r: number) => void) {
  const r = el.getBoundingClientRect()
  const ratio = sliderRatio(e.clientX, r.left, r.width)
  if (ratio !== null) apply(ratio)
}

export function onVolKey(e: KeyboardEvent) {
  let v = vol.value
  if (e.key === 'ArrowRight' || e.key === 'ArrowUp') v += 0.05
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') v -= 0.05
  else if (e.key === 'Home') v = 0
  else if (e.key === 'End') v = 1
  else return
  e.preventDefault()
  setVol(v)
}

export function onProgKey(e: KeyboardEvent) {
  const a = audio.value
  if (!a || !Number.isFinite(a.duration) || a.duration <= 0) return
  let r = a.currentTime / a.duration
  if (e.key === 'ArrowRight' || e.key === 'ArrowUp') r += 0.05
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') r -= 0.05
  else if (e.key === 'Home') r = 0
  else if (e.key === 'End') r = 1
  else return
  e.preventDefault()
  setProgress(r)
}

export function toggleDrawer(which: 'lrc' | 'list') {
  const next = drawer.value === which ? '' : which
  drawer.value = next
  if (next === 'lrc' && lrcLoadedIdx !== cur.value) {
    const s = list.value[cur.value]
    if (s) void loadLrc(s, cur.value)
  }
}

/** 访客手动翻歌词时暂停自动跟随，3 秒没动再回到当前行 */
export function holdScroll() {
  userScrolling = true
  window.clearTimeout(scrollTimer)
  scrollTimer = window.setTimeout(() => (userScrolling = false), 3000)
}

export function onTimeUpdate(){
  const a=audio.value
  if(!loadedSong||loadedSong!==current.value||!Number.isFinite(a.currentTime))return
  elapsed.value=a.currentTime
  if(Number.isFinite(a.duration)&&a.duration>0)dur.value=a.duration
  if(lrc.value.length)markLrc(a.currentTime)
}
const player=audio.value
if (import.meta.hot) import.meta.hot.dispose(stop)
player.preload='metadata'
player.ontimeupdate=onTimeUpdate
player.onplaying=onPlaying
player.onpause=()=>{playing.value=false}
player.onended=()=>next(true)
player.onloadedmetadata=player.ondurationchange=syncDuration
player.onerror=onAudioError
watch(muted, (value) => {
  player.muted = value
})
export function applyMusicSettings(cfg: SiteConfig) {
  if (started) return
  mode.value = (MODES as readonly string[]).includes(cfg.music_play_mode || '')
    ? (cfg.music_play_mode as Mode)
    : 'list'
  const v = Number.parseFloat(cfg.music_volume || '0.7')
  setVol(Number.isFinite(v) ? v : 0.7)
}

export async function start(){
  if(started)return
  const controller=new AbortController()
  homeRequest?.abort();homeRequest=controller
  try{
    const cfg=await loadSiteConfig()
    if(controller.signal.aborted||homeRequest!==controller||started)return
    applyMusicSettings(cfg);started=true;configured.value=true;loading.value=true
    autoplay.value=cfg.music_autoplay==='true'
    if(!metingRequestUrl(cfg)){configured.value=false;return}
    const songs=await fetchMetingPlaylist(cfg,controller.signal)
    if(controller.signal.aborted||homeRequest!==controller)return
    list.value=songs
    if(!songs.length){configured.value=false;errText.value='歌单暂无可用歌曲，请检查 Meting API 配置或稍后重试';return}
    const initial=mode.value==='random'?Math.floor(Math.random()*songs.length):0
    if(autoplay.value){play(initial);return}
    show(initial,false,false)
    const song=songs[initial]
    if(song&&!dur.value){const url=metingMediaUrl(song.url);if(url){audio.value.preload='metadata';audio.value.removeAttribute('crossorigin');loadedSong=list.value[initial];audio.value.src=url;audio.value.load()}}
  }catch{
    if(!controller.signal.aborted)errText.value='Meting 歌单加载失败'
  }finally{
    if(homeRequest===controller){homeRequest=undefined;loading.value=false}
  }
}
