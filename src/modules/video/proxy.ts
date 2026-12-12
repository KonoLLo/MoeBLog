import type { Context } from 'hono'
import type { Bindings } from '../../lib/types'
import { getSecret } from '../../lib/secret'

type Env = { Bindings: Bindings }

const enc = new TextEncoder()

function bytesToB64url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64urlEncode(str: string): string {
  return bytesToB64url(enc.encode(str))
}

function b64urlDecode(s: string): string {
  const b = s.replace(/-/g, '+').replace(/_/g, '/')
  const pad = b + '='.repeat((4 - (b.length % 4)) % 4)
  const bin = atob(pad)
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

async function hmac(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload))
  return bytesToB64url(new Uint8Array(sig))
}

/**
 * 生成播放密钥。只对主播放地址签一次名，整张播放列表共用这一个 key，
 * 分片的实际地址放在查询参数里 —— 这样重写 m3u8 时不用给几百个分片各算一次 HMAC。
 */
export async function makeStreamKey(env: Bindings, db: D1Database, url: string, referer: string, ttlSec = 6 * 3600): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSec
  const sig = await hmac(await getSecret(env, db, 'stream'), `${url}|${referer}|${exp}`)
  return b64urlEncode(JSON.stringify({ u: url, r: referer, e: exp, s: sig }))
}

interface StreamKey {
  base: string
  referer: string
}

export async function parseStreamKey(env: Bindings, db: D1Database, key: string): Promise<StreamKey | null> {
  try {
    const o = JSON.parse(b64urlDecode(key))
    if (typeof o.u !== 'string' || typeof o.e !== 'number' || typeof o.s !== 'string') return null
    if (o.e < Math.floor(Date.now() / 1000)) return null

    const referer = typeof o.r === 'string' ? o.r : ''
    const expect = await hmac(await getSecret(env, db, 'stream'), `${o.u}|${referer}|${o.e}`)
    if (expect !== o.s) return null

    const u = new URL(o.u)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null

    return { base: o.u, referer }
  } catch {
    return null
  }
}

/** 分片地址必须和主播放地址同域，且落在同一个目录前缀下 */
function withinBase(target: URL, base: URL): boolean {
  if (target.host !== base.host) return false
  const dir = base.pathname.slice(0, base.pathname.lastIndexOf('/') + 1)
  return target.pathname.startsWith(dir)
}

/** 域名白名单。只在配置了规则时才强制检查；没配就只靠签名保护。 */
async function domainAllowed(env: Bindings, host: string): Promise<boolean> {
  const { results } = await env.DB.prepare('SELECT domain FROM proxy_rules').all<{ domain: string }>()
  const rules = (results ?? []).map((r) => r.domain.toLowerCase())
  if (!rules.length) return true

  const h = host.toLowerCase()
  return rules.some((d) => h === d || h.endsWith('.' + d))
}

function isPlaylist(u: URL): boolean {
  return u.pathname.toLowerCase().endsWith('.m3u8')
}

/** 重写播放列表：相对路径转绝对，再指向代理 */
function rewritePlaylist(text: string, base: URL, key: string): string {
  const wrap = (raw: string) => {
    let abs: URL
    try {
      abs = new URL(raw, base)
    } catch {
      return raw
    }
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return raw
    return `/proxy/stream/${key}?u=${encodeURIComponent(abs.toString())}`
  }

  return text
    .split('\n')
    .map((line) => {
      const t = line.trim()
      if (!t) return line
      if (t.startsWith('#')) {
        // #EXT-X-KEY / #EXT-X-MAP 这类带 URI="..." 的标签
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
  let target: URL
  try {
    target = raw ? new URL(raw) : base
  } catch {
    return c.json({ error: '地址无效' }, 400)
  }

  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return c.json({ error: '只支持 http/https' }, 400)
  }
  if (!withinBase(target, base)) {
    return c.json({ error: '地址超出播放列表范围' }, 403)
  }
  if (!(await domainAllowed(c.env, target.hostname))) {
    return c.json({ error: '域名不在白名单' }, 403)
  }

  const playlist = isPlaylist(target)
  const range = c.req.header('Range')
  const cacheKey = new Request(target.toString(), { method: 'GET' })
  const cache = caches.default

  // 分片走缓存（不带 Range 时）。m3u8 不缓存，它变化频繁。
  if (!playlist && !range) {
    const hit = await cache.match(cacheKey)
    if (hit) return hit
  }

  const headers = new Headers()
  headers.set('User-Agent', 'Mozilla/5.0 (compatible; MoeBLog/1.0)')
  headers.set('Accept', '*/*')
  if (parsed.referer) headers.set('Referer', parsed.referer)
  if (range) headers.set('Range', range)

  let upstream: Response
  try {
    upstream = await fetch(target.toString(), { headers, redirect: 'follow' })
  } catch {
    return c.json({ error: '源站连不上' }, 502)
  }

  if (!upstream.ok && upstream.status !== 206) {
    return c.json({ error: `源站返回 ${upstream.status}` }, 502)
  }

  if (playlist) {
    const text = await upstream.text()
    const body = rewritePlaylist(text, target, key)
    return new Response(body, {
      headers: {
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      },
    })
  }

  const out = new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') ?? 'video/mp2t',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600',
      'Access-Control-Allow-Origin': '*',
      ...(upstream.headers.get('Content-Range') ? { 'Content-Range': upstream.headers.get('Content-Range')! } : {}),
      ...(upstream.headers.get('Content-Length') ? { 'Content-Length': upstream.headers.get('Content-Length')! } : {}),
    },
  })

  // 只有完整的 200 响应才进缓存，206 分段响应不缓存
  if (upstream.status === 200 && !range) {
    c.executionCtx.waitUntil(cache.put(cacheKey, out.clone()))
  }

  return out
}
