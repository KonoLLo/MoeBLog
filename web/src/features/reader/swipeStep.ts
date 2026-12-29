export function swipeStep(dx:number, dy:number, elapsed:number, width:number, rtl:boolean) {
  if (elapsed > 650 || Math.abs(dx) < Math.max(48, width * 0.13) || Math.abs(dx) < Math.abs(dy) * 2) return 0
  return (dx < 0 ? 1 : -1) * (rtl ? -1 : 1)
}
