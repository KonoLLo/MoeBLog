/**
 * 悬浮滚动条：滚动时出现、停下约 0.8 秒淡出。观感对齐参考站——
 * 它用的是 OverlayScrollbars（`os-scrollbar` 那套类名就是它的签名）。
 *
 * 这里自己写而不引库：刚做完首屏加载优化，为一个纯视觉件再往包里塞
 * 第三方依赖不划算，而我们要的只有「指示 + 可拖」，库里的横向滚动条、
 * RTL、原生回退、iframe 支持全都用不上。
 *
 * 前提是原生滚动条已在全局隐藏（styles/base.css），否则会同时出现两条。
 * 隐藏原生条不影响滚动能力：滚轮、触摸、键盘、scrollIntoView 照常。
 */

/** 停止滚动多久后淡出 */
const HIDE_AFTER = 800
/** 上下各留的空隙，让滑块不顶到容器边角 */
const PAD = 6
/** 滑块最短高度，内容极长时也不会缩成一个点 */
const MIN_THUMB = 34

export function attachOverlayScroll(scroller: HTMLElement): () => void {
  const el = document.createElement('div')
  el.className = 'os-thumb'
  el.setAttribute('aria-hidden', 'true')
  document.body.appendChild(el)

  const isDoc = scroller === document.documentElement || scroller === document.scrollingElement

  let hideTimer = 0
  let dragging = false
  let dragStartY = 0
  let dragStartScroll = 0

  /** 算出当前该画在哪、多高；不可滚动时返回 null */
  function metrics() {
    const max = scroller.scrollHeight - scroller.clientHeight
    if (max <= 1) return null
    const rect = isDoc ? { top: 0, height: window.innerHeight, right: window.innerWidth } : scroller.getBoundingClientRect()
    const track = rect.height - PAD * 2
    if (track <= MIN_THUMB) return null
    const h = Math.max(MIN_THUMB, (track * scroller.clientHeight) / scroller.scrollHeight)
    const y = PAD + (scroller.scrollTop / max) * (track - h)
    return { top: rect.top, track, y, h, right: isDoc ? 5 : window.innerWidth - rect.right + 3 }
  }

  function render() {
    const m = metrics()
    if (!m) {
      el.classList.remove('on')
      return
    }
    el.style.top = m.top + m.y + 'px'
    el.style.height = m.h + 'px'
    el.style.right = m.right + 'px'
  }

  function show() {
    render()
    el.classList.add('on')
    clearTimeout(hideTimer)
    hideTimer = window.setTimeout(() => {
      if (!dragging) el.classList.remove('on')
    }, HIDE_AFTER)
  }

  function onScroll() {
    show()
  }

  function onDown(e: PointerEvent) {
    dragging = true
    dragStartY = e.clientY
    dragStartScroll = scroller.scrollTop
    el.setPointerCapture(e.pointerId)
    el.classList.add('is-drag')
    e.preventDefault()
  }

  function onMove(e: PointerEvent) {
    if (!dragging) return
    const m = metrics()
    if (!m) return
    const max = scroller.scrollHeight - scroller.clientHeight
    /** 滑块位移换算回滚动距离：轨道可用长度对应可滚动总长度 */
    scroller.scrollTop = dragStartScroll + ((e.clientY - dragStartY) * max) / (m.track - m.h)
    show()
  }

  function onUp() {
    if (!dragging) return
    dragging = false
    el.classList.remove('is-drag')
    show()
  }

  /** 内容变高（图片加载完、列表追加）时滑块尺寸要重算，否则比例是旧的 */
  // 把滑块写入放到下一帧，避免 WebKit 在同一轮尺寸通知中重复布局。
  let resizeFrame = 0
  const ro = new ResizeObserver(() => {
    if (!resizeFrame) resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0
      render()
    })
  })
  ro.observe(scroller)
  for (const c of Array.from(scroller.children)) ro.observe(c)

  scroller.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onScroll)
  el.addEventListener('pointerdown', onDown)
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onUp)
  el.addEventListener('pointerenter', () => clearTimeout(hideTimer))
  el.addEventListener('pointerleave', show)

  render()
  return () => {
    clearTimeout(hideTimer)
    ro.disconnect()
    cancelAnimationFrame(resizeFrame)
    scroller.removeEventListener('scroll', onScroll)
    window.removeEventListener('resize', onScroll)
    el.remove()
  }
}
