import type { Context } from 'hono'
import type { Bindings } from '../../lib/types'
import { cached } from '../../lib/cache'
import { getSecret } from '../../lib/secret'
import { CHROME_UA } from './sites'
import {
  b64urlDecode,
  b64urlEncode,
  fetchWithTimeout,
  readBoundedBody,
  withIdleStreamTimeout,
  parsePublicHttpUrl,
  safeEqual,
} from '../../lib/net'
import { isPublicHost } from '../../../shared/validation/publicHost'

type Env = { Bindings: Bindings }

const enc = new TextEncoder()

function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.+$/, '')
}

async function hmac(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload))
  let bin = ''
  for (const b of new Uint8Array(sig)) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function makeStreamKey(
  env: Bindings,
  db: D1Database,
  url: string,
  referer: string,
  ttlSec = 6 * 3600,
  extraHosts: string[] = [],
): Promise<string> {
  const u = parsePublicHttpUrl(url)
  if (!u) throw new Error('播放地址不合法')
  const hosts = new Set<string>([normalizeHost(u.hostname)])
  for (const raw of extraHosts) {
    const h = normalizeHost(raw)
    if (h && isPublicHost(h)) hosts.add(h)
  }
  const list = [...hosts].sort()
  const exp = Math.floor(Date.now() / 1000) + ttlSec
  const sig = await hmac(await getSecret(env, db, 'stream'), `${url}|${referer}|${exp}|${list.join(',')}`)
  return b64urlEncode(JSON.stringify({ u: url, r: referer, e: exp, s: sig, h: list }))
}

interface StreamKey {
  base: string
  referer: string
  exp: number
  hosts: string[]
}

export async function parseStreamKey(env: Bindings, db: D1Database, key: string): Promise<StreamKey | null> {
  try {
    const o = JSON.parse(b64urlDecode(key))
    if (typeof o.u !== 'string' || typeof o.e !== 'number' || typeof o.s !== 'string') return null
    if (o.e < Math.floor(Date.now() / 1000)) return null

    const referer = typeof o.r === 'string' ? o.r : ''
    const base = parsePublicHttpUrl(o.u)
    if (!base) return null
    if (referer && !parsePublicHttpUrl(referer)) return null

    let hosts: string[]
    let payload: string
    if (Array.isArray(o.h)) {
      const set = new Set<string>()
      for (const raw of o.h) {
        if (typeof raw !== 'string') return null
        const h = normalizeHost(raw)
        if (!h || !isPublicHost(h)) return null
        set.add(h)
      }
      hosts = [...set].sort()
      if (!hosts.length) return null
      payload = `${o.u}|${referer}|${o.e}|${hosts.join(',')}`
    } else {
      hosts = [normalizeHost(base.hostname)]
      payload = `${o.u}|${referer}|${o.e}`
    }

    const expect = await hmac(await getSecret(env, db, 'stream'), payload)
    if (!safeEqual(expect, o.s)) return null
    return { base: o.u, referer, exp: o.e, hosts }
  } catch {
    return null
  }
}

/**
 * 代理规则：一条域名对应一组覆写头。
 * referer / origin / user_agent 三列以前只写不读，等于后台摆着三个没用处的输入框；
 * 现在由 handleStream 按目标域名取最长匹配后真正下发，用来救那些
 * 「非浏览器 UA 一律 403」或「Referer 必须填死某个页面」的采集站。
 */
interface ProxyRule {
  domain: string
  referer: string | null
  origin: string | null
  user_agent: string | null
}

export async function loadRules(env: Bindings): Promise<ProxyRule[]> {
  return cached(env, 'proxy-rules', 3600, async () => {
    const { results } = await env.DB.prepare(
      'SELECT domain, referer, origin, user_agent FROM proxy_rules ORDER BY LENGTH(domain) DESC, id',
    ).all<ProxyRule>()
    return (results ?? []).map((r) => ({ ...r, domain: String(r.domain).toLowerCase() }))
  })
}

export function matchRule(rules: ProxyRule[], host: string): ProxyRule | null {
  const h = host.toLowerCase()
  return rules.find((r) => h === r.domain || h.endsWith('.' + r.domain)) ?? null
}

function isPlaylist(u: URL, ct: string): boolean {
  return u.pathname.toLowerCase().endsWith('.m3u8') || /mpegurl/i.test(ct)
}

function resolvePlaylistUri(raw: string, base: URL): URL | null {
  try {
    const abs = new URL(raw, base)
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return null
    if (!isPublicHost(abs.hostname)) return null
    return abs
  } catch {
    return null
  }
}

async function rewritePlaylist(
  env: Bindings,
  db: D1Database,
  text: string,
  base: URL,
  parsed: StreamKey,
): Promise<string> {
  const discovered = new Set<string>()
  const lines = text.split('\n')

  for (const line of lines) {
    const t = line.trim()
    if (!t) continue
    if (t.startsWith('#')) {
      const m = line.match(/URI="([^"]+)"/)
      if (m) {
        const abs = resolvePlaylistUri(m[1], base)
        if (abs) discovered.add(normalizeHost(abs.hostname))
      }
    } else {
      const abs = resolvePlaylistUri(t, base)
      if (abs) discovered.add(normalizeHost(abs.hostname))
    }
  }

  const ttl = Math.max(60, Math.min(6 * 3600, parsed.exp - Math.floor(Date.now() / 1000)))
  const childKey = await makeStreamKey(env, db, base.toString(), parsed.referer, ttl, [
    ...parsed.hosts,
    ...discovered,
  ])

  const wrap = (raw: string) => {
    const abs = resolvePlaylistUri(raw, base)
    if (!abs) return raw
    return `/proxy/stream/${childKey}?u=${encodeURIComponent(abs.toString())}`
  }

  return lines
    .map((line) => {
      const t = line.trim()
      if (!t) return line
      if (t.startsWith('#')) {
        const m = line.match(/URI="([^"]+)"/)
        return m ? line.replace(m[1], wrap(m[1])) : line
      }
      return wrap(t)
    })
    .join('\n')
}

export async function handleStream(c: Context<Env>) {
  const key = c.req.param('key') ?? ''
  if (!key) return c.json({ error: '缺少播放密钥' }, 400)
  const parsed = await parseStreamKey(c.env, c.env.DB, key)
  if (!parsed) return c.json({ error: '播放链接无效或已过期' }, 403)

  const base = new URL(parsed.base)
  const raw = c.req.query('u')
  let target: URL | null
  try {
    target = raw ? new URL(raw) : base
  } catch {
    return c.json({ error: '地址无效' }, 400)
  }
  const safeTarget = parsePublicHttpUrl(target.toString())
  if (!safeTarget) return c.json({ error: '不允许代理内网地址' }, 403)
  if (!parsed.hosts.includes(normalizeHost(safeTarget.hostname))) {
    return c.json({ error: '地址超出授权范围' }, 403)
  }
  target = safeTarget

  const rules = await loadRules(c.env)
  const rule = matchRule(rules, target.hostname)
  if (rules.length && !rule) {
    return c.json({ error: '域名不在白名单' }, 403)
  }

  const playlistByHint = isPlaylist(target, '')
  const range = c.req.header('Range')
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return c.json({ error: 'Range 格式无效' }, 416)
  const defaultReferer = parsed.referer || target.toString()
  const sensitive = /[?&](?:token|key|auth|sign|signature|session|password)=/i
  const canConsiderCache = !playlistByHint && !range && !sensitive.test(target.toString()) && !sensitive.test(rule?.referer || defaultReferer)
  const variant = new URLSearchParams({ u: target.toString(), r: rule?.referer || defaultReferer, ua: rule?.user_agent || CHROME_UA, o: rule?.origin || '' })
  const cacheKey = new Request('https://edge-proxy.invalid/stream-v2?' + variant, { method: 'GET' })
  const cache = caches.default

  if (canConsiderCache) {
    try {
      const hit = await cache.match(cacheKey)
      if (hit) return hit
    } catch {
      // 缓存不可用就走源站
    }
  }

  let current = target
  let upstream: Response | null = null
  const MAX_REDIRECTS = 4
  const headerDeadline = Date.now() + 25_000

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const hopRule = matchRule(rules, current.hostname)
    if (rules.length && !hopRule) return c.json({ error: '域名不在白名单' }, 403)

    const headers = new Headers()
    headers.set('User-Agent', hopRule?.user_agent || CHROME_UA)
    headers.set('Accept', '*/*')
    headers.set('Referer', hopRule?.referer || defaultReferer)
    if (hopRule?.origin) headers.set('Origin', hopRule.origin)
    if (range) headers.set('Range', range)

    if (Date.now() >= headerDeadline) return c.json({ error: '源站响应超时' }, 502)
    let res: Response
    try {
      res = await fetchWithTimeout(current.toString(), { headers, redirect: 'manual' }, Math.max(1, headerDeadline - Date.now()))
    } catch {
      return c.json({ error: '源站连不上' }, 502)
    }

    const location = res.headers.get('location')
    if ([301, 302, 303, 307, 308].includes(res.status) && location) {
      if (hop === MAX_REDIRECTS) {
        res.body?.cancel().catch(() => undefined)
        return c.json({ error: '重定向次数过多' }, 502)
      }
      let next: URL
      try {
        next = new URL(location, current)
      } catch {
        res.body?.cancel().catch(() => undefined)
        return c.json({ error: '重定向地址无效' }, 502)
      }
      const checked = parsePublicHttpUrl(next.toString())
      if (!checked) {
        res.body?.cancel().catch(() => undefined)
        return c.json({ error: '不允许代理内网地址' }, 403)
      }
      if (rules.length && !matchRule(rules, checked.hostname)) {
        res.body?.cancel().catch(() => undefined)
        return c.json({ error: '域名不在白名单' }, 403)
      }
      res.body?.cancel().catch(() => undefined)
      current = checked
      continue
    }
    upstream = res
    break
  }

  if (!upstream) return c.json({ error: '源站连不上' }, 502)
  if (!upstream.ok && upstream.status !== 206) {
    void upstream.body?.cancel().catch(() => undefined)
    return c.json({ error: `源站返回 ${upstream.status}` }, 502)
  }

  const ct = upstream.headers.get('Content-Type') ?? ''
  const playlist = isPlaylist(current, ct)

  if (playlist) {
    let text: string
    try { text = new TextDecoder().decode(await readBoundedBody(upstream, 2 * 1024 * 1024)) }
    catch { return c.json({ error: '播放列表过大或响应超时' }, 502) }
    const body = await rewritePlaylist(c.env, c.env.DB, text, current, parsed)
    return new Response(body, {
      headers: {
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    })
  }

  if (/text\/html/i.test(ct)) {
    void upstream.body?.cancel().catch(() => undefined)
    return c.json({ error: '源站返回的是网页，不是播放地址' }, 502)
  }

  // 只缓存明确大小的小分片，整部电影或 Range 请求不 tee、不全量缓冲。
  const contentLength = upstream.headers.get('Content-Length')
  const size = contentLength === null ? NaN : Number(contentLength)
  const control = upstream.headers.get('Cache-Control') || ''
  const ages = [...control.matchAll(/(?:s-maxage|max-age)\s*=\s*(\d+)/gi)].map(m => Number(m[1]))
  const smallCacheable = canConsiderCache && current.toString() === target.toString() && upstream.status === 200 && Number.isSafeInteger(size) && size > 0 && size <= 8 * 1024 * 1024 &&
    !upstream.headers.has('Set-Cookie') && !upstream.headers.has('Vary') && !upstream.headers.has('Expires') &&
    !/\b(?:no-store|private|no-cache)\b/i.test(control) && ages.every(age => age >= 600) &&
    !sensitive.test(current.toString())
  let mediaBody: BodyInit | null = null
  if (smallCacheable) {
    try { mediaBody = await readBoundedBody(upstream, 8 * 1024 * 1024, 30_000) }
    catch { return c.json({ error: '视频分片过大或响应超时' }, 502) }
  } else if (upstream.body) mediaBody = withIdleStreamTimeout(upstream.body)
  const out = new Response(mediaBody, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') ?? 'video/mp2t',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'; frame-ancestors 'none'",
      'Accept-Ranges': 'bytes',
      'Cache-Control': smallCacheable ? 'public, max-age=600' : 'private, no-store',
      ...(upstream.headers.get('Content-Range') ? { 'Content-Range': upstream.headers.get('Content-Range')! } : {}),
      ...(mediaBody instanceof ArrayBuffer ? { 'Content-Length': String(mediaBody.byteLength) } : contentLength ? { 'Content-Length': contentLength } : {}),
    },
  })

  if (smallCacheable) {
    try { c.executionCtx.waitUntil(cache.put(cacheKey, out.clone()).catch(() => undefined)) } catch {}
  }

  return out
}
