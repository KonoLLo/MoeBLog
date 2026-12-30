import { onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'

/** 进度以正文滚出第一行和显示最后一行为起止点，不受评论、侧栏或页脚高度影响。 */
export function usePostReading() {
  const prose = useTemplateRef<HTMLElement>('prose')
  const activeId = ref('')
  const progress = ref(0)
  const wide = window.matchMedia('(min-width: 1181px)')
  const desktop = ref(wide.matches)
  let headings: HTMLElement[] = []
  let frame = 0
  let observer: ResizeObserver | undefined

  function measure() {
    frame = 0
    const root = prose.value
    if (!root) return
    const bounds = root.getBoundingClientRect()
    const offset = parseFloat(getComputedStyle(root).scrollMarginTop) || 0
    const available = document.documentElement.clientHeight - offset
    const travel = bounds.height - available
    const percent = travel > 0 ? (offset - bounds.top) / travel : Number(bounds.bottom <= window.innerHeight)
    progress.value = Math.floor(100 * Math.min(1, Math.max(0, percent)))

    // 每帧只查找穿过导航栏下缘的最后一个标题，避免长文逐个测量。
    let lo = 0, hi = headings.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (headings[mid].getBoundingClientRect().top <= offset + 2) lo = mid + 1
      else hi = mid
    }
    let current = headings[Math.max(0, lo - 1)]
    // 最后几节可能同屏可见。仅在页面已无法继续下滚时优先选中点击的锚点。
    if (headings.length && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1) {
      const target = location.hash && document.getElementById(location.hash.slice(1))
      if (target && headings.includes(target) && target.getBoundingClientRect().top >= offset - 2) current = target
      else if (window.scrollY > 0) current = headings[headings.length - 1]
    }
    activeId.value = current?.id ?? ''
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(measure)
  }
  function layoutChanged() {
    desktop.value = wide.matches
    schedule()
  }

  onMounted(() => {
    const root = prose.value!
    if (root.querySelector('code[data-lang]')) {
      void import('./prism').then(({ highlight }) => {
        if (prose.value === root && root.isConnected) highlight(root)
      }).catch(() => { /* 高亮模块不可用时仍保留可读、可复制的源码。 */ })
    }
    headings = Array.from(root.querySelectorAll<HTMLElement>('h1[id],h2[id],h3[id]'))
      .filter(heading => heading.textContent?.trim() || heading.querySelector('img[alt]'))
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', layoutChanged)
    window.addEventListener('hashchange', schedule)
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(schedule)
      observer.observe(root)
      const article = root.closest('article')
      if (article) observer.observe(article)
    }

    // 直接打开分享链接时，浏览器第一次尝试跳转可能还没有收到正文。
    const id = location.hash.slice(1)
    if (/^s\d+$/.test(id)) root.querySelector('#' + id)?.scrollIntoView({ behavior: 'instant' })
    schedule()
  })
  onBeforeUnmount(() => {
    window.removeEventListener('scroll', schedule)
    window.removeEventListener('resize', layoutChanged)
    window.removeEventListener('hashchange', schedule)
    observer?.disconnect()
    cancelAnimationFrame(frame)
  })

  return { activeId, progress, desktop }
}
