export const PAGE_SIZE = 18
export const CHAPTER_PAGE_SIZE = 60

type MediaBatch<T> = { items: T[]; more: boolean }

/** 普通分页和逐源搜索共用同一套去重、溢出缓存与展示页边界。 */
export function mediaPageBuffer<T>(key: (item: T) => string) {
  const items: T[] = []
  const seen = new Set<string>()
  function append(batch: T[], onAdded?: (item: T) => void) {
    const count = items.length
    for (const item of batch) {
      const id = key(item)
      if (seen.has(id)) continue
      seen.add(id)
      items.push(item)
      onAdded?.(item)
    }
    return items.length - count
  }
  function read(page: number, more: boolean) {
    const end = page * PAGE_SIZE
    return { items: items.slice(end - PAGE_SIZE, end), more: items.length > end || more }
  }
  return { append, read, get length() { return items.length } }
}

/** 每次只取满一个展示页。保留溢出的条目和下一个上游页码，失败后可以从原处重试。 */
export function mediaPages<T>(key: (item: T) => string, grouped = false) {
  let buffer = mediaPageBuffer(key)
  let next = 1, done = false, run = 0, empty = 0
  return async (
    page: number,
    signal: AbortSignal,
    load: (n: number) => Promise<MediaBatch<T>>,
    reset = page === 1,
    onPartial?: (items: T[]) => void,
  ): Promise<MediaBatch<T>> => {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError')
    const token = ++run
    if (reset) {
      buffer = mediaPageBuffer(key)
      next = 1
      done = false
      empty = 0
    }
    const end = page * PAGE_SIZE
    while (buffer.length < end && !done) {
      // 补页前先展示已经到达的条目，包括上一展示页留下的溢出项。
      if (onPartial && buffer.length > end - PAGE_SIZE) onPartial(buffer.read(page, true).items)
      const batch = await load(next)
      if (signal.aborted || token !== run) throw new DOMException('Cancelled', 'AbortError')
      empty = buffer.append(batch.items) ? 0 : empty + 1
      done = !batch.more || empty >= (grouped ? 5 : 2)
      next++
    }
    return buffer.read(page, !done)
  }
}
