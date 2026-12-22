// 保持旧的整数页码可读，小数部分记录视口顶部在长图内的位置。
export function stripOffset(rows: ArrayLike<Element>) {
  if (!rows.length) return 0
  let lo = 0, hi = rows.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (rows[mid].getBoundingClientRect().bottom <= 0) lo = mid + 1
    else hi = mid
  }
  const {top, height} = rows[lo].getBoundingClientRect()
  const fraction = height > 0 ? Math.max(0, Math.min(0.9999, -top / height)) : 0
  return lo + Math.round(fraction * 10000) / 10000
}

export function swipeStep(dx:number, dy:number, elapsed:number, width:number, rtl:boolean) {
  if (elapsed > 650 || Math.abs(dx) < Math.max(48, width * 0.13) || Math.abs(dx) < Math.abs(dy) * 2) return 0
  return (dx < 0 ? 1 : -1) * (rtl ? -1 : 1)
}

export function nearChapterEnd(index:number, length:number, pages:number) {
  return length > 0 && length - index - Math.max(1, pages) <= Math.min(8, Math.ceil(length * 0.15))
}

/** Canonical zero-based gallery spread, retaining the reader's original image indices. */
export function spreadStart(offset:number, length:number, count:number, singleCover=false) {
  const index = Math.max(0, Math.min(Math.floor(offset), length - 1))
  if (count <= 1) return index
  const base = singleCover && count === 2 ? 1 : 0
  return index < base ? 0 : base + Math.floor((index - base) / count) * count
}

export function spreadEnd(start:number, length:number, count:number, singleCover=false) {
  if (length <= 0) return 0
  const size = singleCover && count === 2 && start === 0 ? 1 : Math.max(1,count)
  return Math.min(length,start+size)
}

export function adjacentSpread(start:number, length:number, count:number, step:number, singleCover=false) {
  if (step > 0) return spreadEnd(start,length,count,singleCover)
  if (step < 0) return start > 0 ? spreadStart(start-1,length,count,singleCover) : -1
  return start
}

/** At the same logical anchor the two grouping modes differ by at most one.
 * Bound temporary retention to their current + next spread union (at most
 * five already-mounted decoded images). Never select an unseen prior page.
 */
export function coverRetainedIndices(anchor:number,length:number,decoded:readonly number[]) {
  const a=spreadStart(anchor,length,2,false), b=spreadStart(anchor,length,2,true)
  const aEnd=spreadEnd(spreadEnd(a,length,2,false),length,2,false)
  const bEnd=spreadEnd(spreadEnd(b,length,2,true),length,2,true)
  const low=Math.min(a,b),high=Math.max(aEnd,bEnd)
  return [...new Set(decoded.filter(i=>Number.isInteger(i)&&i>=low&&i<high))].sort((x,y)=>x-y)
}
