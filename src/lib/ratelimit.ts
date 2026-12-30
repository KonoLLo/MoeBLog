import type { MiddlewareHandler } from 'hono'
import type { Bindings } from './types'

type Bucket = { count: number; reset: number }

// 单 isolate 内存计数。边缘有多个 isolate，跨节点不精确，只防突发和手滑，不是安全边界。
const buckets = new Map<string, Bucket>()
const MAX_BUCKETS = 5000

function sweep(now: number) {
  for (const [k, b] of buckets) if (now > b.reset) buckets.delete(k)
  if (buckets.size > MAX_BUCKETS) buckets.clear()
}

export function rateLimit(limit = 60, windowMs = 60_000, group?: string): MiddlewareHandler<{ Bindings: Bindings }> {
  return async (c, next) => {
    const now = Date.now()
    if (buckets.size > MAX_BUCKETS / 2) sweep(now)

    const ip = c.req.header('CF-Connecting-IP') ?? 'local'
    const pathname = new URL(c.req.url).pathname
    const parts = pathname.split('/').filter(Boolean)
    const scope =
      parts[0] === 'api' && parts[1]
        ? parts[2]
          ? `api/${parts[1]}/${parts[2]}`
          : `api/${parts[1]}`
        : parts[0] || 'root'
    const key = `${group ?? scope}:${ip}`

    let b = buckets.get(key)
    if (!b || now > b.reset) {
      b = { count: 0, reset: now + windowMs }
      buckets.set(key, b)
    }
    b.count++

    if (b.count > limit) {
      c.header('Retry-After', String(Math.ceil((b.reset - now) / 1000)))
      return c.json({ error: '请求过于频繁，请稍后再试' }, 429)
    }
    await next()
  }
}
