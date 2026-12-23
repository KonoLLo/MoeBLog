import { computed, ref, watch } from 'vue'
import { loadSiteConfig, type SiteConfig } from '@/lib/siteConfig'
import { toast } from '@/lib/toast'
import { identity, mediaUrl, directMediaUrl, metingMediaUrl, type Song } from './tracks'
import { readChapterPosition, saveAudiobookProgress } from './progress'
import { isLxCatalogEntry, legacyDirectUrl, resolveLxCatalogEntry } from './lx/playback'
import { loadLxSources,loadLxBundle } from './lx/client'
import { sanitizeMetingValue } from '../../../src/lib/metingConfig'
import { lxTrackToSong } from '../../../src/modules/lxCatalog'
import { clearLegadoAudioQueue, isLegadoAudioEntry, isLegadoAudioSong, resolveLegadoAudioEntry } from './legadoAudioQueue'
interface LrcLine {
  time: number
  text: string
}

/** 自定义音源每行一首：歌名|歌手|音频地址|封面（可选）|歌词地址或正文（可选） */
export const TRACK_SEP = /[|｜]/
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
export const active = ref(false)
export const resolving = ref(false)
export const quality = ref('standard')
export const current = computed(() => list.value[cur.value])
export const station = ref<Song[]>([])
export const sourceIndex = ref(0)
export const favorites = ref(readLibrary('favorites'))
let sequence = 0
let loadedSong: Song | undefined
let entryRequest: AbortController | undefined
function abortEntryRequest() {
  entryRequest?.abort()
  entryRequest = undefined
}
let ignorePause = false
let lastKnownPosition = 0
let lastSavedSecond = -1
function readLibrary(key: string): Song[] {
  try {
    const rows = JSON.parse(localStorage.getItem('music.' + key) || '[]')
    return Array.isArray(rows) ? rows.filter((x) => x?.name && (x.url || x.entries?.length)) : []
  } catch {
    return []
  }
}
function save(key: string, rows: Song[]) {
  try {
    localStorage.setItem('music.' + key, JSON.stringify(rows))
  } catch {
    toast('本机存储已满', 'err')
  }
}
export function favorite(song: Song) {
  if (isLegadoAudioSong(song)) { toast('请在书籍详情页收藏整本有声书', 'info'); return }
  const rows = favorites.value.filter((x) => identity(x) !== identity(song))
  if (rows.length === favorites.value.length) rows.unshift(song)
  favorites.value = rows
  save('favorites', rows)
}
export function enqueue(rows: Song[], i: number, position?: number) {
  if (!rows.some(isLegadoAudioSong)) clearLegadoAudioQueue()
  list.value = rows.slice()
  configured.value = true
  play(i, true, 0, position)
}
export const sleepMinutes = ref(0)
let clock = 0
export function setTimer() {
  clearInterval(clock)
  const options = [0, 15, 30, 60]
  sleepMinutes.value = options.find((n) => n > sleepMinutes.value) || 0
  if (!sleepMinutes.value) return
  const end = Date.now() + sleepMinutes.value * 60000
  clock = window.setInterval(() => {
    sleepMinutes.value = Math.max(0, Math.ceil((end - Date.now()) / 60000))
    if (!sleepMinutes.value) {
      clearInterval(clock)
      if (resolving.value) stop()
      else audio.value.pause()
    }
  }, 1000)
}
export function flushMusicProgress() {
  const song = loadedSong
  if (!song) return
  const a = audio.value
  if (a?.ended) {
    if (saveAudiobookProgress(song, 0, { ended: true })) {
      lastKnownPosition = 0
      lastSavedSecond = 0
    }
    return
  }
  let position = lastKnownPosition
  if (a && Number.isFinite(a.currentTime) && (a.readyState >= 1 || a.currentTime > 0))
    position = a.currentTime
  if (!Number.isFinite(position)) return
  if (saveAudiobookProgress(song, position)) {
    lastKnownPosition = position
    lastSavedSecond = Math.floor(position)
  }
}

export function stop() {
  abortEntryRequest()
  clearLegadoAudioQueue()
  flushMusicProgress()
  clearInterval(clock)
  sleepMinutes.value = 0
  ++sequence
  active.value = resolving.value = false
  if (isLegadoAudioSong(current.value)) {
    lrc.value = []
    lrcIdx.value = -1
    lrcLoadedIdx = -1
  }
  ignorePause = true
  audio.value.pause()
  audio.value.removeAttribute('src')
  audio.value.load()
  loadedSong = undefined
  ignorePause = false
  lastKnownPosition = 0
  lastSavedSecond = -1
}
async function resolveTrack(song: Song, from: number, position?: number) {
  abortEntryRequest()
  flushMusicProgress()
  const seq = ++sequence
  const request = new AbortController()
  entryRequest = request
  const a = audio.value
  errText.value = ''
  ignorePause = true
  a.pause()
  a.removeAttribute('src')
  a.load()
  loadedSong = undefined
  resolving.value = true
  lrc.value = []
  lrcIdx.value = -1
  const reasons: string[] = []
  for (let i = from; i < (song.entries?.length || 0); i++) {
    const entry = song.entries![i]
    const legado = isLegadoAudioEntry(entry)
    const lxCatalog = isLxCatalogEntry(entry)
    let savedDirect = false
    sourceIndex.value = i
    try {
      let result:{url:string;rawLrc?:string}
      if(legado)result=await resolveLegadoAudioEntry(entry,request.signal)
      else if(lxCatalog)result=await resolveLxCatalogEntry(entry,quality.value,request.signal)
      else{
        // Retired entries keep their original identity. Only an explicitly
        // saved, valid direct URL can still play; never resolve or guess one.
        const url=legacyDirectUrl(song.url)
        if(i!==0||from!==0||song.entries?.some(e=>isLegadoAudioEntry(e)||isLxCatalogEntry(e))||!url)throw Error('旧音源已停用，收藏记录已保留')
        savedDirect=true
        const inline=typeof song.lrc==='string'&&song.lrc.length<=16000&&/^\s*\[(?:\d{1,3}:\d{2}|[a-z]{1,8}:)/i.test(song.lrc)?song.lrc:undefined
        result={url,...(inline?{rawLrc:inline}:{})}
      }
      if (request.signal.aborted||seq !== sequence) return
      const rawUrl = typeof result?.url === 'string' ? result.url : ''
      if (/\/drm\/|\.m4s(\?|$)/i.test(rawUrl)) {
        reasons.push('该音频受 DRM 保护，浏览器无法直接播放')
        continue
      }
      const url = mediaUrl(rawUrl)
      if (!url) {
        reasons.push(rawUrl ? '该播放地址不受支持' : '暂时没有可用的播放地址')
        continue
      }
      if(lxCatalog&&typeof location!=='undefined'&&new URL(url).origin===location.origin)throw Error('LX 音频需使用独立的公开 HTTPS 音频域名')
      resolving.value = false
      if(lxCatalog)a.crossOrigin='anonymous';else a.removeAttribute('crossorigin')
      loadedSong = song
      a.src = url
      a.load()
      let start = typeof position === 'number' && Number.isFinite(position) ? Math.max(0, position) : 0
      if (!start && (!legado || position === undefined)) start = readChapterPosition(song)
      lastKnownPosition = start
      lastSavedSecond = Math.floor(start)
      saveAudiobookProgress(song, start)
      const begin = () => {
        if (seq !== sequence) return
        if (start > 0) {
          try {
            const max = Number.isFinite(a.duration) ? Math.max(0, a.duration - 0.2) : start
            a.currentTime = Math.min(start, max)
          } catch {
            // Some browsers only allow seeking once metadata is ready.
          }
        }
        void a.play().catch((e) => {
          if (seq === sequence && e.name === 'NotAllowedError') toast('请再点一次播放', 'info')
        })
      }
      if (start > 0 && a.readyState < 1) a.addEventListener('loadedmetadata', begin, { once: true })
      else begin()
      if ((legado||lxCatalog||savedDirect) && typeof result?.rawLrc === 'string') {
        lrcLoadedIdx = cur.value
        lrc.value = parseLrc(result.rawLrc)
        markLrc(a.currentTime)
      }
      return
    } catch (e) {
      if (request.signal.aborted||seq !== sequence) return
      const message = e instanceof Error && e.message ? e.message : '暂时无法播放'
      reasons.push(message)
    }
  }
  ignorePause = false
  loadedSong = undefined
  resolving.value = false
  const unique = [...new Set(reasons.filter(Boolean))]
  errText.value = unique[0] || '暂时没有可用的播放地址'
  toast(errText.value, 'err')
}
export function switchSource(i: number) {
  if (current.value?.entries) void resolveTrack(current.value, i, audio.value.currentTime)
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
  if (!s || Number.isNaN(s)) return '0:00'
  const m = Math.floor(s / 60)
  const r = Math.floor(s % 60)
  return m + ':' + (r < 10 ? '0' : '') + r
}

/** 同一行可能有多个时间标签，逐个展开成独立行 */
export function parseLrc(raw: string): LrcLine[] {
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
        time:
          Number.parseInt(mk[1], 10) * 60 +
          Number.parseInt(mk[2], 10) +
          ms / (mk[3].length === 3 ? 1000 : 100),
        text,
      })
    }
  }
  return out.sort((a, b) => a.time - b.time)
}

function knownDuration(value:unknown):number{
  if(typeof value==='string'){const m=value.match(/^(\d{1,3}):(\d{2})$/);if(m&&Number(m[2])<60)value=Number(m[1])*60+Number(m[2]);else if(/^\d+(?:\.\d+)?$/.test(value))value=Number(value)}
  return typeof value==='number'&&Number.isFinite(value)&&value>0&&value<=86400?value:0
}

export const ok = (u: unknown) => typeof u === 'string' && u.length > 0

/**
 * 保留管理员已有的合法直连列表：JSON 数组或每行歌名|歌手|地址|封面|歌词。
 */
export function parseTracks(raw?: string): Song[] {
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
          ...(knownDuration(x?.duration??x?.interval)?{duration:knownDuration(x?.duration??x?.interval)}:{}),
        }))
        .filter((x) => !!directMediaUrl(x.url))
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
      return {
        name: name || '未知歌曲',
        artist: artist || '未知',
        url: url || '',
        pic: pic || '',
        lrc: lrc || '',
      }
    })
    .filter((x) => !!directMediaUrl(x.url))
}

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

export async function fetchMetingPlaylist(cfg: SiteConfig): Promise<Song[]> {
  const url = metingRequestUrl(cfg)
  if (!url) return []
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6000)
  try {
    const response = await fetch(url, { mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal })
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
        duration: knownDuration(row.duration ?? row.interval) || undefined, anonymousMedia:true, metingMedia:true })
    }
    return list
  } catch { return [] } finally { clearTimeout(timer) }
}

export async function loadLrc(s: Song, index: number) {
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
    const url=directMediaUrl(s.lrc)
    if(!url)return
    const res = await fetch(url,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
    const text = await res.text()
    if (current.value === s) lrc.value = parseLrc(text)
  } catch {
    if (current.value === s) lrc.value = []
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

function playbackDirectUrl(song:Song):string{
  if(song.metingMedia)return metingMediaUrl(song.url)
  if(song.anonymousMedia){
    const url=legacyDirectUrl(song.url)
    return url&&!(typeof location!=='undefined'&&new URL(url).origin===location.origin)?url:''
  }
  return directMediaUrl(song.url)
}
export function show(idx: number, autoplay: boolean, loadMedia = true) {
  const s = list.value[idx]
  if (!s) return
  const prior= current.value
  const priorDuration=prior&&identity(prior)===identity(s)?dur.value:0
  flushMusicProgress()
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
  lastKnownPosition = 0
  lastSavedSecond = -1
  if (loadMedia) {
    if (audio.value) {
      const url = playbackDirectUrl(s)
      if(!url){
        audio.value.pause();audio.value.removeAttribute('src');audio.value.load()
        errText.value=s.metingMedia?'Meting 音频地址不受支持或需要授权':s.anonymousMedia?'LX 音频需使用独立的公开 HTTPS 音频域名':'音频直连地址无效'
        return
      }
      if(s.anonymousMedia||s.metingMedia)audio.value.crossOrigin='anonymous'
      else audio.value.removeAttribute('crossorigin')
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

/** 音频加载失败：同一首重试无意义，往下顺延最多两首，再失败就停住报错 */
let failCount = 0
export function onAudioError() {
  playing.value = false
  if (!list.value.length || !active.value || resolving.value || !audio.value.error) return
  if (current.value?.entries) {
    void resolveTrack(current.value, sourceIndex.value + 1, audio.value.currentTime)
    return
  }
  if(current.value?.metingMedia){
    errText.value='Meting 音频播放失败，请确认播放地址公开可用且允许浏览器访问'
    return
  }
  if (failCount < 2) {
    failCount++
    errText.value = '音源加载失败，正在换一首…'
    play((cur.value + 1) % list.value.length, true)
    return
  }
  errText.value = '音源播放失败，请检查后台音源'
  toast('音源播放失败，请检查后台音源', 'err')
}

export function syncDuration() {
  const a = audio.value
  if (!a||!loadedSong||loadedSong!==current.value||!Number.isFinite(a.duration)||a.duration<=0) return
  dur.value = a.duration
}

export function onPlaying() {
  playing.value = true
  ignorePause = false
  errText.value = ''
  failCount = 0
  const song = current.value
  if (!song) return
  if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
    navigator.mediaSession.metadata = new MediaMetadata({ title: song.name, artist: song.artist })
  }
}

/** 有些条目地址是空的，往后顺延最多 5 个 */
export function play(idx: number, autoplay = true, _tries = 0, position?: number) {
  if (idx < 0 || idx >= list.value.length) return
  abortEntryRequest()
  active.value = true
  resolving.value = false
  ++sequence
  if (list.value[idx].entries) {
    show(idx, false, false)
    void resolveTrack(list.value[idx], 0, position)
    return
  }
  show(idx, autoplay)
}

export function next(fromEnd: boolean) {
  if (!list.value.length) return
  if (mode.value === 'one' && fromEnd && audio.value) {
    audio.value.currentTime = 0
    if (loadedSong) saveAudiobookProgress(loadedSong, 0)
    lastKnownPosition = 0
    lastSavedSecond = 0
    audio.value.play()
    return
  }
  const i =
    mode.value === 'random'
      ? Math.floor(Math.random() * list.value.length)
      : (cur.value + 1) % list.value.length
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

export function toggle() {
  const a = audio.value
  if (!a) return
  if (resolving.value) {
    stop()
    return
  }
  if (!a.getAttribute('src') || a.error) {
    play(cur.value, true)
    return
  }
  if (a.paused) {
    active.value=true
    if(current.value&&!current.value.entries&&lrcLoadedIdx!==cur.value)void loadLrc(current.value,cur.value)
    a.play()
      .then(() => (playing.value = true))
      .catch(() => (playing.value = false))
  } else {
    a.pause()
    playing.value = false
    flushMusicProgress()
  }
}

export function pickSong(i: number) {
  if (i === cur.value && !audio.value?.paused) toggle()
  else play(i)
}

export function cycleMode() {
  mode.value = MODES[(MODES.indexOf(mode.value) + 1) % MODES.length]
}

export function setVol(ratio: number) {
  vol.value = Math.max(0, Math.min(1, ratio))
  muted.value = false
  if (audio.value) {
    audio.value.volume = vol.value
    audio.value.muted = false
  }
}

export function setProgress(ratio: number) {
  const a = audio.value
  if (a?.duration) a.currentTime = Math.max(0, Math.min(1, ratio)) * a.duration
}

export function onBarClick(e: MouseEvent, el: HTMLElement, apply: (r: number) => void) {
  const r = el.getBoundingClientRect()
  apply((e.clientX - r.left) / r.width)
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

export function toggleDrawer(which: 'lrc' | 'list') {
  const next = drawer.value === which ? '' : which
  drawer.value = next
  if (next === 'lrc' && lrcLoadedIdx !== cur.value) {
    const s = list.value[cur.value]
    if (s && !s.entries) void loadLrc(s, cur.value)
  }
}

/** 访客手动翻歌词时暂停自动跟随，3 秒没动再回到当前行 */
export function holdScroll() {
  userScrolling = true
  window.clearTimeout(scrollTimer)
  scrollTimer = window.setTimeout(() => (userScrolling = false), 3000)
}

export function onTimeUpdate() {
  const a = audio.value
  if (!a||!loadedSong||loadedSong!==current.value||!Number.isFinite(a.currentTime)) return
  elapsed.value = a.currentTime
  if(Number.isFinite(a.duration)&&a.duration>0)dur.value=a.duration
  if (lrc.value.length) markLrc(a.currentTime)
  if (a.ended) {
    if (lastSavedSecond !== 0) {
      lastSavedSecond = 0
      lastKnownPosition = 0
      saveAudiobookProgress(loadedSong, 0, { ended: true })
    }
    return
  }
  lastKnownPosition = a.currentTime
  const whole = Math.floor(a.currentTime)
  if (whole !== lastSavedSecond) {
    lastSavedSecond = whole
    saveAudiobookProgress(loadedSong, a.currentTime)
  }
}

// One audio element lives outside route components; never bind its lifetime to the sidebar.
const player = audio.value
player.preload = 'metadata'
/** 部分音频 CDN 做 Referer 防盗链（校验失败回 403 HTML，浏览器会以 ORB 拦截），媒体请求不带 Referer */
// Keep the existing assignment available to browsers supporting this media hint.
;(player as HTMLAudioElement & { referrerPolicy?: string }).referrerPolicy = 'no-referrer'
player.ontimeupdate = onTimeUpdate
player.onplaying = onPlaying
player.onpause = () => {
  playing.value = false
  if (!ignorePause) flushMusicProgress()
}
player.onseeked = () => {
  if (loadedSong && loadedSong === current.value) {
    lastKnownPosition = player.currentTime
    flushMusicProgress()
  }
}
player.onended = () => {
  flushMusicProgress()
  next(true)
}
player.onloadedmetadata = player.ondurationchange = syncDuration
player.onerror = onAudioError
const flushOnHide = () => flushMusicProgress()
window.addEventListener('pagehide', flushOnHide)
window.addEventListener('beforeunload', flushOnHide)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushMusicProgress()
})
watch(muted, (value) => {
  player.muted = value
})
document.addEventListener(
  'play',
  (e) => {
    if (e.target instanceof HTMLVideoElement && !e.target.muted) {
      if (resolving.value) stop()
      else player.pause()
    }
  },
  true,
)
if ('mediaSession' in navigator) {
  try {
    navigator.mediaSession.setActionHandler('nexttrack', () => next(false))
    navigator.mediaSession.setActionHandler('previoustrack', prev)
  } catch {
    /* optional controls */
  }
}

export function applyMusicSettings(cfg: SiteConfig) {
  if (started || active.value) return
  mode.value = (MODES as readonly string[]).includes(cfg.music_play_mode || '')
    ? (cfg.music_play_mode as Mode)
    : 'list'
  const v = Number.parseFloat(cfg.music_volume || '0.7')
  setVol(Number.isFinite(v) ? v : 0.7)
}

export async function start() {
  if (started) return
  let cfg: SiteConfig = {}
  try {
    cfg = await loadSiteConfig()
  } catch {
    errText.value = '音乐配置加载失败'
    return
  }

  if (started || active.value) return
  applyMusicSettings(cfg)
  started = true
  const tracks = parseTracks(cfg.music_tracks)

  autoplay.value = cfg.music_autoplay === 'true'
  loading.value = true
  try {
    if(tracks.length)station.value=tracks
    else {
      const meting = await fetchMetingPlaylist(cfg)
      if (active.value) return
      if (meting.length) station.value = meting
      else {
        const source=(await loadLxSources()).find(row=>row.enabled);if(active.value)return;if(!source){configured.value=false;return}
        const bundle=await loadLxBundle(source);if(active.value)return
        station.value=bundle.catalog.tracks.map(t=>lxTrackToSong(source.id,t))
      }
    }
    if (active.value) return
    list.value = station.value.slice()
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
      // Only a selected, explicitly configured direct track with unknown duration
      // needs a metadata hint. Dynamic LX/Legado never resolve in the background.
      const song=list.value[initial]
      if(song&&!song.entries&&!dur.value){const url=playbackDirectUrl(song);if(url){audio.value.preload='metadata';if(song.anonymousMedia||song.metingMedia)audio.value.crossOrigin='anonymous';else audio.value.removeAttribute('crossorigin');loadedSong=song;audio.value.src=url;audio.value.load()}}
    }
  } catch {
    if (!active.value) errText.value = '音乐加载失败'
  } finally {
    loading.value = false
  }
}
