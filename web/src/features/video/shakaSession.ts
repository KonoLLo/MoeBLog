
import shaka from 'shaka-player/dist/shaka-player.ui-es2021.js'
import 'shaka-player/dist/controls.css'
import { watch } from 'vue'
import { immersive } from '@/lib/immersive'
import { filterHlsResponse } from './hlsAdFilter'
import { mediaType, rangeLabel, videoFormat, type TrackInfo } from './videoPlayback'

// 用 Shaka 的菜单工厂注册一次。切集、修改手势距离重建控件时避免重复挂载。
class PlaybackSettings extends shaka.ui.Element {
  constructor(parent: HTMLElement, controls: shaka.ui.Controls) {
    super(parent, controls)
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('aria-haspopup', 'dialog')
    new shaka.ui.Icon(button, 'M120-640v-80h120v-80h80v240h-80v-80H120Zm280 0v-80h440v80H400ZM120-280v-80h440v80H120Zm520 80v-240h80v80h120v80H720v80h-80Z')
    const label = document.createElement('span')
    label.textContent = '播放设置与诊断'
    button.append(label)
    parent.append(button)
    this.eventManager?.listen(button, 'click', () => {
      controls.hideSettingsMenus()
      const host = controls.getVideoContainer()
      host.querySelector('.shaka-overflow-menu-button')?.setAttribute('aria-expanded', 'false')
      host.dispatchEvent(new CustomEvent('open-video-settings', { bubbles: true }))
    })
  }
}
shaka.ui.OverflowMenu.registerElement('moe_settings', {
  create: (parent, controls) => new PlaybackSettings(parent, controls),
}, false)

// Shaka 重建控制栏时只更新按钮的挂载位置。播放器本身始终留在原来的容器中。
export interface CinemaControls {
  mount: HTMLElement
  show: () => void
  hide: () => void
  menuOpen: () => boolean
}
class CinemaSlot extends shaka.ui.Element {
  constructor(parent: HTMLElement, controls: shaka.ui.Controls) {
    super(parent, controls)
    const mount = document.createElement('div')
    mount.className = 'v-cinema-slot'
    parent.append(mount)
    // 触屏转向和浮层移动会产生一次延迟的 pointerleave。只补偿本次操作中
    // 已排队的隐藏事件，之后仍由 Shaka 处理三秒淡出、暂停和点击收起。
    let visibleSince = -Infinity
    this.eventManager?.listen(controls, 'hidingui', () => {
      if (performance.now() - visibleSince > 300) return
      visibleSince = -Infinity
      queueMicrotask(() => { if (mount.isConnected) controls.showUI() })
    })
    controls.getVideoContainer().dispatchEvent(new CustomEvent<CinemaControls>('cinema-controls', {
      bubbles: true,
      detail: {
        mount,
        show() { visibleSince = performance.now(); controls.showUI() },
        hide() { visibleSince = -Infinity; controls.hideUI() },
        menuOpen: () => controls.anySettingsMenusAreOpen() || controls.anyContextMenusAreOpen(),
      },
    }))
  }
}
shaka.ui.Controls.registerElement('moe_cinema', {
  create: (parent, controls) => new CinemaSlot(parent, controls),
})

// 这个模块只在用户选集后加载，静态资源和视频分片均无需额外的站点探测。
interface ShakaOptions {
  box: HTMLDivElement
  direct: string
  url: string
  buffer: number
  seekStep: number
  startAt: (duration: number) => number
  adFilter: () => string
  fail: (reason: string) => void
  subtitles: (active: boolean) => void
  privateLibrary?: boolean
}

export function createShakaSession(opts: ShakaOptions) {
  if (!shaka.Player.isBrowserSupported()) throw Error('当前浏览器不支持 Shaka 播放')
  const host = document.createElement('div')
  host.className = 'shaka-video-container'
  const video = document.createElement('video')
  video.className = 'shaka-video'
  video.playsInline = true
  video.dataset.inlinePlayer = 'true'
  video.setAttribute('webkit-playsinline', 'true')
  video.setAttribute('x5-playsinline', '')
  video.setAttribute('x5-video-player-type', 'h5')
  video.preload = 'auto'
  host.appendChild(video)
  opts.box.appendChild(host)
  const player = new shaka.Player()
  const ui = new shaka.ui.Overlay(player, host, video)
  let stopped = false
  let loaded = false
  const mobile = ui.isMobile()
  const rotateFullScreen = ui.getConfiguration().enableFullscreenOnRotation
  const accent = 'var(--cinema-accent, var(--primary, #7c6cf0))'
  const quality = shaka.ui.Overlay.TrackLabelFormat.LABEL_OR_LANGUAGE
  ui.configure({
    fullScreenElement: opts.box.parentElement || host,
    enableFullscreenOnRotation: rotateFullScreen && !immersive.value,
    controlPanelElements: [
      ...(mobile ? ['mute'] : ['play_pause', 'mute_volume']), 'time_and_duration', 'spacer',
      'moe_cinema', ...('remote' in video ? ['remote'] : []), 'overflow_menu', 'fullscreen',
    ],
    bigButtons: mobile ? ['play_pause_buffering'] : [],
    overflowMenuButtons: ['moe_settings', 'quality', 'language', 'captions-settings', 'playback_rate', 'picture_in_picture', 'save_video_frame', 'chapter'],
    trackLabelFormat: quality, textTrackLabelFormat: quality,
    playbackRates: [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2],
    playbackRateSliderMax: 2, playbackRateSliderStep: 0.25,
    holdToSpeedUpRate: 3, tapSeekDistance: opts.seekStep, seekOnTaps: mobile,
    doubleClickForFullscreen: !mobile,
    seekBarColors: { played: accent }, volumeBarColors: { level: accent },
  })
  ui.getControls()?.getLocalization()?.changeLocale(['zh', 'en'])
  // 手机在影院中旋转时保留选集和退出入口。普通播放恢复 Shaka 的设备默认值。
  const stopRotationWatch = rotateFullScreen
    ? watch(immersive, on => ui.configure({ enableFullscreenOnRotation: !on }))
    : undefined

  // 让 Shaka 按设备的解码和显示能力自动选择动态范围。限制单资源重试次数，
  // 避免其与站点的直连、代理、换源流程叠加。普通文件仍由 Shaka 管理 src 播放。
  const retryParameters = { maxAttempts: 2, timeout: 12000 }
  player.configure({
    streaming: { bufferingGoal: opts.buffer, bufferBehind: 25, retryParameters },
    manifest: { retryParameters },
  })
  // MSE 在选择首个分片之前指定起点。原生文件要等浏览器读到时长，避免短片误跳到结尾。
  player.addEventListener('canupdatestarttime', () => {
    if (stopped || player.getLoadMode() !== shaka.Player.LoadMode.MEDIA_SOURCE || player.isLive()) return
    const start = opts.startAt(player.seekRange().end)
    if (start > 0) player.updateStartTime(start)
  })
  video.addEventListener('loadedmetadata', () => {
    if (stopped || player.getLoadMode() === shaka.Player.LoadMode.MEDIA_SOURCE) return
    const start = opts.startAt(video.duration)
    if (start > 0) video.currentTime = start
  }, { once: true })
  if (!opts.privateLibrary && videoFormat(opts.direct) === 'hls') {
    player.getNetworkingEngine()?.registerResponseFilter((type, response) => {
      if (type === shaka.net.NetworkingEngine.RequestType.MANIFEST) filterHlsResponse(response, opts.adFilter())
    })
  }
  player.addEventListener('error', (e: Event) => {
    const error = (e as CustomEvent).detail
    if (!stopped && error?.severity === shaka.util.Error.Severity.CRITICAL) opts.fail('播放错误 ' + error.code)
  })
  const reportText = () => {
    if (loaded && !stopped) opts.subtitles(player.getTextTracks().some(t => t.active && t.label !== '本地字幕'))
  }
  player.addEventListener('textchanged', reportText)
  player.addEventListener('trackschanged', reportText)

  return {
    host, video,
    async load(localActive: () => boolean) {
      await player.attach(video, false)
      if (stopped) return
      await player.load(opts.url, null, mediaType(opts.direct))
      if (stopped) return
      if (localActive()) player.selectTextTrack(null)
      loaded = true
      reportText()
    },
    async addSubtitle(url: string, language: string, label: string) {
      if (stopped || !loaded) return
      const track = await player.addTextTrackAsync(url, language, 'subtitles', 'text/vtt', '', label)
      if (!stopped) player.selectTextTrack(track)
    },
    tracks(): TrackInfo {
      if (!loaded || stopped) return {}
      const active = player.getVariantTracks().find(t => t.active)
      const stats = player.getStats()
      return {
        codec: active?.videoCodec || stats.currentCodecs || undefined, audioCodec: active?.audioCodec || undefined,
        range: rangeLabel(active?.videoCodec, active?.hdr),
        fps: active?.frameRate || undefined, bitrate: active?.bandwidth || stats.streamBandwidth,
        bandwidth: active?.bandwidth ? stats.estimatedBandwidth : undefined,
      }
    },
    setBuffer(seconds: number) { player.configure('streaming.bufferingGoal', seconds) },
    setSeekStep(seconds: number) { ui.configure({ tapSeekDistance: seconds }) },
    clearText() { if (loaded) player.selectTextTrack(null) },
    destroy() {
      if (stopped) return
      stopped = true
      stopRotationWatch?.()
      video.pause()
      host.dispatchEvent(new CustomEvent('cinema-controls', { bubbles: true, detail: null }))
      host.remove()
      // Overlay.destroy 同时释放其 Player。每次播放单独挂载，旧实例异步退出不会移除新画面。
      void ui.destroy().catch(() => {})
    },
  }
}
export type ShakaSession = ReturnType<typeof createShakaSession>
