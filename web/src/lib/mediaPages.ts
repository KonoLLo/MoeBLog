export const PAGE_SIZE = 18
export const CHAPTER_PAGE_SIZE = 60

type MediaBatch<T> = { items: T[]; more: boolean }

/** 每次只取满一个展示页。保留溢出的条目和下一个上游页码，失败后可以从原处重试。 */
export function mediaPages<T>(key: (item: T) => string, grouped = false) {
  const items: T[] = []
  const seen = new Set<string>()
  let next = 1, done = false, run = 0, empty = 0
  return async (
    page: number,
    signal: AbortSignal,
    load: (n: number) => Promise<MediaBatch<T>>,
    reset = page === 1,
  ): Promise<MediaBatch<T>> => {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError')
    const token = ++run
    if (reset) {
      items.length = 0
      seen.clear()
      next = 1
      done = false
      empty = 0
    }
    const end = page * PAGE_SIZE
    while (items.length < end && !done) {
      const batch = await load(next)
      if (signal.aborted || token !== run) throw new DOMException('Cancelled', 'AbortError')
      const count = items.length
      for (const item of batch.items) {
        const id = key(item)
        if (seen.has(id)) continue
        seen.add(id)
        items.push(item)
      }
      empty = count === items.length ? empty + 1 : 0
      done = !batch.more || empty >= (grouped ? 5 : 2)
      next++
    }
    return { items: items.slice(end - PAGE_SIZE, end), more: items.length > end || !done }
  }
}
