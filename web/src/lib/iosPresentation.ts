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

// iOS 上由网页播放器负责全屏。仅对系统意外接管的全屏事件回退一次，保留画中画。
export function guardInline(video: WebKitVideo) {
  let handled = false
  function restore(event: Event) {
    const mode = video.webkitPresentationMode
    if (mode === 'picture-in-picture') return
    if (event.type === 'webkitendfullscreen' || (mode === 'inline' && !video.webkitDisplayingFullscreen && event.type !== 'webkitbeginfullscreen')) {
      handled = false
      return
    }
    if (handled || (event.type !== 'webkitbeginfullscreen' && mode !== 'fullscreen' && !video.webkitDisplayingFullscreen)) return
    handled = true
    video.playsInline = true
    try {
      if (video.webkitSetPresentationMode) {
        video.webkitSetPresentationMode('inline')
        return
      }
    } catch { /* 旧版内核仍可能提供退出全屏接口 */ }
    try { video.webkitExitFullscreen?.() } catch { /* 宿主可能强制使用系统播放器 */ }
  }
  const events = ['webkitbeginfullscreen', 'webkitpresentationmodechanged', 'webkitendfullscreen']
  for (const name of events) video.addEventListener(name, restore)
  return () => {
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

  function resize() {
    // 保留用户双指缩放，不按缩放后的视口重新排版。
    if (!viewport || Math.abs(viewport.scale - 1) > 0.02) return
    const height = Math.round(viewport.height)
    if (height > 0) {
      page.style.setProperty('--tavern-visible', height + 'px')
      page.classList.add('fits-keyboard')
    }
  }
  resize()
  viewport?.addEventListener('resize', resize)
  window.addEventListener('resize', resize)
  return () => {
    viewport?.removeEventListener('resize', resize)
    window.removeEventListener('resize', resize)
    page.classList.remove('fits-keyboard')
    page.style.removeProperty('--tavern-visible')
    if (meta && original && meta.content === limited) meta.content = original
  }
}
