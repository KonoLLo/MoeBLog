import type { Context } from 'hono'
import type { Bindings } from '../../lib/types'
import { cached } from '../../lib/cache'
import { getSecret } from '../../lib/secret'
import { CHROME_UA } from './sites'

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

/**
 * 分片、密钥、嵌套播放列表经常落在主地址的目录之外，甚至换到另一个 CDN 域名
 * （AES-128 的 key 尤其如此）。原来按「同域 + 同目录前缀」收口，红牛这类带
 * EXT-X-KEY 的源必 403。改成 MoonTVPlus 的做法：只挡内网字面量，其余靠签名。
 */
function isPublicHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[(.*)\]$/, '$1')
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return false
  if (h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80') || h === '::1') return false

  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!m) return true
  const [a, b] = [Number(m[1]), Number(m[2])]
  if (a === 0 || a === 10 || a === 127) return false
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if (a === 100 && b >= 64 && b <= 127) return false
  return true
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

/**
 * 整份规则进 KV 而不是每个分片查一次 D1：一次播放要拉几十上百个分片，
 * 每个分片一趟 D1 查询既慢又没必要。后台写规则时会主动清这个键。
 */
async function loadRules(env: Bindings): Promise<ProxyRule[]> {
  return cached(env, 'proxy-rules', 600, async () => {
    const { results } = await env.DB.prepare(
      'SELECT domain, referer, origin, user_agent FROM proxy_rules ORDER BY LENGTH(domain) DESC, id',
    ).all<ProxyRule>()
    return (results ?? []).map((r) => ({ ...r, domain: String(r.domain).toLowerCase() }))
  })
}

/** 按域名取规则。列表已按域名长度倒序，第一个命中就是最精确的那条 */
function matchRule(rules: ProxyRule[], host: string): ProxyRule | null {
  const h = host.toLowerCase()
  return rules.find((r) => h === r.domain || h.endsWith('.' + r.domain)) ?? null
}

/** 后缀是 .m3u8，或源站明说 mpegurl。有些 CDN 给 m3u8 挂的是 text/plain */
function isPlaylist(u: URL, ct: string): boolean {
  return u.pathname.toLowerCase().endsWith('.m3u8') || /mpegurl/i.test(ct)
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
  if (!isPublicHost(target.hostname)) {
    return c.json({ error: '不允许代理内网地址' }, 403)
  }
  const rules = await loadRules(c.env)
  const rule = matchRule(rules, target.hostname)
  /** 没配任何规则时不做域名限制，只靠签名保护；一旦配了就必须命中 */
  if (rules.length && !rule) {
    return c.json({ error: '域名不在白名单' }, 403)
  }

  const playlistByHint = isPlaylist(target, '')
  const range = c.req.header('Range')
  const cacheKey = new Request(target.toString(), { method: 'GET' })
  const cache = caches.default

  // 分片走缓存（不带 Range 时）。m3u8 不缓存，它变化频繁。
  if (!playlistByHint && !range) {
    const hit = await cache.match(cacheKey)
    if (hit) return hit
  }

  const headers = new Headers()
  headers.set('User-Agent', rule?.user_agent || CHROME_UA)
  headers.set('Accept', '*/*')
  /**
   * Referer 优先级：后台规则写死的 > 签名里带的 > 播放地址本身。
   * 兜底用播放地址而不是采集站接口域名，是因为 CDN 校验的是媒体域名，
   * 签 api_url 的 origin 过去等于没带。
   */
  headers.set('Referer', rule?.referer || parsed.referer || target.toString())
  if (rule?.origin) headers.set('Origin', rule.origin)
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

  const ct = upstream.headers.get('Content-Type') ?? ''
  const playlist = isPlaylist(target, ct)

  /** 以重定向后的地址为基准算相对路径：不少 CDN 会 302 到别的域名，用请求地址拼必 404 */
  const realBase = upstream.url ? new URL(upstream.url) : target

  if (playlist) {
    const text = await upstream.text()
    const body = rewritePlaylist(text, realBase, key)
    return new Response(body, {
      headers: {
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      },
    })
  }

  /** 解播放页失败时源站会回 HTML，喂给 hls.js 只会得到一句看不懂的解析错误 */
  if (/text\/html/i.test(ct)) {
    return c.json({ error: '源站返回的是网页，不是播放地址' }, 502)
  }

  const out = new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') ?? 'video/mp2t',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Range',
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
