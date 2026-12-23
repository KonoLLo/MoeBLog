import { raceAbort } from './abort'

/** 同时最多六个源，哪个完成就补下一个，不让单个慢源卡住整批。 */
export async function runSources<T, R>(
  sources: readonly T[],
  signal: AbortSignal,
  fetchSource: (source: T) => Promise<R>,
  accept: (result: R, source: T) => void = () => {},
) {
  let next = 0
  async function worker() {
    while (!signal.aborted && next < sources.length) {
      const source = sources[next++]
      let result: R
      try {
        result = await fetchSource(source)
      } catch {
        continue // 单源不可用时保留其余源的结果
      }
      if (!signal.aborted) accept(result, source)
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, sources.length) }, worker))
}

/** 只留下一章，消费后立即移交给阅读请求。签名地址不持久化。 */
export class NextChapter<T> {
  private entry?: { key: string; controller: AbortController; task: Promise<T | undefined>; at: number }
  private readonly maxAge: number

  constructor(maxAge = 60_000) {
    this.maxAge = maxAge
  }

  abort() {
    this.entry?.controller.abort()
    this.entry = undefined
  }

  prepare(key: string, load: (signal: AbortSignal) => Promise<T>) {
    this.abort()
    const controller = new AbortController()
    this.entry = { key, controller, at: Date.now(), task: load(controller.signal).catch(() => undefined) }
  }

  async take(key: string, signal: AbortSignal, load: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const entry = this.entry
    if (signal.aborted) throw new DOMException('已取消', 'AbortError')
    if (!entry || entry.key !== key || Date.now() - entry.at > this.maxAge) {
      this.abort()
      return raceAbort(load(signal), signal)
    }
    this.entry = undefined
    const cancel = () => entry.controller.abort()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const value = await raceAbort(entry.task, signal)
      if (signal.aborted) throw new DOMException('已取消', 'AbortError')
      return value ?? raceAbort(load(signal), signal)
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
}
