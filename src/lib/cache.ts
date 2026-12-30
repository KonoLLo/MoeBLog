import type { Bindings } from './types'

interface MemEntry {
  value: unknown
  freshUntil: number
  staleUntil: number
}

/**
 * isolate 内短缓存：先挡住高频重复读取，KV 失败时还能用旧值兜底。
 * fresh 只有十几秒，跨 isolate 的后台更新最多延迟这么久生效。
 */
const memCache = new Map<string, MemEntry>()
// 仅共享已完成的值。请求中断后，属于该请求的 Promise 可能永远无法完成。
let requestLoads = new WeakMap<Bindings, Map<string, Promise<unknown>>>()

// 配置失效时切换在途请求表。旧读取仍可返回给原调用方，但不能重新填充已清理的缓存。
// 只隔离在途请求，其他键已完成的内存缓存和 KV 不受影响。
function detachPendingReads(): void {
  requestLoads = new WeakMap()
}

const MAX_MEM_ENTRIES = 256
const MEM_FRESH_MS = 15_000
const MEM_STALE_MS = 120_000

function remember(key: string, value: unknown, ttlSec: number): void {
  memCache.delete(key)
  if (memCache.size >= MAX_MEM_ENTRIES) memCache.delete(memCache.keys().next().value!)
  const now = Date.now()
  const ttlMs = Math.max(0, ttlSec * 1000)
  memCache.set(key, {
    value,
    freshUntil: now + Math.min(ttlMs, MEM_FRESH_MS),
    staleUntil: now + Math.min(ttlMs, MEM_STALE_MS),
  })
}

function staleValue(key: string): { hit: true; value: unknown } | { hit: false } {
  const entry = memCache.get(key)
  if (entry && Date.now() < entry.staleUntil) return { hit: true, value: entry.value }
  return { hit: false }
}

export interface CacheOptions<T> {
  shouldCache?: (value: T) => boolean
  /** 仅在实例内复用，整个读写流程均不访问 KV。 */
  memoryOnly?: boolean
}

/**
 * 读缓存优先。
 * KV 写额度只有 1000/天，所以只用在「读多写少、变化慢」的地方：
 * 站点配置、分类标签这类。写入失败不影响返回。
 * 同一请求内相同键只回源一次。不同请求并发冷读时，在写 KV 前再次检查内存。
 */
export async function cached<T>(
  env: Bindings,
  key: string,
  ttlSec: number,
  load: () => Promise<T>,
  opts?: CacheOptions<T>,
): Promise<T> {
  const mem = memCache.get(key)
  if (mem && Date.now() < mem.freshUntil) return mem.value as T

  const generation = requestLoads
  let inflight = generation.get(env)
  if (!inflight) generation.set(env, inflight = new Map())
  const pending = inflight.get(key)
  if (pending) return pending as Promise<T>

  const task = (async () => {
    const kv = opts?.memoryOnly ? undefined : env.CACHE
    if (kv) {
      try {
        const hit = await kv.get(key, 'json')
        if (hit != null) {
          if (generation === requestLoads) remember(key, hit, ttlSec)
          return hit as T
        }
      } catch {
        const fallback = staleValue(key)
        if (fallback.hit) return fallback.value as T
      }
    }

    const refreshed = memCache.get(key)
    if (refreshed && Date.now() < refreshed.freshUntil) return refreshed.value as T
    const value = await load()
    const shouldStore = !opts?.shouldCache || opts.shouldCache(value)
    if (shouldStore && generation === requestLoads) {
      const existing = memCache.get(key)
      if (existing && Date.now() < existing.freshUntil) return existing.value as T
      remember(key, value, ttlSec)
      if (kv) {
        try {
          await kv.put(key, JSON.stringify(value), { expirationTtl: ttlSec })
        } catch {
          // 写失败不影响本次返回
        }
      }
    }
    return value
  })()
  inflight.set(key, task)
  try {
    return (await task) as T
  } finally {
    inflight.delete(key)
  }
}

/**
 * 高频、且允许各边缘节点各自为政的结果走 Worker Cache API，不走 KV。
 *
 * 免费档 KV 每天只有 1000 次写入额度。聚合搜索现在由浏览器按 6 个站一批
 * 并发发出，一次冷搜索就要写 3~5 个键，用 KV 的话几百次搜索就把额度吃光了；
 * Cache API 没有每日写入上限，代价只是各节点缓存互相看不见。
 */
export async function cacheJson<T>(
  /** 只用到 waitUntil。写成结构化类型是因为全局 ExecutionContext 在 workers-types 和 DOM 里同名不同义 */
  ctx: { waitUntil(promise: Promise<unknown>): void },
  key: string,
  ttlSec: number,
  load: () => Promise<T>,
  opts?: CacheOptions<T>,
): Promise<T> {
  const req = new Request('https://moehub-cache.internal/' + encodeURIComponent(key))

  try {
    const hit = await caches.default.match(req)
    if (hit) return (await hit.json()) as T
  } catch {
    // 缓存读失败就当没有
  }

  const data = await load()
  if (opts?.shouldCache && !opts.shouldCache(data)) return data

  try {
    ctx.waitUntil(
      caches.default.put(
        req,
        new Response(JSON.stringify(data), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${ttlSec}` },
        }),
      ).catch(() => undefined),
    )
  } catch {
    // 写失败不影响本次返回
  }

  return data
}

async function removeCacheKey(kv: KVNamespace, key: string) {
  try {
    await kv.delete(key)
  } catch (error) {
    if (key !== 'site-config') throw error
    // 删除额度与写入额度分开计算。仅删除失败时才用短期空值替换旧站点配置。
    await kv.put(key, 'null', { expirationTtl: 60 })
  }
}

/** 数据变了就清掉对应缓存键。 */
export async function invalidate(env: Bindings, key: string): Promise<void> {
  detachPendingReads()
  memCache.delete(key)
  const kv = env.CACHE
  if (!kv) return
  try {
    await removeCacheKey(kv, key)
  } catch {
    // 忽略
  }
}

// A primary D1 row is authoritative across isolates. KV propagation is eventual,
// so it cannot guarantee that withdrawn articles stop appearing.
export function blogRevisionUpdate(env: Bindings): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO site_config (key, value, updated_at) VALUES ('_blog_revision', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).bind(crypto.randomUUID(), Math.floor(Date.now() / 1000))
}

export async function cachedBlog<T>(
  env: Bindings, ctx: { waitUntil(promise: Promise<unknown>): void },
  key: string, ttl: number, load: () => Promise<T>, options?: CacheOptions<T>,
): Promise<T> {
  const revision = await env.DB.prepare("SELECT value FROM site_config WHERE key = '_blog_revision'").first<{ value: string }>()
  return cacheJson(ctx, 'blog-d1-v2:' + (revision?.value || 'initial') + ':' + key, ttl, load, options)
}

export async function invalidatePrefix(env: Bindings, prefix: string): Promise<void> {
  if (!prefix) return
  if (prefix.startsWith('blog-posts:')) {
    // Blog results use the primary D1 revision. Old KV keys expire naturally.
    await blogRevisionUpdate(env).run()
    return
  }
  detachPendingReads()
  for (const key of memCache.keys()) {
    if (key.startsWith(prefix)) memCache.delete(key)
  }
  const kv = env.CACHE
  if (!kv) return
  try {
    let cursor: string | undefined
    do {
      const page = await kv.list({ prefix, cursor, limit: 1000 })
      const keys = page.keys
      if (keys.length) {
        await Promise.all(keys.map((key) => kv.delete(key.name).catch(() => undefined)))
      }
      cursor = page.list_complete ? undefined : page.cursor
    } while (cursor)
  } catch {
    // 忽略
  }
}

/** 后台一键清缓存：清空 KV 里的站点配置、源清单、首页/豆瓣等全部缓存键。 */
export async function clearCaches(env: Bindings): Promise<string[]> {
  detachPendingReads()
  memCache.clear()
  await blogRevisionUpdate(env).run()
  const kv = env.CACHE
  if (!kv) return ['blog-posts:revision']

  const names = new Set<string>([
    'site-config',
    'blog-meta:v2',
    'comic-sources-v4',
    'comic-sources-public-v5',
    'read-sources-public-v3',
    'read-sources-public-v4',
    'proxy-rules',
    'openlist-token',
    'video-home',
    'video-sites-v2',
    'img-config',
    'cover-urls',
  ])

  try {
    let cursor: string | undefined
    do {
      const page = await kv.list(cursor ? { cursor, limit: 1000 } : { limit: 1000 })
      for (const key of page.keys) names.add(key.name)
      cursor = page.list_complete ? undefined : page.cursor
    } while (cursor)
  } catch {
    // list 不可用时至少清掉已知的固定缓存键
  }

  const cleared: string[] = ['blog-posts:revision']
  for (const name of names) {
    try {
      await removeCacheKey(kv, name)
      cleared.push(name)
    } catch {
      // 单个键清理失败不阻塞其余缓存清理
    }
  }
  return cleared
}
