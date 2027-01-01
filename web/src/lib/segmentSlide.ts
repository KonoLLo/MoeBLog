import type { ObjectDirective } from 'vue'

// 两个栏目栏共用。窄屏仅在选项被遮挡时横滚，不影响页面纵向位置。
const selected = (bar: HTMLElement) => bar.querySelector<HTMLElement>('button[aria-current], button[aria-pressed="true"]')
const current = new WeakMap<HTMLElement, HTMLElement | null>()

function reveal(bar: HTMLElement, item: HTMLElement | null) {
  if (!item || bar.scrollWidth <= bar.clientWidth) return
  const { left, right } = bar.getBoundingClientRect()
  const rect = item.getBoundingClientRect()
  if (rect.left < left) bar.scrollLeft += rect.left - left
  else if (rect.right > right) bar.scrollLeft += rect.right - right
}

export const vSegmentSlide: ObjectDirective<HTMLElement> = {
  mounted(bar) {
    const to = selected(bar)
    current.set(bar, to)
    reveal(bar, to)
  },
  updated(bar) {
    const from = current.get(bar)
    const to = selected(bar)
    if (from === to) return
    reveal(bar, to)
    current.set(bar, to)
    if (!to || !from || !bar.contains(from) || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const start = from.querySelector('.segment-label')?.getBoundingClientRect()
    const end = to.querySelector('.segment-label')?.getBoundingClientRect()
    if (!start?.width || !end?.width || Math.abs(start.top - end.top) > 4) return
    to.style.setProperty('--segment-x', (start.left - end.left) + 'px')
    to.style.setProperty('--segment-scale', String(start.width / end.width))
  },
}
