// The view and the provider use different page sizes. All offsets are zero based.
export function bookWindow(total:number, size:number, target:number, limit:number, reverse:boolean) {
  const start = (target-1)*limit
  const low = reverse ? Math.max(0,total-start-limit) : start
  const high = reverse ? total-start : Math.min(total,start+limit)
  if (low >= high || size <= 0 || target < 1) return null
  const first = Math.floor(low/size)
  return { first, end: Math.ceil(high/size), from: low-first*size, to: high-first*size }
}

export function newestFirst(items:{name:string}[]) {
  const numbers = items.map(item => item.name.normalize('NFKC').match(/第\s*(\d+)\s*[集章回话]|^\s*(\d+)/))
    .filter(Boolean).map(m => Number(m![1] ?? m![2]))
  return numbers.length < 2 ? null : numbers[0] > numbers[numbers.length-1]
}
