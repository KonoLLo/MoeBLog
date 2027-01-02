import { computed, ref, shallowRef, watch } from 'vue'
import { loadSiteConfig, useSiteConfig, type SiteConfig } from '@/lib/siteConfig'
import { identity, mediaUrl, directMediaUrl, metingMediaUrl, type Song } from './tracks'
import { sanitizeMetingValue } from '@shared/media/metingConfig'
import { listeningNow, listenMinimized } from '../listen/now'
import { parseLrc, parseChapterLyrics, seekSeconds, sliderRatio, type LrcLine } from './timing'

const MODES = ['list', 'one', 'random'] as const
type Mode = (typeof MODES)[number]
export const MODE_LABEL: Record<Mode, string> = { list: '列表循环', one: '单曲循环', random: '随机播放' }

export const configured = ref(true)
export const loading = ref(false)
export const errText = ref('')
const autoplay = ref(false)

export const songName = ref('音乐')
export const songArtist = ref('未播放')
export const cover = ref('')
export const cur = ref(0)
const dur = ref(0)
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
// 听书和音乐共用一个 Audio。章节地址由本站根据来源和编号生成，不接受外部歌单指定本站地址。
export interface Narration {
  route?: 'proxy' | 'smart'
  preferProxy?: boolean
  ticket?: string
  source: string
  origin: string
  id: string
  songs: Song[]
  chapterIds: string[]
  lyrics(index: number, signal: AbortSignal): Promise<string>
  batch: number
  readonly saveInterval: number
  save(index: number, seconds: number, ended: boolean, immediate?: boolean): void
  adjacent(delta: number, signal: AbortSignal): Promise<Narration | undefined>
  skipSave?: boolean
  hasNext: boolean
  hasPrev: boolean
}
export const narration = shallowRef<Narration>()
let seekOnLoad = 0
let lastMark = 0
let changing: AbortController | undefined

function saveMark(event?: Event) {
  if (!narration.value || narration.value.skipSave || !loadedSong || !player.currentSrc || player.readyState < 1 || seekOnLoad) return
  lastMark = Date.now()
  narration.value.save(cur.value, player.currentTime, player.ended, player.paused || event?.type==='pagehide')
}

export function listenTo(queue: Narration, index: number, seconds = 0) {
  if (!queue.songs[index]) return
  stop()
  narration.value = queue
  started = true
  list.value = queue.songs
  play(index, true, seconds)
}

export function endListening() {
  listenMinimized.value = false
  if (narration.value) stop()
}

async function moveChapter(delta: number) {
  const queue = narration.value
  if (!queue || changing) return
  const index = cur.value + delta
  if (queue.songs[index]) return play(index)
  if (delta > 0 ? !queue.hasNext : !queue.hasPrev) return
  const request = changing = new AbortController()
  loading.value = true
  try {
    const other = await queue.adjacent(delta,request.signal)
    if (request.signal.aborted || !other) return
    listenTo(other, delta > 0 ? 0 : other.songs.length - 1)
  } catch {
    if (!request.signal.aborted) errText.value='目录加载失败，请重试或手动选择章节'
  } finally {
    if (changing === request) { changing = undefined; loading.value = false }
  }
}

const current = computed(() => list.value[cur.value])
let loadedSong:Song|undefined
let playRequested = false
let remainingFallbacks = 0
let homeRequest:AbortController|undefined
let lyricRequest:AbortController|undefined

// 音频跨路由播放。若在后台关闭了播放器，已卸载的侧栏无法再提供停止控件。
const siteConfig = useSiteConfig()
watch(() => siteConfig.value.music_api, endpoint => {
  if (!endpoint && !narration.value) stop()
})

// 侧栏跟随首页挂载，音频和队列由模块持有。离页时仅清理视图状态，
// 未取得歌单则中止初始化，避免离开后才触发自动播放。
export function detachCard() {
  if (!list.value.length) {
    stop()
    return
  }
  drawer.value = ''
}

function stop(){
  clearRoute()
  saveMark()
  changing?.abort()
  changing = undefined
  narration.value = undefined
  listeningNow.value = undefined
  seekOnLoad = 0
  lastMark = 0
  homeRequest?.abort();homeRequest=undefined
  lyricRequest?.abort();lyricRequest=undefined
  started=false;loadedSong=undefined;loading.value=false;playing.value=false
  playRequested=false;remainingFallbacks=0
  audio.value.pause();audio.value.removeAttribute('src');audio.value.load()
  list.value=[];cur.value=0;dur.value=0;elapsed.value=0
  cover.value='';drawer.value='';lrc.value=[];lrcIdx.value=-1;lrcLoadedIdx=-1
  errText.value='';configured.value=true;songName.value='音乐';songArtist.value='未播放'
  if(typeof navigator!=='undefined'&&'mediaSession' in navigator)navigator.mediaSession.metadata=null
}

let started = false
let lrcLoadedIdx = -1
const elapsed = ref(0)
export const progress = computed(() => dur.value > 0 ? Math.max(0, Math.min(1, elapsed.value / dur.value)) : 0)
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

function fmt(s: number) {
  if (!Number.isFinite(s) || s <= 0) return '0:00'
  const m = Math.floor(s / 60)
  const r = Math.floor(s % 60)
  return m + ':' + (r < 10 ? '0' : '') + r
}

function knownDuration(value:unknown):number{
  if(typeof value==='string'){const m=value.match(/^(\d{1,3}):(\d{2})$/);if(m&&Number(m[2])<60)value=Number(m[1])*60+Number(m[2]);else if(/^\d+(?:\.\d+)?$/.test(value))value=Number(value)}
  return typeof value==='number'&&Number.isFinite(value)&&value>0&&value<=86400?value:0
}

const ok = (u: unknown) => typeof u === 'string' && u.length > 0

/** Optional owner-configured Meting metadata; never use an implicit service. */
function metingRequestUrl(cfg: SiteConfig): string {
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

async function fetchMetingPlaylist(cfg: SiteConfig, signal?:AbortSignal): Promise<Song[]> {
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

async function loadLrc(s: Song, index: number) {
  lyricRequest?.abort();lyricRequest=undefined
  lrcLoadedIdx = index
  lrc.value = []
  lrcIdx.value = -1
  const queue = narration.value
  if (queue) {
    const request = lyricRequest = new AbortController()
    try {
      const text = s.lrc || await queue.lyrics(index, request.signal)
      if (text && lyricRequest === request && narration.value === queue && current.value === s) {
        lrc.value = parseChapterLyrics(text)
        markLrc(audio.value.currentTime)
      }
    } catch { /* 字幕不可用时仍可收听或选择本地字幕。 */ }
    finally { if (lyricRequest === request) lyricRequest = undefined }
    return
  }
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

export function setChapterLyrics(text: string) {
  if (!narration.value) return false
  const lines = parseChapterLyrics(text)
  if (!lines.length) return false
  lyricRequest?.abort()
  lyricRequest = undefined
  lrc.value = lines
  markLrc(audio.value.currentTime)
  return true
}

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
}

type RouteAttempt = { key:string; direct:string; relay:string; proxy:boolean; retried:boolean }
let attempt: RouteAttempt | undefined
let routeTimer: number | undefined
function clearRoute() {
  clearTimeout(routeTimer)
  attempt=undefined
}
function chapterUrl(queue:Narration,url:string) {
  if (!url || !queue.route) return url
  if (!queue.ticket || !/^\d{10}\.[a-f0-9]{64}$/.test(queue.ticket)) return queue.route==='smart'?url:''
  const relay=url+'?relay='+queue.ticket
  if (queue.route==='proxy') return relay
  const key='moe:listen:relay:'+queue.origin+'/'+queue.source
  let proxy=!!queue.preferProxy
  try {
    const until=Number(localStorage.getItem(key))
    if (Math.abs(until)>Date.now()) proxy=until>0
  } catch { /* 无存储时采用订阅建议 */ }
  attempt={key,direct:url,relay,proxy,retried:false}
  return proxy?relay:url
}
function waitForRoute() {
  clearTimeout(routeTimer)
  if (!attempt || attempt.retried || !playRequested) return
  routeTimer=window.setTimeout(()=>{
    if (!player.paused && player.readyState<3) retryRoute()
  },10000)
}
function retryRoute() {
  const route=attempt
  if (!route || route.retried || !playRequested || !narration.value || !loadedSong) return false
  clearTimeout(routeTimer)
  route.retried=true
  route.proxy=!route.proxy
  seekOnLoad=seekOnLoad || player.currentTime || elapsed.value
  player.src=route.proxy?route.relay:route.direct
  player.load()
  void player.play().catch(()=>{playing.value=false})
  return true
}

function show(idx: number, autoplay: boolean, loadMedia = true) {
  const s = list.value[idx]
  if (!s) return
  const prior= current.value
  clearRoute()
  const priorDuration=!narration.value&&prior&&identity(prior)===identity(s)?dur.value:0
  loadedSong = undefined
  cur.value = idx
  elapsed.value = 0
  songName.value = s.name
  songArtist.value = s.artist
  cover.value = directMediaUrl(s.pic)
  errText.value = ''
  dur.value = knownDuration(s.duration)||priorDuration
  if (loadMedia) {
    if (audio.value) {
      const base = narration.value
        ? (/^\/api\/listen\/[a-z][a-z0-9_-]{0,39}\/play\/[\w-]{1,180}\/[\w-]{1,180}$/i.test(s.url) ? metingMediaUrl(narration.value.origin+s.url) : '')
        : metingMediaUrl(s.url)
      const url = narration.value ? chapterUrl(narration.value,base) : base
      if(!url){
        audio.value.pause();audio.value.removeAttribute('src');audio.value.load()
        errText.value=narration.value?'章节播放地址无效':'Meting 音频地址不受支持或需要授权'
        return
      }
      // Public media uses ordinary native HTMLAudio playback, not a JS byte fetch.
      audio.value.removeAttribute('crossorigin')
      loadedSong = s
      audio.value.src = url
      /** 显式 load：iOS 上换 src 后不 load 偶尔会停在上一首的状态 */
      audio.value.load()
      if (autoplay) {
        waitForRoute()
        audio.value.play().catch(() => (playing.value = false))
      }
    }
    void loadLrc(s, idx)
  } else {
    lrcLoadedIdx = -1
    lrc.value = []
    lrcIdx.value = -1
  }
}

function onAudioError() {
  playing.value = false
  if (!list.value.length || !loadedSong || !audio.value.error) return
  if (narration.value) {
    if (audio.value.error.code!==1 && retryRoute()) return
    errText.value = '本章暂时无法播放，请重试或选择其他章节'
    return
  }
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
function syncDuration() {
  const a = audio.value
  if (!a||!loadedSong||loadedSong!==current.value||!Number.isFinite(a.duration)||a.duration<=0) return
  dur.value = a.duration
}

function onPlaying() {
  const song = current.value
  if (!song||loadedSong!==song)return
  playing.value=true
  clearTimeout(routeTimer)
  if (attempt) {
    try {
      if (attempt.retried) localStorage.setItem(attempt.key,String((attempt.proxy?1:-1)*(Date.now()+86400000)))
    } catch { /* 本地偏好不可写时保持播放 */ }
  }
  if (narration.value) {
    narration.value.skipSave = false
    saveMark()
  }
  remainingFallbacks = Math.min(2, list.value.length - 1)
  errText.value=''
  if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
    navigator.mediaSession.metadata = new MediaMetadata({ title: song.name, artist: song.artist })
  }
}

function play(idx:number,autoplay=true,seconds=0){
  if(idx<0||idx>=list.value.length)return
  if (narration.value) {
    saveMark()
    seekOnLoad = seconds
    const {source,id,batch,chapterIds} = narration.value
    listeningNow.value = {source,id,batch,chapter:chapterIds[idx]}
  }
  playRequested=autoplay
  remainingFallbacks=autoplay ? Math.min(2,list.value.length-1) : 0
  show(idx,autoplay)
}
export function next(fromEnd:boolean){
  if(narration.value) { void moveChapter(1); return }
  if(!list.value.length)return
  if(mode.value==='one'&&fromEnd){audio.value.currentTime=0;void audio.value.play().catch(()=>{});return}
  const i=mode.value==='random'?Math.floor(Math.random()*list.value.length):(cur.value+1)%list.value.length
  play(i)
}
export function prev() {
  if(narration.value) { void moveChapter(-1); return }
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
  if(!a.getAttribute('src')||a.error){play(cur.value,true,seekOnLoad || elapsed.value);return}
  if(a.paused){
    playRequested=true
    remainingFallbacks=Math.min(2,list.value.length-1)
    if(lrcLoadedIdx!==cur.value)void loadLrc(current.value,cur.value)
    void a.play().catch(()=>{playing.value=false})
  }else pause()
}
function pause() {
  clearTimeout(routeTimer)
  playRequested = false
  remainingFallbacks = 0
  audio.value.pause()
  playing.value = false
}

export function pickSong(i: number) {
  if (i === cur.value && (narration.value || !audio.value?.paused)) toggle()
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

function onTimeUpdate(){
  const a=audio.value
  if(!loadedSong||loadedSong!==current.value||!Number.isFinite(a.currentTime))return
  elapsed.value=a.currentTime
  if(narration.value && Date.now()-lastMark>=narration.value.saveInterval) saveMark()
  if(Number.isFinite(a.duration)&&a.duration>0)dur.value=a.duration
  if(lrc.value.length)markLrc(a.currentTime)
}
const player=audio.value
if (import.meta.hot) import.meta.hot.dispose(stop)
player.preload='metadata'
player.ontimeupdate=onTimeUpdate
player.onplaying=onPlaying
player.onwaiting=waitForRoute
player.onplay=waitForRoute
player.onpause=()=>{playing.value=false;saveMark()}
player.onseeked=saveMark
window.addEventListener('pagehide',saveMark)
// 网盘文件开始播放后再暂停音乐或听书，保留原来的队列和进度。
window.addEventListener('moe:drive-playing', pause)
if (import.meta.hot) import.meta.hot.dispose(() => {
  window.removeEventListener('pagehide', saveMark)
  window.removeEventListener('moe:drive-playing', pause)
})
player.onended=()=>next(true)
player.ondurationchange=syncDuration
player.onloadedmetadata=()=>{
  syncDuration()
  if (!narration.value || !seekOnLoad) return
  const time = seekOnLoad
  seekOnLoad = 0
  if (!dur.value || time < dur.value) player.currentTime = time
}
player.onerror=onAudioError
watch(muted, (value) => {
  player.muted = value
})
function applyMusicSettings(cfg: SiteConfig) {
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
