export function bounded(value:number) {
  return Number.isFinite(value) ? Math.max(0,Math.min(1,value)) : 0
}

export function pageMetrics(box: Pick<HTMLElement,'clientWidth'|'scrollWidth'|'scrollLeft'>) {
  const width = Math.max(1,box.clientWidth)
  const total = Math.max(1,Math.round(box.scrollWidth / width))
  const index = Math.max(0,Math.min(total - 1,Math.round(box.scrollLeft / width)))
  return {width,total,index,ratio:index / Math.max(1,total - 1)}
}

export function pageLeft(ratio:number, box: Pick<HTMLElement,'clientWidth'|'scrollWidth'|'scrollLeft'>) {
  const {width,total} = pageMetrics(box)
  return Math.round(bounded(ratio) * (total - 1)) * width
}

// 重排前保存当前屏中第一个起始位置可见的段落，跨页长段落使用进度比例兜底。
export function visibleParagraph(box:HTMLElement, paged:boolean, height:number) {
  const bounds = box.getBoundingClientRect()
  const left = bounds.left - 1
  for (const el of box.querySelectorAll('p,li,h1,h2,h3,h4,blockquote,img')) {
    const rect = el.getClientRects()[0]
    if (!rect || !rect.height) continue
    if (paged ? rect.left >= bounds.right - 1 : rect.top >= height) break
    if (paged ? rect.left >= left : rect.top >= 60) {
      if (!paged && rect.top > height / 2) return
      if (paged && rect.top > bounds.top + bounds.height / 2) return
      return {el,top:rect.top}
    }
  }
}

export function canPrepareNext(ratio:number, screens:number, hidden:boolean, saveData:boolean) {
  return !hidden && !saveData && (screens <= 2 || ratio >= 0.45 || (1-ratio)*(screens-1) <= 1.5)
}
