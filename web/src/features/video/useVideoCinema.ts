import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import { confirmState } from '@/lib/confirm'
import { immersive } from '@/lib/immersive'
import type { CinemaControls } from './shakaSession'
import { readVideoSetting, writeVideoSetting } from './videoHistory'

type Tab = 'eps' | 'src'
const pinKey = 'video.cinema.pinned'

export function useVideoCinema(sideTab: Ref<Tab>, epsMenu: Ref<boolean>, settingsOpen: Ref<boolean>, webFull: Ref<boolean>) {
  const cinema = ref(false)
  const drawerOpen = ref(false)
  const clean = ref(false)
  const entry = ref<HTMLButtonElement>()
  const main = ref<HTMLElement>()
  const side = ref<HTMLElement>()
  const slot = shallowRef<CinemaControls | null>(null)
  const wide = window.matchMedia('(min-width: 960px) and (min-height: 500px)')
  const compact = window.matchMedia('(max-width: 600px)')
  const canPin = ref(wide.matches)
  const narrow = ref(compact.matches)
  const preferPin = ref(readVideoSetting(pinKey) === 'true')
  const pinned = computed(() => drawerOpen.value && canPin.value && preferPin.value)
  // 小屏和加载失败时把入口留在顶部，避免挤掉 Shaka 的进度、音量和全屏控件。
  const toolbar = computed(() => narrow.value ? null : slot.value?.mount)
  let scrollTop = 0

  function attachControls(event: Event) {
    slot.value = (event as CustomEvent<CinemaControls | null>).detail
    if (!slot.value) clean.value = false
  }
  function wake() {
    clean.value = false
    slot.value?.show()
  }
  function hideControls() {
    closePanel()
    slot.value?.hide()
    clean.value = true
  }
  function resized() {
    canPin.value = wide.matches
    narrow.value = compact.matches
    if (cinema.value) wake()
  }
  function togglePin() {
    if (!canPin.value) return
    preferPin.value = !preferPin.value
    writeVideoSetting(pinKey, String(preferPin.value))
    wake()
  }
  function closePanel() {
    epsMenu.value = false
    if (!drawerOpen.value) return
    const restore = side.value?.contains(document.activeElement)
    drawerOpen.value = false
    wake()
    if (restore) void nextTick(() => main.value?.querySelector<HTMLElement>('.v-cinema-' + sideTab.value)?.focus({ preventScroll: true }))
  }
  function dismissFloating() {
    if (!pinned.value) closePanel()
  }
  function toggleTab(tab: Tab) {
    if (drawerOpen.value && sideTab.value === tab) return closePanel()
    sideTab.value = tab
    drawerOpen.value = true
    wake()
  }
  function onPlayerClick(event: MouseEvent) {
    if (!drawerOpen.value || !(event.target instanceof Element)) return
    if (event.target.closest('.video-touch-lock')) closePanel()
    else if (event.target.closest('.shaka-overflow-menu-button, .shaka-fullscreen-button, .v-settings-trigger')) dismissFloating()
  }
  function openSources() {
    webFull.value = false
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    sideTab.value = 'src'
    if (cinema.value) {
      drawerOpen.value = true
      wake()
    } else void nextTick(() => side.value?.scrollIntoView({ block: 'nearest' }))
  }
  function enter() {
    scrollTop = window.scrollY
    epsMenu.value = false
    cinema.value = true
    immersive.value = true
    drawerOpen.value = preferPin.value && canPin.value
    void nextTick(() => {
      main.value?.focus({ preventScroll: true })
      wake()
    })
  }
  function leave() {
    cinema.value = false
    immersive.value = false
    clean.value = drawerOpen.value = epsMenu.value = false
    void nextTick(() => {
      if (!entry.value) return
      window.scrollTo({ top: scrollTop, behavior: 'instant' })
      entry.value.focus({ preventScroll: true })
    })
  }
  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || confirmState.value?.open || document.fullscreenElement) return
    if (slot.value?.menuOpen()) return
    if (settingsOpen.value) settingsOpen.value = false
    else if (webFull.value) webFull.value = false
    else if (clean.value) wake()
    else if (epsMenu.value) epsMenu.value = false
    else if (drawerOpen.value) closePanel()
    else if (cinema.value) leave()
    else return
    event.preventDefault()
  }
  watch([settingsOpen, webFull], ([settings, full], [wasOpen]) => {
    if (settings || full) dismissFloating()
    // 对话框关闭时，等播放器解除 inert，再恢复 Shaka 控件和键盘操作。
    if (wasOpen && !settings) void nextTick(() => {
      if (slot.value?.mount.isConnected) slot.value.show()
    })
  })
  onMounted(() => {
    document.addEventListener('keydown', escape)
    wide.addEventListener('change', resized)
    compact.addEventListener('change', resized)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('keydown', escape)
    wide.removeEventListener('change', resized)
    compact.removeEventListener('change', resized)
    if (cinema.value) immersive.value = false
  })
  return {
    cinema, entry, main, side, drawerOpen, canPin, pinned, toolbar, clean,
    attachControls, enter, leave, closePanel, dismissFloating, toggleTab, openSources, togglePin, hideControls, wake, onPlayerClick,
  }
}
