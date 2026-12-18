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
