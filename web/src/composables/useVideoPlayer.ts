import { onBeforeUnmount, ref, type Ref } from 'vue'
import { isAppleTouch } from '@/lib/iosPresentation'
import { qualityKey, rememberQuality, targetBuffer } from '@/lib/videoQuality'
import { within } from '@/lib/mediaRuntime'
import { cloudSyncEnabled, storedUserKey, writeVideoSetting, type ProgressItem } from '@/lib/videoHistory'
import { api, post } from '@/lib/api'
import { toast } from '@/lib/toast'
import { createAdFilteringHlsLoader } from '@/lib/hlsAdFilter'
import { useSiteConfig } from '@/lib/siteConfig'

export interface Episode {
  sourceIndex?: number
  name: string
  direct: string
  proxy: string
}

export interface VideoDetail {
  actors?: string | null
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

/** 播放记录按浏览器存的随机 key 归属，不登录也能续播 */
export function userKey() {
  let k = storedUserKey()
  if (!k) {
    k = crypto.randomUUID()
    if (!writeVideoSetting('moehub_uk', k)) throw new Error('无法保存同步密钥')
  }
  return k
}

/**
 * 播放器的全部生命周期都在这里：创建、回退、进度上报、销毁。
 * 页面只持有 detail / epIndex 和展示控件，不直接碰 ArtPlayer 实例。
 *
 * 回退顺序：直连 → 代理 → 交给页面换下一个采集站（onGiveUp）。
 */
export function useVideoPlayer(opts: {
  detail: Ref<VideoDetail | null>
  epIndex: Ref<number>
  onGiveUp: (reason: string) => void
  onProgress: (item: ProgressItem) => void
}) {
  const mode = ref<'' | 'direct' | 'proxy'>('')
  const playerBox = ref<HTMLDivElement>()
  const siteCfg = useSiteConfig()

  const inlineOnly = isAppleTouch()
  let art: any = null
  let hls: any = null
  let reportTimer: number | undefined
  let playback = 0
  let flushProgress: (() => void) | undefined
  /** 已经试过并放不了的采集站，换源时跳过 */
  let triedSites = new Set<string>()
  const bufferMode = ref(0)
  const skipStart = ref(0)
  const skipEnd = ref(0)
  const stats = ref('')
  let watchdog:number | undefined
  let positionHint = 0
  let activeEp: Episode | undefined

  async function proxyFor(d:VideoDetail,i:number,ep:Episode) {
    if(ep.proxy) return ep.proxy
    const path = '/api/video/detail?compact=1&site='+d.siteId+'&id='+encodeURIComponent(d.vodId)+'&line='+(d.line??0)+'&episode='+(ep.sourceIndex??i)
    const r = await within(new AbortController().signal, 9000, signal => api<Episode>(path, { signal }))
    if(r.name!==ep.name || r.direct!==ep.direct) throw Error('播放地址已更新，请重新打开详情')
    return ep.proxy=r.proxy
  }

  function destroy() {
    flushProgress?.()
    flushProgress = undefined
    playback++
    clearTimeout(watchdog)
    positionHint = 0
    activeEp = undefined
    stats.value = ''
    clearInterval(reportTimer)
    reportTimer = undefined
    try {
      hls?.destroy()
    } catch {
      /* 已销毁 */
    }
    hls = null
    try {
      if (inlineOnly && art?.fullscreenWeb) art.fullscreenWeb = false
      art?.destroy()
    } catch {
      /* 已销毁 */
    }
    art = null
  }

  /** 直连和代理都被源站拒掉时，页面负责退到下一个还没试过的采集站 */
  function giveUp(reason: string) {
    const cur = opts.detail.value?.siteId
    if (cur && opts.detail.value) {
      triedSites.add(cur+':'+(opts.detail.value.line??0))
      if (navigator.onLine !== false) {
        rememberQuality(qualityKey(opts.detail.value), { ms: 0, kbps: 0, stalls: 0, failed: true })
      }
    }
    opts.onGiveUp(reason)
  }

  /** 页面换源时用它判断哪些采集站已经试过并放不了 */
  function isTried(siteId: number,line=0) {
    return triedSites.has(siteId+':'+line)
  }

  /**
   * 有些采集站给的是 /play/xxx、/share/xxx 这种播放页，真实 m3u8 写在页面里。
   * 解一次要跨洋抓那个页面，实测 2.5 秒，所以结果按地址缓存：
   * 进播放页先解首集（warm），点到那集时直接复用。
   */
  const resolveMemo = new Map<string, Promise<Episode>>()

  function resolveEp(raw: Episode): Promise<Episode> {
    if (!/\.(m3u8|mp4|webm|flv|ts|m4v|mov|ogg)(\?|$)/i.test(String(raw.direct).split('#')[0])) {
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

  async function play(i: number, startAt = 0, keepTried = false) {
    const raw = opts.detail.value?.episodes[i]
    if (!raw || !playerBox.value) return
    opts.epIndex.value = i
    mode.value = ''
    if (!keepTried) triedSites = new Set()
    destroy()

    const token = playback
    const began = Date.now()
    let stalls = 0
    positionHint = startAt
    const current = opts.detail.value!
    // 明确的普通视频无需 HLS。未知播放页和 m3u8 仍并行准备解析器。
    const plain = /\.(mp4|webm|mov|m4v|ogg)([?#]|$)/i.test(raw.direct)
    const [ep, { default: Artplayer }, hlsModule] = await Promise.all([
      resolveEp(raw), import('artplayer'), plain ? null : import('hls.js'),
    ])
    if (token !== playback || !playerBox.value) return
    activeEp = ep
    const Hls = hlsModule?.default

    /**
     * 苹果 CMS 给的不止 m3u8，还有 mp4 和浏览器根本放不了的 flv/rmvb。
     * 原来 type 写死 m3u8，mp4 会被 hls.js 当播放列表解析，必然失败。
     * 格式按直链地址判断——代理地址是没有后缀的签名路径，不能拿它猜。
     */
    const fmt = (() => {
      const p = String(ep.direct || '').split(/[?#]/)[0].toLowerCase()
      if (p.endsWith('.m3u8')) return 'm3u8'
      if (/\.(mp4|webm|mov|m4v|ogg)$/.test(p)) return 'video'
      return 'unknown'
    })()

    if (fmt === 'unknown') {
      giveUp('不支持的媒体格式')
      return
    }

    /**
     * iOS Safari/WKWebView 和微信 X5 的内联播放靠元素插入 DOM、开始加载前就存在的
     * HTML 属性；Artplayer 模板自带的 <video> 没有任何内联属性，只设 JS 属性也写不出
     * webkit-playsinline 这种带连字符的属性。之前创建完再 setAttribute 已经晚于插 DOM
     * 和（mp4 直链的）src 赋值，iPhone 上仍会被系统拉进原生全屏。
     */
    const applyInline = (video: HTMLVideoElement | undefined) => {
      if (!video) return
      video.setAttribute('playsinline', 'true')
      video.setAttribute('webkit-playsinline', 'true')
      if (inlineOnly) {
        video.controls = false
        video.removeAttribute('controls')
        video.dataset.inlinePlayer = 'true'
      }
      video.setAttribute('x5-playsinline', '')
      video.setAttribute('x5-video-player-type', 'h5')
      video.playsInline = true
    }

    const build = (src: string, kind: 'direct' | 'proxy') => {
      if (token !== playback || !playerBox.value) return
      let switching = false
      let recovered = false
      let firstFrame = 0
      let moving = false
      let lastTime = -1
      let advanced = false
      const fail = (reason:string) => {
        if (token !== playback || switching || art !== player) return
        switching = true
        clearTimeout(watchdog)
        positionHint = player.video.currentTime || positionHint
        if (kind === 'proxy') return giveUp(reason)
        startAt = positionHint
        hls?.destroy()
        hls = null
        if (inlineOnly && player.fullscreenWeb) player.fullscreenWeb = false
        player.destroy()
        art = null
        const resume = (url:string) => {
          if(token===playback) build(url,'proxy')
        }
        if (ep.proxy) resume(ep.proxy)
        else void proxyFor(current,i,ep).then(resume).catch(()=>{
          if(token===playback) giveUp('代理地址不可用')
        })
      }
      const arm = () => {
        if(switching || token!==playback || !window.setTimeout) return
        clearTimeout(watchdog)
        watchdog=window.setTimeout(()=>{
          if(token!==playback || art!==player || switching) return
          if(document.hidden || player.video.seeking) return arm()
          if (player.video.paused && (firstFrame || (inlineOnly && player.video.readyState >= 1))) return
          fail('长时间无播放进度')
        },firstFrame ? 14000 : 20000)
      }
      // 请求内联播放，但不强制退出宿主接管的全屏，否则部分 iOS 浏览器会暂停。
      const player = new Artplayer({
        container: playerBox.value!,
        url: src,
        type: fmt,
        /** 用 proxy 换掉 Artplayer 默认空 <video>，插入前就带上全部内联播放属性 */
        proxy: () => {
          const video = document.createElement('video')
          applyInline(video)
          return video
        },
        /**
         * 不把起播交给 Artplayer 的 autoplay 选项，改成监听 loadeddata 后再 play()。
         * 原先写成 autoplay:true 时我在隐藏标签页里看到「readyState 恒 0、分片不请求」，
         * 归因给了它——那是误判：隐藏标签页里 Chrome 本来就会挂起 MSE 取流。
         * 结论未证伪也未证实，这里保留事件写法，理由只是时序更明确。
         */
        autoplay: false,
        theme: getComputedStyle(document.documentElement).getPropertyValue('--primary').trim() || '#7c6cf0',
        setting: true,
        playbackRate: true,
        pip: true,
        screenshot: true,
        fullscreen: !inlineOnly,
        fullscreenWeb: true,
        miniProgressBar: true,
        playsInline: true,
        airplay: true,
        customType: {
          m3u8: (video: HTMLVideoElement, url: string) => {
            if (!Hls || !Hls.isSupported()) {
              video.src = url
              return
            }
            const instance = new Hls({
              enableWorker: true,
              maxBufferLength: targetBuffer(bufferMode.value,stalls,0),
              maxMaxBufferLength: 120,
              maxBufferSize: 48 * 1024 * 1024,
              backBufferLength: 25,
              /** 广告是在 hls 解析播放列表之前摘掉的，直连和走代理两条路都覆盖 */
              loader: createAdFilteringHlsLoader(Hls, () => siteCfg.value.ad_filter_code || ''),
            })
            instance.loadSource(url)
            instance.attachMedia(video)
            hls = instance
            instance.on(Hls.Events.ERROR, (_: unknown, data: any) => {
              if (!data.fatal || token !== playback || instance !== hls) return
              if (!recovered && data.type===Hls.ErrorTypes.MEDIA_ERROR) {
                recovered=true
                instance.recoverMediaError()
                return
              }
              fail(data.details || '媒体错误')
            })
          },
        },
      })

      const video = player.video as HTMLVideoElement
      applyInline(video)
      video.addEventListener('loadedmetadata', () => {
        const skip = Math.min(600,Math.max(0,Number(skipStart.value)||0))
        const to = startAt || (skip < video.duration ? skip : 0)
        if (to > 0 && to < video.duration) video.currentTime = to
      },{once:true})
      const advance = () => {
        if (advanced || switching || token !== playback || art !== player) return
        advanced = true
        clearTimeout(watchdog)
        report(true)
        if (!current.episodes[i+1]) return toast('本片播完','ok')
        void play(i+1)
      }
      player.on('video:play', () => {
        if (inlineOnly && token === playback && art === player) arm()
      })
      player.on('video:waiting',()=>{
        if(!moving || token!==playback || art!==player || video.paused || video.seeking) return
        moving=false
        stalls++
        arm()
      })
      player.on('video:playing',()=>{
        if (token!==playback || art!==player || switching) return
        moving=true
        if (!firstFrame) {
          firstFrame=Math.max(1,Date.now()-began)
          warm(i+1)
        }
        const bps = Number(hls?.bandwidthEstimate)||0
        const size = targetBuffer(bufferMode.value,stalls,bps)
        if(hls) hls.config.maxBufferLength=size
        stats.value='起播 '+firstFrame+' ms · 等待 '+stalls+' 次'+(hls?' · 缓冲目标 '+size+' 秒':'')
        rememberQuality(qualityKey(current),{ms:firstFrame,stalls,kbps:Math.round(bps/1000),failed:false})
        arm()
      })
      player.on('video:timeupdate',()=>{
        if (token!==playback || art!==player || switching || video.paused || video.seeking) return
        if (Math.floor(video.currentTime)!==lastTime) {
          lastTime=Math.floor(video.currentTime)
          arm()
        }
        const tail=Math.min(600,Number(skipEnd.value)||0)
        if (tail>0 && tail<video.duration/2 && video.duration-video.currentTime<=tail && current.episodes[i+1]) advance()
      })
      player.on('video:pause', () => { if (art === player) report(true) })
      player.on('ready', () => {
        if (token !== playback || art !== player) return
        applyInline(player.video as HTMLVideoElement)
        mode.value = kind
      })
      // 保留自动续集。浏览器拒绝自动起播时交给播放器的播放按钮。
      player.on('video:loadeddata', () => {
        if (token === playback && art === player && player.video.paused) player.video.play().catch(() => {})
      })

      /** 播完自动接下一集；挂在每个实例上，直连失败退回代理后照样生效 */
      player.on('video:ended',advance)
      player.on('video:error',()=>{if(!hls) fail('源站拒绝播放')})
      art = player
      arm()
      return player
    }

    // 代理回退会替换播放器。始终从当前实例取进度，切源时按原视频身份保存。
    let lastPosition = -1
    let lastCloudPosition = -1
    let lastCloudReport = 0
    const report = (force = false) => {
      const video = art?.video as HTMLVideoElement | undefined
      if (token !== playback || !video || !Number.isFinite(video.duration) || !video.duration) return
      const position = Math.floor(video.currentTime)
      if (position <= 0) return
      if (position !== lastPosition) {
        lastPosition = position
        opts.onProgress({
          site_name: current.siteName, video_id: current.vodId, title: current.name,
          episode: raw.name, position_sec: position, duration_sec: Math.floor(video.duration),
        })
      }
      if (!cloudSyncEnabled() || lastCloudPosition === position || (!force && Date.now() - lastCloudReport < 120_000)) return
      let key: string
      try { key = userKey() } catch { return }
      lastCloudPosition = position
      lastCloudReport = Date.now()
      post('/api/video/progress', {
        key,
        siteName: current.siteName,
        videoId: current.vodId,
        title: current.name,
        episode: raw.name,
        position,
        duration: Math.floor(video.duration),
      }, { keepalive: true }).catch(() => {
        if (lastCloudPosition === position) lastCloudPosition = -1
      })
    }

    build(ep.direct, 'direct')
    flushProgress = () => report(true)
    reportTimer = window.setInterval(() => report(), 30_000)
  }

  /** 换源时用它把当前进度带过去 */
  function currentTime() {
    return (art?.video as HTMLVideoElement | undefined)?.currentTime || positionHint
  }

  async function copyLink(kind: 'direct' | 'proxy') {
    const ep = opts.detail.value?.episodes[opts.epIndex.value]
    if (!ep) return toast('先选一集')
    const target = activeEp || ep
    try {
      const text = kind === 'direct' ? target.direct : location.origin + await proxyFor(opts.detail.value!,opts.epIndex.value,target)
      await navigator.clipboard.writeText(text)
      toast(kind === 'direct' ? '直链已复制' : '代理链接已复制', 'ok')
    } catch { toast('暂时无法复制播放地址','err') }
  }

  function togglePip() {
    if (document.pictureInPictureElement) document.exitPictureInPicture()
    else
      (art?.video as HTMLVideoElement | undefined)
        ?.requestPictureInPicture?.()
        .catch(() => toast('这个浏览器不支持画中画'))
  }

  function toggleFull() {
    if (inlineOnly) {
      if (art) art.fullscreenWeb = !art.fullscreenWeb
      return
    }
    const el = playerBox.value?.parentElement
    if (document.fullscreenElement) document.exitFullscreen()
    else el?.requestFullscreen?.()
  }

  const flush = () => flushProgress?.()
  window.addEventListener('pagehide', flush)
  onBeforeUnmount(() => {
    window.removeEventListener('pagehide', flush)
    destroy()
  })

  return { bufferMode,skipStart,skipEnd,stats,mode, playerBox, play, warm, currentTime, destroy, isTried, copyLink, togglePip, toggleFull }
}
