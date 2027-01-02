
import shaka from 'shaka-player/dist/shaka-player.ui-es2021.js'
import 'shaka-player/dist/controls.css'
import { shallowRef, watch, type ShallowRef } from 'vue'
import { immersive } from '@/lib/immersive'
import { filterHlsResponse } from './hlsAdFilter'
import { mediaType, rangeLabel, videoFormat, type TrackInfo } from './videoPlayback'

const menuItems = {
  moe_eps: ['选集', 'M120-760h720v80H120zm0 240h400v80H120zm0 240h400v80H120zm480-280 280 180-280 180z'],
  moe_sub: ['字幕', 'M80-800h800v640H80zm80 80v480h640v-480zm80 200h120v80H240zm200 0h280v80H440zM240-360h280v80H240zm360 0h120v80H600z'],
  moe_source: ['换源', 'M120-720h550l-80-80 56-56 176 176-176 176-56-56 80-80H120zm720 480H290l80 80-56 56-176-176 176-176 56 56-80 80h550z'],
  moe_version: ['版本与音轨', 'M40-640l440-220 440 220-440 220zM40-440l90-45 350 175 350-175 90 45-440 220zM40-260l90-45 350 175 350-175 90 45L480-40z'],
  moe_play: ['播放偏好', 'M120-640v-80h120v-80h80v240h-80v-80H120Zm280 0v-80h440v80H400ZM120-280v-80h440v80H120Zm520 80v-240h80v80h120v80H720v80h-80Z'],
  moe_more: ['更多功能', 'M120-540h120v120H120zm300 0h120v120H420zm300 0h120v120H720z'],
  moe_stats: ['播放统计信息', 'M120-120v-320h160v320zm280 0v-720h160v720zm280 0v-520h160v520z'],
  moe_diagnose: ['播放诊断', 'M40-520h200l100-240 180 420 80-180h320v80H650L520-140 340-560l-50 120H40z'],
  moe_copy: ['复制播放地址', 'M120-840h500v80H200v540h-80zm160 160h560v600H280zm80 80v440h400v-440z'],
  moe_external: ['外部播放器', 'M520-840h320v320h-80v-182L430-372l-58-58 330-330H520zM120-760h280v80H200v480h480v-200h80v280H120z'],
} as const
export type PlayerAction = keyof typeof menuItems

// 两个菜单共享入口，点击后由工作区打开同一份设置。Shaka 负责注册和销毁监听。
class PlayerMenuItem extends shaka.ui.Element {
  constructor(parent: HTMLElement, controls: shaka.ui.Controls, action: PlayerAction) {
    super(parent, controls)
    const button = document.createElement('button')
    button.type = 'button'
    button.className = action
    if (!['moe_stats', 'moe_diagnose', 'moe_copy'].includes(action)) button.setAttribute('aria-haspopup', 'dialog')
    new shaka.ui.Icon(button, menuItems[action][1])
    const label = document.createElement('span')
    label.textContent = menuItems[action][0]
    button.append(label)
    parent.append(button)
    this.eventManager?.listen(button, 'click', () => {
      controls.hideSettingsMenus()
      const host = controls.getVideoContainer()
      host.querySelector('.shaka-overflow-menu-button')?.setAttribute('aria-expanded', 'false')
      host.dispatchEvent(new CustomEvent<PlayerAction>('video-action', { bubbles: true, detail: action }))
    })
  }
}
for (const action of Object.keys(menuItems) as PlayerAction[]) {
  shaka.ui.OverflowMenu.registerElement(action, {
    create: (parent, controls) => new PlayerMenuItem(parent, controls, action),
  }, true)
}

// Shaka 重建控制栏时只更新按钮的挂载位置。播放器本身始终留在原来的容器中。
export interface CinemaControls {
  mount: HTMLElement
  center: HTMLElement | null
  saveFrame: () => boolean
  subtitles: ShallowRef<shaka.extern.TextTrack[]>
  selectSubtitle: (id: number) => void
  show: () => void
  hide: () => void
  menuOpen: () => boolean
  closeMenus: () => void
}
class CinemaSlot extends shaka.ui.Element {
  constructor(parent: HTMLElement, controls: shaka.ui.Controls) {
    super(parent, controls)
    const mount = document.createElement('div')
    mount.className = 'v-cinema-slot'
    parent.append(mount)
    const player = controls.getPlayer()
    const subtitles = shallowRef<shaka.extern.TextTrack[]>([])
    const refresh = () => { subtitles.value = player?.getTextTracks().filter(t => t.label !== '本地字幕') ?? [] }
    if (player) {
      this.eventManager?.listen(player, 'trackschanged', refresh)
      this.eventManager?.listen(player, 'textchanged', refresh)
      this.eventManager?.listen(player, 'loaded', refresh)
      refresh()
    }
    // 自定义弹层在 Shaka 外部。弹层展开期间和触屏转向的短暂窗口内保留控件。
    let visibleSince = -Infinity
    this.eventManager?.listen(controls, 'hidingui', () => {
      if (performance.now() - visibleSince > 300 && !controls.anyContextMenusAreOpen() &&
          !mount.closest('.v-work')?.matches('.has-player-panel')) return
      visibleSince = -Infinity
      queueMicrotask(() => { if (mount.isConnected) controls.showUI() })
    })
    controls.getVideoContainer().dispatchEvent(new CustomEvent<CinemaControls>('cinema-controls', {
      bubbles: true,
      detail: {
        mount,
        center: controls.getVideoContainer().querySelector('.shaka-big-buttons-container'),
        subtitles,
        selectSubtitle(id) { player?.selectTextTrack(subtitles.value.find(t => t.id === id) ?? null) },
        saveFrame() {
          if (!controls.canTakeScreenshot()) return false
          controls.takeScreenshot()
          return true
        },
        show() { visibleSince = performance.now(); controls.showUI() },
        hide() { visibleSince = -Infinity; controls.hideUI() },
        menuOpen: () => controls.anySettingsMenusAreOpen() || controls.anyContextMenusAreOpen(),
        closeMenus() { controls.hideSettingsMenus(); controls.hideContextMenus() },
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
      mobile ? 'mute' : 'mute_volume', 'time_and_duration', 'moe_cinema', 'overflow_menu', 'fullscreen',
    ],
    bigButtons: ['play_pause_buffering'],
    showBufferingSpinner: false,
    overflowMenuButtons: ['quality', 'playback_rate', 'language', 'moe_sub', 'captions-style',
      'moe_eps', opts.privateLibrary ? 'moe_version' : 'moe_source', 'moe_play',
      'picture_in_picture', ...('remote' in video ? ['remote'] : []), 'chapter', 'moe_more'],
    contextMenuElements: ['moe_play', 'moe_more', 'loop', 'picture_in_picture', 'copy_video_frame', 'save_video_frame',
      ...(opts.privateLibrary ? [] : ['moe_copy', 'moe_external']), 'moe_stats', 'moe_diagnose'],
    customContextMenu: !mobile,
    menuOpenUntilUserClosesIt: true,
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
