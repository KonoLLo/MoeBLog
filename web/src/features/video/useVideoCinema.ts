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
  const canPin = ref(wide.matches)
  const preferPin = ref(readVideoSetting(pinKey) === 'true')
  const pinned = computed(() => drawerOpen.value && canPin.value && preferPin.value)
  const toolbar = computed(() => slot.value?.mount)
  const center = computed(() => slot.value?.center)
  let scrollTop = 0

  // 控件栏在宽屏上有最大宽度，转屏和折叠按钮也会改变锚点。
  watch(toolbar, (mount, _, cleanup) => {
    const bar = mount?.closest<HTMLElement>('.shaka-bottom-controls')
    const player = bar?.closest<HTMLElement>('.player')
    const grid = player?.closest<HTMLElement>('.v-grid')
    if (!bar || !player || !grid || !mount) return
    const measure = () => {
      const bounds = player.getBoundingClientRect()
      const rect = bar.getBoundingClientRect()
      if (!rect.height) return
      grid.style.setProperty('--menu-bottom', Math.round(bounds.bottom - rect.top + 6) + 'px')
      const gear = bar.querySelector('.shaka-overflow-menu-button')?.getBoundingClientRect()
      if (player.querySelector('.shaka-context-menu:not(.shaka-hidden)')) slot.value?.closeMenus()
      for (const [name, selector] of Object.entries({
        gear: '.shaka-overflow-menu-button', eps: '.v-cinema-eps', src: '.v-cinema-src', sub: '.v-subtitle',
      })) {
        const button = bar.querySelector(selector)?.getBoundingClientRect()
        const right = button?.width ? button.right : gear?.right ?? rect.right
        grid.style.setProperty('--' + name + '-right', Math.max(6, Math.round(bounds.right - right - 6)) + 'px')
      }
    }
    const observer = new ResizeObserver(measure)
    for (const el of [player, bar, mount]) observer.observe(el)
    cleanup(() => {
      observer.disconnect()
      for (const key of ['menu-bottom','gear-right','eps-right','src-right','sub-right']) grid.style.removeProperty('--' + key)
    })
  }, { flush: 'post' })

  function onContextMenu(event: MouseEvent) {
    const host = main.value?.querySelector('.shaka-controls-container')
    const menu = host?.querySelector<HTMLElement>('.shaka-context-menu:not(.shaka-hidden)')
    if (!menu || !host || !(event.target instanceof Node) || !host.contains(event.target)) return
    dismissFloating()
    settingsOpen.value = false
    wake()
    // Shaka 的默认高度只计算了鼠标一侧。先测量完整菜单，再移进可见画面。
    const rect = host.getBoundingClientRect()
    const top = Math.max(0, -rect.top) + 6
    const bar = host.querySelector('.shaka-bottom-controls')?.getBoundingClientRect()
    const bottom = Math.min(bar?.top ?? rect.bottom, window.innerHeight) - rect.top - 6
    const space = Math.max(0, Math.floor(bottom - top))
    menu.style.maxHeight = space + 'px'
    menu.classList.remove('v-two-columns')
    if (menu.scrollHeight > menu.clientHeight && rect.width >= 328) menu.classList.add('v-two-columns')
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    const w = menu.offsetWidth
    const h = menu.offsetHeight
    const left = x + w + 6 > rect.width && x >= rect.width / 2 ? x - w : x
    const above = y + h > bottom && y - top > bottom - y
    menu.style.right = menu.style.bottom = 'auto'
    menu.style.left = Math.max(6, Math.min(left, rect.width - w - 6)) + 'px'
    menu.style.top = Math.max(top, Math.min(above ? y - h : y, bottom - h)) + 'px'
    menu.scrollTop = 0
  }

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
    settingsOpen.value = false
    if (drawerOpen.value && sideTab.value === tab) return closePanel()
    sideTab.value = tab
    drawerOpen.value = true
    wake()
  }
  function onPlayerClick(event: MouseEvent) {
    if (!(event.target instanceof Element)) return
    if (event.target.closest('.shaka-bottom-controls') && !event.target.closest('.v-cinema-actions')) {
      settingsOpen.value = false
      if (slot.value?.menuOpen() && !event.target.closest('.shaka-overflow-menu-button')) slot.value.closeMenus()
    }
    if (!drawerOpen.value) return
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
    if (settings !== wasOpen) void nextTick(() => {
      if (slot.value?.mount.isConnected) slot.value.show()
    })
  })
  onMounted(() => {
    document.addEventListener('keydown', escape)
    wide.addEventListener('change', resized)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('keydown', escape)
    wide.removeEventListener('change', resized)
    if (cinema.value) immersive.value = false
  })
  return {
    cinema, entry, main, side, drawerOpen, canPin, pinned, toolbar, center, slot, clean,
    attachControls, enter, leave, closePanel, dismissFloating, toggleTab, openSources, togglePin, hideControls, wake, onPlayerClick, onContextMenu,
  }
}
