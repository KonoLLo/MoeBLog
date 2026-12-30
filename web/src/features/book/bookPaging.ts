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

export function canPrepareNext(ratio:number, screens:number, hidden:boolean, saveData:boolean) {
  return !hidden && !saveData && (screens <= 2 || ratio >= 0.45 || (1-ratio)*(screens-1) <= 1.5)
}
