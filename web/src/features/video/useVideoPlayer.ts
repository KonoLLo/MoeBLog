import { computed, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue'
import { qualityKey, rememberQuality, targetBuffer } from './videoQuality'
import { within } from '@/lib/mediaRuntime'
import { videoPoster, type ProgressItem } from './videoHistory'
import { matchesDuration, rememberEdition } from './videoResume'
import { api } from '@/lib/api'
import { toast } from '@/lib/toast'
import { useVideoControls } from './videoControls'
import { canRetryViaProxy, playbackMetrics, startPosition, videoFormat } from './videoPlayback'
import type { ShakaSession } from './shakaSession'
import { useSiteConfig } from '@/lib/siteConfig'

export interface Episode {
  sourceIndex?: number
  name: string
  direct: string
  proxy: string
}

export interface VideoDetail {
  pic?: string | null
  actors?: string | null
  director?: string | null
  area?: string | null
  score?: number | null
  remarks?: string | null
  language?: string | null
  line?: number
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

/**
 * 播放器的全部生命周期都在这里：创建、回退、进度上报、销毁。
 * 页面只持有 detail / epIndex 和展示控件，不直接碰 Shaka 实例。
 *
 * 回退顺序：直连 → 代理 → 交给页面换下一个采集站（onGiveUp）。
 */
export function useVideoPlayer(opts: {
  detail: Ref<VideoDetail | null>
  epIndex: Ref<number>
  onGiveUp: (reason: string) => void
  onProgress: (item: ProgressItem, force: boolean) => void
}) {

  const mode = ref<'' | 'direct' | 'proxy'>('')
  const playerBox = ref<HTMLDivElement>()
  const siteCfg = useSiteConfig()
  const { skipStart, skipEnd, autoNext, seekStep, bind } = useVideoControls(opts.detail)
  const bufferMode = ref(0)
  const stats = ref('')
  const metrics = shallowRef<ReturnType<typeof playbackMetrics>>()
  const settingsOpen = ref(false)
  const showDiagnostics = ref(false)
  const webFull = ref(false)
  const failure = ref('')
  const waitingForPlay = ref(false)
  const video = shallowRef<HTMLVideoElement | null>(null)
  const embeddedActive = ref(false)
  const direct = ref('')
  const episodeKey = computed(() => {
    const d = opts.detail.value
    return d && opts.epIndex.value >= 0 ? JSON.stringify([d.siteId, d.vodId, d.line, opts.epIndex.value]) : ''
  })
  let localActive = false
  let activeEp: Episode | undefined
  let session: ShakaSession | undefined
  let release: (() => void) | undefined
  let flushProgress: (() => void) | undefined
  let playback = 0
  let positionHint = 0
  let durationHint = 0
  let pendingDuration: number | undefined
  const triedSites = new Set<string>()
  let proxyRequest: AbortController | undefined

  function updateMetrics() {
    if (showDiagnostics.value && session && video.value) metrics.value = playbackMetrics(video.value, session.tracks())
  }
  watch(showDiagnostics, open => { if (open) updateMetrics() })
  watch(seekStep, value => session?.setSeekStep(value))
  function localChange(active: boolean) {
    localActive = active
    if (active) {
      embeddedActive.value = false
      session?.clearText()
    }
  }

  async function proxyFor(d: VideoDetail, i: number, ep: Episode, parent = new AbortController().signal) {
    if (videoFormat(ep.direct) === 'dash') throw Error('DASH 仅支持直连')
    if (ep.proxy) return ep.proxy
    const path = '/api/video/detail?compact=1&site=' + d.siteId + '&id=' + encodeURIComponent(d.vodId) + '&line=' + (d.line ?? 0) + '&episode=' + (ep.sourceIndex ?? i)
    const r = await within(parent, 9000, signal => api<Episode>(path, { signal }))
    if (r.name !== ep.name || r.direct !== ep.direct) throw Error('播放地址已更新，请重新打开详情')
    return ep.proxy = r.proxy
  }

  function releaseSession() {
    flushProgress?.()
    flushProgress = undefined
    release?.()
    release = undefined
    session?.destroy()
    session = undefined
    video.value = null
    embeddedActive.value = false
    waitingForPlay.value = false
    mode.value = ''
    stats.value = ''
    metrics.value = undefined
  }

  function destroy(keepScreen = false) {
    playback++
    proxyRequest?.abort()
    proxyRequest = undefined
    releaseSession()
    if (!keepScreen) {
      webFull.value = false
      settingsOpen.value = false
    }
    positionHint = 0
    durationHint = 0
    pendingDuration = undefined
    activeEp = undefined
    direct.value = ''
    failure.value = ''
  }

  function stopWithError(reason: string) {
    const at = currentTime()
    playback++
    releaseSession()
    positionHint = at
    failure.value = reason
  }

  function giveUp(reason: string) {
    const d = opts.detail.value
    if (navigator.onLine === false) return stopWithError('网络已断开，恢复连接后可继续播放')
    if (d) {
      triedSites.add(JSON.stringify([d.siteId, d.vodId, d.line ?? 0]))
      rememberQuality(qualityKey(d), { ms: 0, kbps: 0, stalls: 0, failed: true })
    }
    opts.onGiveUp(reason)
  }

  function isTried(detail: VideoDetail) {
    return triedSites.has(JSON.stringify([detail.siteId, detail.vodId, detail.line ?? 0]))
  }

  /**
   * 有些采集站给的是 /play/xxx、/share/xxx 这种播放页，真实 m3u8 写在页面里。
   * 解一次要跨洋抓那个页面，实测 2.5 秒，所以结果按地址缓存：
   * 进播放页先解首集（warm），点到那集时直接复用。
   */
  const resolveMemo = new Map<string, Promise<Episode>>()

  function resolveEp(raw: Episode): Promise<Episode> {
    if (!/\.(m3u8|mpd|mp4|webm|flv|ts|m4v|mov|ogg)(\?|$)/i.test(String(raw.direct).split('#')[0])) {
      const key = JSON.stringify([opts.detail.value?.siteId, raw.direct, raw.proxy])
      const hit = resolveMemo.get(key)
      if (hit) return hit
      const siteId = opts.detail.value?.siteId
      const p = within(new AbortController().signal, 9000, signal => api<{ direct: string; proxy: string }>(
        '/api/video/resolve?site=' + siteId + '&url=' + encodeURIComponent(raw.direct),
        { signal },
      ))
        .then((r) => ({ ...raw, direct: r.direct, proxy: r.proxy }))
        .catch(() => {
          resolveMemo.delete(key)
          return raw
        })
      if (resolveMemo.size >= 32) resolveMemo.clear()
      resolveMemo.set(key, p)
      return p
    }
    return Promise.resolve(raw)
  }

  /** 点选集之前先把它解出来，省掉首帧前那 2.5 秒等待 */
  function warm(i: number) {
    const raw = opts.detail.value?.episodes[i]
    if (raw) void resolveEp(raw)
  }


  async function play(i: number, startAt = 0, keepTried = false, expectedDuration?: number) {
    const current = opts.detail.value
    const raw = current?.episodes[i]
    if (!raw || !current || !playerBox.value) return
    // 必须在改变集数前提交上一集进度。全屏容器在集间和代理重建时保持挂载。
    destroy(true)
    opts.epIndex.value = i
    if (!keepTried) triedSites.clear()
    positionHint = startAt
    durationHint = expectedDuration ?? 0
    pendingDuration = expectedDuration
    const token = playback
    const began = performance.now()
    const [ep, module] = await Promise.all([resolveEp(raw), import('./shakaSession').catch(() => null)])
    if (token !== playback || !playerBox.value) return
    activeEp = ep
    direct.value = ep.direct
    if (!module) return stopWithError('播放器组件未加载，请检查网络后重试')
    const format = videoFormat(ep.direct)
    if (format === 'unknown') return giveUp('不支持的媒体格式')

    function build(src: string, kind: 'direct' | 'proxy') {
      if (token !== playback || !playerBox.value || !module) return
      let switching = false
      let moving = false
      let firstFrame = 0
      let stalls = 0
      let lastTime = -1
      let advanced = false
      let pausedByUser = false
      let playRequested = false
      let loaded = false
      let watchdog: number | undefined
      let lastPosition = -1
      let lastHeight = 0
      let lastStalls = -1
      let instance: ShakaSession
      const active = () => token === playback && !switching && instance === session
      const fail = (reason: string) => {
        if (!active()) return
        switching = true
        if (firstFrame || currentTime() > 0) positionHint = currentTime()
        durationHint = currentDuration()
        const interrupted = navigator.onLine === false
        releaseSession()
        if (interrupted) return stopWithError('网络已断开，恢复连接后可继续播放')
        if (!canRetryViaProxy(format, kind, true)) return giveUp(reason)
        proxyRequest = new AbortController()
        void proxyFor(current!, i, ep, proxyRequest.signal).then(url => build(url, 'proxy')).catch(() => {
          if (token === playback) giveUp('代理地址不可用')
        })
      }
      try {
        instance = module.createShakaSession({
          box: playerBox.value, direct: ep.direct, url: src,
          buffer: targetBuffer(bufferMode.value, 0, 0), seekStep: seekStep.value,
          startAt: duration => pendingDuration !== undefined && !matchesDuration(pendingDuration, duration)
            ? 0 : startPosition(duration, positionHint, skipStart.value),
          adFilter: () => siteCfg.value.ad_filter_code || '',
          fail: reason => queueMicrotask(() => fail(reason)),
          subtitles: value => { if (active()) embeddedActive.value = value },
        })
      } catch {
        playerBox.value.replaceChildren()
        stopWithError('无法初始化 Shaka，请检查浏览器兼容性或使用外部播放器')
        return
      }
      session = instance
      const media = instance.video
      const unbind = bind(media, instance.host, message => toast(message, 'info'))
      const scope = new AbortController()
      function on(name: string, handle: () => void) {
        media.addEventListener(name, handle, { signal: scope.signal })
      }

      function updateBuffer() {
        if (!active() || !firstFrame) return
        const size = targetBuffer(bufferMode.value, stalls, instance.tracks().bandwidth || 0)
        if (format !== 'file') instance.setBuffer(size)
        stats.value = '起播 ' + firstFrame + ' ms · 等待 ' + stalls + ' 次' +
          (format !== 'file' ? ' · 缓冲目标 ' + size + ' 秒' : '')
      }
      const stopBuffer = watch(bufferMode, updateBuffer)
      function recordQuality() {
        if (!active() || !firstFrame || (lastHeight === media.videoHeight && lastStalls === stalls)) return
        lastHeight = media.videoHeight
        lastStalls = stalls
        const bps = instance.tracks().bandwidth || 0
        rememberQuality(qualityKey(current!), {
          ms: firstFrame, stalls, kbps: Math.round(bps / 1000), failed: false, height: lastHeight,
        })
      }
      on('resize', recordQuality)

      function report(force = false) {
        if (!Number.isFinite(media.duration) || !media.duration || !firstFrame) return
        const position = Math.floor(media.currentTime)
        if (position <= 0 || (!force && position === lastPosition)) return
        lastPosition = position
        opts.onProgress({
          site_name: current!.siteName, video_id: current!.vodId, title: current!.name, cover: videoPoster(current!.pic),
          edition: rememberEdition(current!),
          episode: raw!.name, position_sec: position, duration_sec: Math.floor(media.duration),
        }, force)
      }
      function arm() {
        clearTimeout(watchdog)
        if (!active() || pausedByUser || waitingForPlay.value || advanced) return
        watchdog = window.setTimeout(() => {
          if (!active() || pausedByUser || waitingForPlay.value) return
          if (document.hidden) return arm()
          if (media.paused && firstFrame) return
          fail('长时间无播放进度')
        }, firstFrame ? 14000 : 20000)
      }
      function advance() {
        if (!active() || advanced) return
        advanced = true
        clearTimeout(watchdog)
        if (!current!.episodes[i + 1] || !autoNext.value) {
          report(true)
          if (!current!.episodes[i + 1]) toast('本片播完', 'ok')
          return
        }
        void play(i + 1)
      }
      on('seeking', arm)
      on('seeked', arm)
      on('play', () => {
        playRequested = true
        pausedByUser = false
        waitingForPlay.value = false
        advanced = false
        arm()
      })
      on('waiting', () => {
        if (!moving || media.paused || media.seeking) return
        moving = false
        stalls++
        arm()
      })
      on('playing', () => {
        if (!active()) return
        moving = true
        waitingForPlay.value = false
        if (!firstFrame) {
          firstFrame = Math.max(1, Math.round(performance.now() - began))
          if (autoNext.value) warm(i + 1)
        }
        updateBuffer()
        recordQuality()
        updateMetrics()
        arm()
      })
      on('timeupdate', () => {
        if (!active() || media.paused || media.seeking) return
        const second = Math.floor(media.currentTime)
        if (second !== lastTime) {
          lastTime = second
          arm()
          updateMetrics()
        }
        const tail = skipEnd.value
        if (autoNext.value && tail > 0 && tail < media.duration / 2 && media.duration - media.currentTime <= tail && current!.episodes[i + 1]) advance()
      })
      on('pause', () => {
        if (!active()) return
        if ((loaded || playRequested) && !media.error) {
          pausedByUser = true
          clearTimeout(watchdog)
        }
        report(true)
      })
      on('ended', advance)
      flushProgress = () => report(true)
      const timer = window.setInterval(report, 30000)
      release = () => {
        scope.abort()
        stopBuffer()
        clearInterval(timer)
        clearTimeout(watchdog)
        unbind()
      }
      arm()
      void instance.load(() => localActive).then(async () => {
        if (!active()) return
        if (pendingDuration !== undefined && !matchesDuration(pendingDuration, media.duration)) {
          stopWithError('片长与上次记录不符，请重新选集或从头播放')
          positionHint = durationHint = 0
          pendingDuration = undefined
          return
        }
        pendingDuration = undefined
        loaded = true
        video.value = media
        mode.value = kind
        updateMetrics()
        if (media.paused && !pausedByUser) {
          try {
            await media.play()
          } catch (error) {
            if (!active()) return
            if (error instanceof Error && error.name === 'NotAllowedError') {
              waitingForPlay.value = true
              clearTimeout(watchdog)
            } else if (!(error instanceof Error && error.name === 'AbortError')) fail('无法起播')
          }
        }
      }).catch(() => fail('无法加载视频'))
    }
    build(ep.direct, 'direct')
  }

  function currentTime() {
    const media = session?.video
    return media && media.readyState > 0 ? media.currentTime : positionHint
  }

  function currentDuration() {
    if (pendingDuration !== undefined) return pendingDuration
    const duration = session?.video.duration
    return duration && Number.isFinite(duration) ? duration : durationHint
  }

  function retry() {
    if (opts.epIndex.value >= 0) void play(opts.epIndex.value, currentTime(), false, pendingDuration)
  }

  function tapToPlay() {
    void session?.video.play().catch(() => toast('请点击播放器内的播放按钮', 'info'))
  }

  async function copyLink(kind: 'direct' | 'proxy') {
    const ep = opts.detail.value?.episodes[opts.epIndex.value]
    if (!ep) return '请先选集'
    const target = activeEp || ep
    if (kind === 'proxy' && videoFormat(target.direct) === 'dash') return 'DASH 请使用直链'
    try {
      const text = kind === 'direct' ? target.direct : location.origin + await proxyFor(opts.detail.value!,opts.epIndex.value,target)
      await navigator.clipboard.writeText(text)
      return kind === 'direct' ? '直链已复制' : '代理链接已复制'
    } catch { return '暂时无法复制播放地址' }
  }

  const flush = () => flushProgress?.()
  const flushHidden = () => { if (document.hidden) flush() }
  document.addEventListener('visibilitychange', flushHidden, true)
  window.addEventListener('pagehide', flush, true)
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', flushHidden, true)
    window.removeEventListener('pagehide', flush, true)
    destroy()
  })

  return {
    bufferMode, skipStart, skipEnd, autoNext, seekStep, stats, metrics, settingsOpen, showDiagnostics, webFull,
    mode, video, direct, episodeKey, localChange, embeddedActive, playerBox, waitingForPlay, tapToPlay, failure,
    play, warm, currentTime, currentDuration, destroy, stopWithError, retry, isTried, copyLink,
  }
}
