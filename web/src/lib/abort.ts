export function abortError(message = '请求已取消'): Error {
  if (typeof DOMException !== 'undefined') return new DOMException(message, 'AbortError')
  const err = new Error(message)
  err.name = 'AbortError'
  return err
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { name?: unknown; code?: unknown }
  return e.name === 'AbortError' || e.code === 20
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError()
}

export function onAbort(signal: AbortSignal | undefined, handler: () => void): () => void {
  if (!signal) return () => undefined
  if (signal.aborted) {
    handler()
    return () => undefined
  }
  signal.addEventListener('abort', handler, { once: true })
  return () => signal.removeEventListener('abort', handler)
}

export function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(abortError())
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      cleanup()
      reject(abortError())
    }
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (v) => {
        cleanup()
        resolve(v)
      },
      (e) => {
        cleanup()
        reject(e)
      },
    )
  })
}

/** 一个操作域的请求控制器：每次发起新请求时旧信号自动中止，离开页面时整体中止 */
export class RequestScope {
  private controller: AbortController | null = null

  get signal(): AbortSignal | undefined {
    return this.controller?.signal
  }

  next(): AbortSignal {
    this.abort()
    this.controller = new AbortController()
    return this.controller.signal
  }

  abort(): void {
    if (!this.controller) return
    this.controller.abort()
    this.controller = null
  }
}

export interface SharedEntry {
  controller: AbortController
  promise: Promise<unknown>
  waiters: number
  settled: boolean
}

/**
 * 同一 key 的并发调用共用一个底层任务。
 * 单个调用者取消只退出自己的等待；所有等待者都取消时才真正中止底层请求。
 */
export function runShared<T>(
  map: Map<string, SharedEntry>,
  key: string,
  fn: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) return Promise.reject(abortError())
  let entry = map.get(key)
  if (!entry) {
    const controller = new AbortController()
    const created: SharedEntry = {
      controller,
      promise: Promise.resolve(),
      waiters: 0,
      settled: false,
    }
    const underlying = fn(controller.signal)
    const tracked = underlying.finally(() => {
      created.settled = true
      if (map.get(key) === created) map.delete(key)
    })
    tracked.catch(() => undefined)
    created.promise = tracked
    map.set(key, created)
    entry = created
  }
  const active = entry
  active.waiters += 1
  return new Promise<T>((resolve, reject) => {
    let done = false
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', handleAbort)
    }
    const handleAbort = () => {
      if (done) return
      done = true
      cleanup()
      active.waiters -= 1
      if (active.waiters <= 0 && !active.settled) {
        if (map.get(key) === active) map.delete(key)
        active.settled = true
        active.controller.abort()
      }
      reject(abortError())
    }
    if (signal) {
      if (signal.aborted) {
        handleAbort()
        return
      }
      signal.addEventListener('abort', handleAbort, { once: true })
    }
    active.promise.then(
      (v) => {
        if (done) return
        done = true
        cleanup()
        active.waiters -= 1
        resolve(v as T)
      },
      (e) => {
        if (done) return
        done = true
        cleanup()
        active.waiters -= 1
        reject(e)
      },
    )
  })
}
