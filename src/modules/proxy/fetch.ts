import type { Context } from 'hono'
import type { Bindings } from '../../lib/types'
import { getSecret } from '../../lib/secret'
import { applySourceConfig, loadSourceConfig, type SourceKind } from '../../lib/sourceConfig'
import {
  b64urlDecode,
  b64urlEncode,
  fetchWithTimeout,
  parseHttpReferer,
  parsePublicHttpUrl,
  safeEqual,
} from '../../lib/net'

type Env = { Bindings: Bindings }

const enc = new TextEncoder()
const MAX_BODY_BYTES = 256 * 1024
const MAX_REDIRECTS = 4

async function hmacB64(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(payload)))
  let bin = ''
  for (const b of sig) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * 给一批地址签一个共用密钥。
 * 书源要抓的页面和图片可能几百个，逐个签名会把计算时间撑爆，
 * 所以签名只覆盖「主地址 + Referer + 过期时间」，具体地址走查询参数，
 * 转发时再校验它是否落在主地址的范围内。
 */
export interface FetchScope {
  kind: SourceKind
  id: number
}

export async function makeFetchKey(
  env: Bindings,
  db: D1Database,
  base: string,
  referer: string,
  ttlSec = 3600,
  scope?: FetchScope,
): Promise<string> {
  const parsedBase = parsePublicHttpUrl(base)
  if (!parsedBase) throw new Error('主地址不合法')
  if (referer) {
    const parsedReferer = parseHttpReferer(referer)
    if (!parsedReferer) throw new Error('Referer 不合法')
    referer = parsedReferer.toString()
  }
  base = parsedBase.toString()
  const exp = Math.floor(Date.now() / 1000) + ttlSec
  const scopePart = scope ? `${scope.kind}:${scope.id}` : ''
  const payload = scope ? `${base}|${referer}|${exp}|${scopePart}` : `${base}|${referer}|${exp}`
  const sig = await hmacB64(await getSecret(env, db, 'stream'), payload)
  const data: Record<string, unknown> = { b: base, r: referer, e: exp, s: sig }
  if (scope) data.sc = [scope.kind, scope.id]
  return b64urlEncode(JSON.stringify(data))
}

export interface FetchKey {
  base: string
  referer: string
  scope: FetchScope | null
}

export async function parseFetchKey(env: Bindings, db: D1Database, key: string): Promise<FetchKey | null> {
  try {
    const o = JSON.parse(b64urlDecode(key))
    if (typeof o.b !== 'string' || typeof o.e !== 'number' || typeof o.s !== 'string') return null
    if (o.e < Math.floor(Date.now() / 1000)) return null

    const referer = typeof o.r === 'string' ? o.r : ''
    let scope: FetchScope | null = null
    if (Array.isArray(o.sc) && o.sc.length === 2) {
      const kind = o.sc[0]
      const id = Number(o.sc[1])
      if ((kind === 'comic' || kind === 'book') && Number.isInteger(id) && id > 0) {
        scope = { kind, id }
      }
    }
    const payload = scope ? `${o.b}|${referer}|${o.e}|${scope.kind}:${scope.id}` : `${o.b}|${referer}|${o.e}`
    const expect = await hmacB64(await getSecret(env, db, 'stream'), payload)
    if (!safeEqual(expect, o.s)) return null

    const base = parsePublicHttpUrl(o.b)
    if (!base) return null
    if (referer && !parseHttpReferer(referer)) return null
    return { base: o.b, referer, scope }
  } catch {
    return null
  }
}

/** 目标必须和签名时的主地址同域 */
function sameHost(target: URL, base: URL): boolean {
  return target.host === base.host
}

const FORWARDABLE = new Set([
  'accept',
  'accept-language',
  'content-type',
  'user-agent',
  'authorization',
  'api-key',
  'signature',
  'time',
  'nonce',
  'x-auth-timestamp',
  'x-auth-signature',
  'source',
  'device',
  'deviceinfo',
  'pseudoid',
  'dt',
  'platform',
  'version',
  'region',
  'umstring',
  'referer',
  'origin',
  'x-requested-with',
  'app-channel',
  'app-version',
  'app-uuid',
  'app-platform',
  'app-build-version',
  'token',
  'tokenparam',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'sec-fetch-user',
  'sec-fetch-storage-access',
  'cookie',
  'x-reader-client',
  'x-reader-token',
  'x-reader-shield',
])

const CACHE_TTL_SECONDS = 600
const MAX_CACHE_BYTES = 8 * 1024 * 1024
const SENSITIVE_HEADERS = new Set([
  'authorization',
  'cookie',
  'api-key',
  'signature',
  'time',
  'nonce',
  'x-auth-timestamp',
  'x-auth-signature',
  'token',
  'tokenparam',
  'x-reader-token',
])

function edgeCache(): Cache | null {
  try {
    return (caches as unknown as { default?: Cache }).default ?? null
  } catch {
    return null
  }
}

function cacheKeyFor(url: string, referer: string): Request | null {
  try {
    const q = new URLSearchParams({ u: url })
    if (referer) q.set('r', referer)
    return new Request(`https://edge-proxy.invalid/fetch?${q.toString()}`, { method: 'GET' })
  } catch {
    return null
  }
}

function hasSensitiveHeaders(headers: Headers): boolean {
  for (const name of headers.keys()) {
    if (SENSITIVE_HEADERS.has(name.toLowerCase())) return true
  }
  return false
}

async function readLimitedText(req: Request, maxBytes: number): Promise<string | null> {
  const len = Number(req.headers.get('content-length') ?? '')
  if (Number.isFinite(len) && len > maxBytes) return null
  if (!req.body) return ''
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        return null
      }
      chunks.push(value)
    }
  } catch {
    return null
  }
  const buf = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    buf.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(buf)
}

function minimalHeaders(headers: Headers): Headers {
  const out = new Headers()
  for (const name of ['accept', 'accept-language', 'user-agent', 'content-type']) {
    const value = headers.get(name)
    if (value) out.set(name, value)
  }
  return out
}

export async function handleFetch(c: Context<Env>) {
  const key = c.req.query('k') ?? ''
  const raw = c.req.query('u') ?? ''
  if (!key || !raw) return c.json({ error: '缺少参数' }, 400)

  const parsed = await parseFetchKey(c.env, c.env.DB, key)
  if (!parsed) return c.json({ error: '密钥无效或已过期' }, 403)

  const target = parsePublicHttpUrl(raw)
  if (!target) {
    const invalid = (() => {
      try {
        new URL(raw)
        return false
      } catch {
        return true
      }
    })()
    return c.json({ error: invalid ? '地址无效' : '不允许代理内网地址' }, invalid ? 400 : 403)
  }

  const base = new URL(parsed.base)
  if (!sameHost(target, base)) {
    return c.json({ error: '地址超出授权范围' }, 403)
  }

  const method = c.req.method === 'POST' ? 'POST' : 'GET'

  const headers = new Headers()
  headers.set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36')
  headers.set('Accept', '*/*')
  if (parsed.referer) headers.set('Referer', parsed.referer)

  for (const [k, v] of Object.entries(c.req.header())) {
    const m = k.match(/^x-proxy-(.+)$/i)
    if (!m || !FORWARDABLE.has(m[1].toLowerCase())) continue
    try {
      headers.set(m[1].toLowerCase(), v)
    } catch {
      // 非法头值直接丢弃
    }
  }

  let reqBody: string | undefined
  if (method === 'POST') {
    const text = await readLimitedText(c.req.raw, MAX_BODY_BYTES)
    if (text === null) return c.json({ error: '请求体太大' }, 413)
    reqBody = text
  }

  let finalUrl = target.toString()
  let finalBody = reqBody
  if (parsed.scope) {
    const cfg = await loadSourceConfig(c.env, parsed.scope.kind, parsed.scope.id)
    if (cfg) {
      const applied = applySourceConfig({ url: finalUrl, headers, body: finalBody }, cfg)
      finalUrl = applied.url
      finalBody = applied.body
    }
  }

  const initial = parsePublicHttpUrl(finalUrl)
  if (!initial || !sameHost(initial, base)) {
    return c.json({ error: '地址超出授权范围' }, 403)
  }

  // 边缘缓存按目标地址（+稳定的 Referer）作键，不把带过期时间的签名参数算进去。
  // 带认证/Cookie 等凭证的请求不进共享缓存，避免串号或泄露私有内容。
  const cache = method === 'GET' && !hasSensitiveHeaders(headers) ? edgeCache() : null
  const cacheReq = cache ? cacheKeyFor(initial.toString(), parsed.referer) : null
  if (cache && cacheReq) {
    try {
      const hit = await cache.match(cacheReq)
      if (hit) {
        const out = new Headers()
        out.set('Content-Type', hit.headers.get('Content-Type') || 'text/html; charset=utf-8')
        out.set('Cache-Control', `public, max-age=${CACHE_TTL_SECONDS}`)
        return new Response(hit.body, { status: hit.status, headers: out })
      }
    } catch {
      // 缓存不可用时按正常转发处理
    }
  }

  let current = initial
  let currentMethod = method
  let currentBody = finalBody
  let currentHeaders = headers
  let upstream: Response | null = null

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res: Response
    try {
      res = await fetchWithTimeout(
        current.toString(),
        { method: currentMethod, headers: currentHeaders, body: currentBody, redirect: 'manual' },
        20_000,
      )
    } catch {
      return c.json({ error: '源站连不上' }, 502)
    }

    if (![301, 302, 303, 307, 308].includes(res.status)) {
      upstream = res
      break
    }
    const location = res.headers.get('location')
    if (!location) {
      upstream = res
      break
    }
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
      return c.json({ error: '重定向目标不允许访问' }, 403)
    }
    if (checked.host !== current.host) {
      currentHeaders = minimalHeaders(currentHeaders)
      currentHeaders.set('Referer', checked.toString())
    }
    if ([301, 302, 303].includes(res.status) && currentMethod === 'POST') {
      currentMethod = 'GET'
      currentBody = undefined
      currentHeaders.delete('content-type')
    }
    res.body?.cancel().catch(() => undefined)
    current = checked
  }

  if (!upstream) return c.json({ error: '源站连不上' }, 502)

  const out = new Headers()
  let ct = upstream.headers.get('Content-Type') ?? ''
  let body: BodyInit | null = upstream.body
  let buffered: ArrayBuffer | null = null

  if (/text\/html/i.test(ct) && !/charset\s*=/i.test(ct)) {
    const buf = await upstream.arrayBuffer()
    buffered = buf
    const head = new TextDecoder('latin1').decode(buf.slice(0, 2048))
    const m = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i)
    if (m) ct = `${ct}; charset=${m[1]}`
    body = buf
  }

  const ok = upstream.status >= 200 && upstream.status < 300
  const isJson = /application\/json/i.test(ct)
  out.set('Cache-Control', !ok || isJson ? 'no-store' : `public, max-age=${CACHE_TTL_SECONDS}`)
  out.set('Content-Type', ct || 'text/html; charset=utf-8')

  if (cache && cacheReq && ok && !isJson) {
    const len = Number(upstream.headers.get('content-length') ?? '')
    const fits = !Number.isFinite(len) || len <= MAX_CACHE_BYTES
    if (fits) {
      let buf = buffered
      if (!buf) {
        try {
          buf = await upstream.arrayBuffer()
        } catch {
          buf = null
        }
      }
      if (buf) {
        if (buf.byteLength <= MAX_CACHE_BYTES) {
          const storeHeaders = new Headers()
          storeHeaders.set('Content-Type', ct || 'text/html; charset=utf-8')
          storeHeaders.set('Cache-Control', `public, max-age=${CACHE_TTL_SECONDS}`)
          const storeRes = new Response(buf.slice(0), { status: upstream.status, headers: storeHeaders })
          const task = cache.put(cacheReq, storeRes).catch(() => undefined)
          try {
            c.executionCtx.waitUntil(task)
          } catch {
            // 没有 executionCtx 时不等写入完成
          }
        }
        return new Response(buf, { status: upstream.status, headers: out })
      }
    }
  }

  return new Response(body, { status: upstream.status, headers: out })
}
