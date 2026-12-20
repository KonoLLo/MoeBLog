export function isAppleTouch(device = navigator) {
  return /iPhone|iPad|iPod/.test(device.userAgent) ||
    (device.platform === 'MacIntel' && device.maxTouchPoints > 1)
}

// 键盘只覆盖聊天窗口。保持进入时的高度，旋转或分屏改变宽度时重新取值。
export function tavernBounds(previous: {width:number; height:number} | undefined, width:number, height:number) {
  if (previous && Math.abs(previous.width - width) <= 1 && height < previous.height) return previous
  return {width, height}
}

export function fitTavern(page: HTMLElement) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
  const original = meta?.content
  const viewport = window.visualViewport
  const limited = original && !/maximum-scale\s*=/i.test(original) ? original + ',maximum-scale=1' : original
  if (meta && limited && limited !== original) meta.content = limited

  const root = document.documentElement
  root.classList.add('tavern-viewport-lock')
  let bounds: ReturnType<typeof tavernBounds> | undefined
  function resize() {
    if (viewport && Math.abs(viewport.scale - 1) > 0.02) return
    // 使用布局视口定尺寸。visualViewport 只用于抵消系统聚焦时的平移。
    const width = window.innerWidth
    const height = window.innerHeight
    if (!width || !height) return
    const next = tavernBounds(bounds, width, height)
    if (!bounds || bounds.height !== next.height) {
      page.style.setProperty('--tavern-height', next.height + 'px')
    }
    bounds = next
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
