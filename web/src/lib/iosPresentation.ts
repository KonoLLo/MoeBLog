export function isAppleTouch(device = navigator) {
  return /iPhone|iPad|iPod/.test(device.userAgent) ||
    (device.platform === 'MacIntel' && device.maxTouchPoints > 1)
}

type WebKitVideo = HTMLVideoElement & {
  webkitPresentationMode?: string
  webkitDisplayingFullscreen?: boolean
  webkitSetPresentationMode?: (mode: 'inline') => void
  webkitExitFullscreen?: () => void
}

// WebKit 的开始全屏事件可能早于实际转场。先请求内联，转场后仍全屏才用旧接口。
export function guardInline(video: WebKitVideo) {
  let handled = false
  let retry: ReturnType<typeof setTimeout> | undefined
  let fallbackUsed = false
  function clear() {
    clearTimeout(retry)
    handled = false
    fallbackUsed = false
  }
  function fullscreen() {
    return video.webkitPresentationMode !== 'picture-in-picture' &&
      (video.webkitPresentationMode === 'fullscreen' || video.webkitDisplayingFullscreen === true)
  }
  function fallback() {
    const legacy = video.webkitPresentationMode == null && video.webkitDisplayingFullscreen == null
    if (fallbackUsed || (!legacy && !fullscreen())) return
    fallbackUsed = true
    try { video.webkitExitFullscreen?.() } catch { /* 宿主可能强制使用系统播放器 */ }
  }
  function restore(event: Event) {
    if (event.type === 'webkitendfullscreen' || video.webkitPresentationMode === 'picture-in-picture' ||
        (event.type === 'webkitpresentationmodechanged' && !fullscreen())) {
      clear()
      return
    }
    if (handled || (event.type !== 'webkitbeginfullscreen' && !fullscreen())) return
    handled = true
    video.playsInline = true
    retry = setTimeout(fallback, 500)
    try {
      if (video.webkitSetPresentationMode) video.webkitSetPresentationMode('inline')
      else fallback()
    } catch { fallback() }
  }
  const events = ['webkitbeginfullscreen', 'webkitpresentationmodechanged', 'webkitendfullscreen', 'playing']
  for (const name of events) video.addEventListener(name, restore)
  return () => {
    clear()
    for (const name of events) video.removeEventListener(name, restore)
  }
}

// 跨域酒馆不能从父页改输入框。仅在此路由内调整 iOS 的聚焦缩放和可见高度。
export function fitTavern(page: HTMLElement) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
  const original = meta?.content
  const viewport = window.visualViewport
  const limited = original && !/maximum-scale\s*=/i.test(original) ? original + ',maximum-scale=1' : original
  if (meta && limited && limited !== original) meta.content = limited

  const root = document.documentElement
  root.classList.add('tavern-viewport-lock')
  function resize() {
    // 键盘动画中，iOS 既会缩短可视区，也会平移可视区。fixed 的定位基准仍是布局视口。
    if (viewport && Math.abs(viewport.scale - 1) > 0.02) return
    const height = Math.round(viewport?.height ?? window.innerHeight)
    if (height <= 0) return
    const top = Math.max(0, Math.round(viewport?.offsetTop ?? 0))
    page.style.setProperty('--tavern-visible', height + 'px')
    page.style.setProperty('--tavern-top', top + 'px')
    page.classList.add('fits-keyboard')
    page.classList.toggle('keyboard-open', window.innerHeight - height > 90)
  }
  resize()
  viewport?.addEventListener('resize', resize)
  viewport?.addEventListener('scroll', resize)
  window.addEventListener('resize', resize)
  return () => {
    viewport?.removeEventListener('resize', resize)
    viewport?.removeEventListener('scroll', resize)
    root.classList.remove('tavern-viewport-lock')
    page.classList.remove('keyboard-open')
    page.style.removeProperty('--tavern-top')
    window.removeEventListener('resize', resize)
    page.classList.remove('fits-keyboard')
    page.style.removeProperty('--tavern-visible')
    if (meta && original && meta.content === limited) meta.content = original
  }
}
