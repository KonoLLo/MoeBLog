import { abortError, runShared, type SharedEntry } from './abort'
import { requestLane } from './requestBudget'

interface CacheEntry {
  value: unknown
  exp: number
}

const MAX_ENTRIES = 500
const store = new Map<string, CacheEntry>()
const inflight = new Map<string, SharedEntry>()

function prune() {
  if (store.size <= MAX_ENTRIES) return
  const now = Date.now()
  // Expired entries should not displace still-useful results.
  for (const [key, entry] of store) {
    if (entry.exp <= now) store.delete(key)
  }
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value
    if (oldest === undefined) break
    store.delete(oldest)
  }
}

export function cacheGet<T>(key: string): T | undefined {
  const hit = store.get(key)
  if (!hit) return undefined
  if (hit.exp <= Date.now()) {
    store.delete(key)
    return undefined
  }
  // Touch without extending the TTL: keep frequently used results in memory.
  store.delete(key)
  store.set(key, hit)
  return hit.value as T
}

export function cacheSet<T>(key: string, value: T, ttlMs: number): void {
  if (!(ttlMs > 0)) return
  if (store.has(key)) store.delete(key)
  store.set(key, { value, exp: Date.now() + ttlMs })
  prune()
}

export function cacheDelete(key: string): void {
  store.delete(key)
  // Let existing waiters finish, but fresh requests must start a new task.
  inflight.delete(key)
}

export function cacheDeletePrefix(prefix: string): void {
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) store.delete(key)
  }
  for (const key of inflight.keys()) {
    if (key.startsWith(prefix)) inflight.delete(key)
  }
}

export function cacheClear(): void {
  store.clear()
  inflight.clear()
}

/** Read-only inventory. Never invoke loaders or expose pending requests. */
export function cachedKeys(prefix:string) {
  const now=Date.now()
  return Array.from(store).filter(([key,entry])=>key.startsWith(prefix)&&entry.exp>now).map(([key])=>key)
}

/**
 * 带会话内存缓存和并发去重的取数：
 * 命中缓存立即返回；并发请求共用一次源站调用；全部调用者取消时中止底层请求；
 * 失败不写入缓存。
 */
export function cached<T>(
  key: string,
  ttlMs: number,
  loader: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
  shouldCache?: (value: T) => boolean,
): Promise<T> {
  if (signal?.aborted) return Promise.reject(abortError())
  // Keep isolated diagnostics out of reader caches and retain the exact signal.
  if (signal && requestLane(signal)) return loader(signal)
  const hit = cacheGet<T>(key)
  if (hit !== undefined) return Promise.resolve(hit)
  return runShared<T>(
    inflight,
    key,
    async (sharedSignal) => {
      const value = await loader(sharedSignal)
      // An older request may finish after a refresh or after all waiters cancel.
      // Only the currently registered task may write its result to the cache.
      if (inflight.get(key)?.controller.signal === sharedSignal &&
          !sharedSignal.aborted &&
          (shouldCache ? shouldCache(value) : value !== undefined)) {
        cacheSet(key, value, ttlMs)
      }
      return value
    },
    signal,
  )
}

export function hashText(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    // 保留完整码元，否则「一」与「开」等低字节相同的搜索词会命中同一条记录。
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x1000193) >>> 0
  }
  return hash.toString(36)
}

/** 用户主动刷新或切换源时清掉对应范围，正常路由切换则复用 */
export const TTL = {
  sources: 5 * 60_000,
  explore: 5 * 60_000,
  categories: 15 * 60_000,
  search: 2 * 60_000,
  detail: 10 * 60_000,
  content: 15 * 60_000,
  images: 10 * 60_000,
  static: 30 * 60_000,
} as const
