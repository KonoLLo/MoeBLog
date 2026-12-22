import { runShared, throwIfAborted, type SharedEntry } from './abort'

const keyCache = new Map<string, { key: string; exp: number }>()
const keyPending = new Map<string, SharedEntry>()

/** 台湾小说网的图床（img.cuoceng.com）会把 WebP 标成 application/octet-stream，Safari 下不显示，需走本站代理修正类型 */
export function needsImageProxy(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase()
    return host === 'cuoceng.com' || host.endsWith('.cuoceng.com')
  } catch {
    return false
  }
}

async function proxyKey(url: string, signal?: AbortSignal): Promise<string> {
  const host = new URL(url).origin
  const cached = keyCache.get(host)
  if (cached && cached.exp > Date.now()) return cached.key
  return runShared(
    keyPending,
    host,
    async (sharedSignal) => {
      const r = await fetch('/api/read/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base: url, referer: '' }),
        signal: sharedSignal,
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d?.error || '申请封面代理失败')
      const ttl = Number(d.ttl) > 0 ? Number(d.ttl) : 600
      const key = String(d.key)
      keyCache.set(host, { key, exp: Date.now() + Math.max(30, ttl - 60) * 1000 })
      return key
    },
    signal,
  )
}

export async function proxiedImageSrc(url: string, signal?: AbortSignal): Promise<string> {
  throwIfAborted(signal)
  if (!needsImageProxy(url)) return url
  const key = await proxyKey(url, signal)
  throwIfAborted(signal)
  return `/proxy/fetch?k=${encodeURIComponent(key)}&u=${encodeURIComponent(url)}`
}
