export function isAppleTouch(device = navigator) {
  return /iPhone|iPad|iPod/.test(device.userAgent) ||
    (device.platform === 'MacIntel' && device.maxTouchPoints > 1)
}

export function fitTavern(page: HTMLElement) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
  const original = meta?.content
  const viewport = window.visualViewport
  const limited = isAppleTouch() && original && !/maximum-scale\s*=/i.test(original) ? original + ',maximum-scale=1' : original
  if (meta && limited && limited !== original) meta.content = limited

  const root = document.documentElement
  root.classList.add('tavern-viewport-lock')
  function resize() {
    if (viewport && Math.abs(viewport.scale - 1) > 0.02) return
    // 输入法可能只缩小可见视口，也可能同步缩小布局视口。
    const height = Math.floor(viewport?.height || window.innerHeight)
    if (height <= 0) return
    page.style.setProperty('--tavern-height', height + 'px')
    const top = Math.max(0, Math.round(viewport?.offsetTop ?? 0))
    page.style.setProperty('--tavern-top', top + 'px')
    page.classList.add('overlay-keyboard')
  }
  resize()
  viewport?.addEventListener('resize', resize)
  viewport?.addEventListener('scroll', resize)
  window.addEventListener('resize', resize)
  return () => {
    viewport?.removeEventListener('resize', resize)
    viewport?.removeEventListener('scroll', resize)
    root.classList.remove('tavern-viewport-lock')
    page.style.removeProperty('--tavern-top')
    window.removeEventListener('resize', resize)
    page.classList.remove('overlay-keyboard')
    page.style.removeProperty('--tavern-height')
    if (meta && original && meta.content === limited) meta.content = original
  }
}
