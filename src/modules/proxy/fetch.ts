import type { Context } from 'hono'
import type { Bindings } from '../../lib/types'
import { getSecret } from '../../lib/secret'
import {
  loadSourceConfig,
  applyPublicBookHeaders,
  isPublicBookHeader,
  type SourceKind,
  type SourceSecretColumns,
} from '../../lib/sourceConfig'
import {
  b64urlDecode,
  b64urlEncode,
  fetchWithTimeout,
  parseHttpReferer,
  parsePublicHttpUrl,
  safeEqual,
} from '../../lib/net'
import { isImageLikeUrl, looksLikeChallengeHtml, looksLikePollutedHtml } from './guards'
import { sniffImageMime } from '../../../shared/image/sniffImageMime'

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
  purpose?: 'book-public' | 'comic-public',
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
  const payload = (scope ? `${base}|${referer}|${exp}|${scopePart}` : `${base}|${referer}|${exp}`) + (purpose ? `|purpose:${purpose}` : '')
  const sig = await hmacB64(await getSecret(env, db, 'stream'), payload)
  const data: Record<string, unknown> = { b: base, r: referer, e: exp, s: sig }
  if (scope) data.sc = [scope.kind, scope.id]
  if (purpose) data.p = purpose
  return b64urlEncode(JSON.stringify(data))
}

export interface FetchKey {
  base: string
  referer: string
  scope: FetchScope | null
  purpose?: 'book-public' | 'comic-public'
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
    if(o.p !== undefined && o.p !== 'book-public' && o.p !== 'comic-public')return null
    const payload = (scope ? `${o.b}|${referer}|${o.e}|${scope.kind}:${scope.id}` : `${o.b}|${referer}|${o.e}`) + (o.p === 'book-public' || o.p === 'comic-public' ? '|purpose:' + o.p : '')
    const expect = await hmacB64(await getSecret(env, db, 'stream'), payload)
    if (!safeEqual(expect, o.s)) return null

    const base = parsePublicHttpUrl(o.b)
    if (!base) return null
    if (referer && !parseHttpReferer(referer)) return null
    return { base: o.b, referer, scope, ...(o.p === 'book-public' || o.p === 'comic-public' ? {purpose:o.p as 'book-public' | 'comic-public'} : {}) }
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
  'sec-ch-ua',
  'sec-ch-ua-mobile',
  'sec-ch-ua-platform',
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
const HTML_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8'
const NON_DOCUMENT_EXT_RE =
  /\.(?:js|mjs|css|json|xml|txt|rss|atom|map|ico|svg|woff2?|ttf|otf|eot|mp3|wav|ogg|m4a|mp4|webm|pdf|zip|jpe?g|png|gif|webp|avif|bmp)$/i

/** 九霄中文网把非浏览器整页导航的请求识别为抓取，会返回改字/插推广的污染正文 */
function needsBrowserNavigation(url: URL): boolean {
  return (
    /(?:^|\.)jiuxiaozw\.com$/i.test(url.hostname) &&
    !/\/api(?:\/|$)/i.test(url.pathname) &&
    !NON_DOCUMENT_EXT_RE.test(url.pathname)
  )
}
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

function cacheKeyFor(url: string, referer: string, anonymousComic = false): Request | null {
  try {
    const q = new URLSearchParams({ u: url })
    // Do not read old shared cache entries after retiring comic credentials.
    if (anonymousComic) q.set('mode', 'comic-public-v1')
    if (referer) q.set('r', referer)
    return new Request(`https://edge-proxy.invalid/fetch?${q.toString()}`, { method: 'GET' })
  } catch {
    return null
  }
}

// 仅处理已登记漫画源的匿名 GET 请求。只接受成对的短时请求字段，
// 不接收账号、Cookie、Authorization 或后台保存的令牌。
function applyComicRequestHeaders(
  target: URL, headers: Headers, incoming: Headers, profile: SourceSecretColumns['comicProfile'],
) {
  if (!profile || target.protocol !== 'https:') return
  const get = (name: string) => incoming.get('x-proxy-' + name) || ''
  const fresh = (time: string) => /^\d{10}$/.test(time) && Math.abs(Date.now() / 1000 - Number(time)) < 300
  if (profile === 'copy' && target.pathname.startsWith('/api/')) {
    const time = get('x-auth-timestamp')
    const signature = get('x-auth-signature')
    if (get('source') !== 'copyApp' || !fresh(time) || !/^[a-f0-9]{64}$/i.test(signature)) return
    headers.set('x-auth-timestamp', time)
    headers.set('x-auth-signature', signature)
    for (const name of ['source', 'device', 'deviceinfo', 'pseudoid', 'dt', 'platform', 'version', 'region', 'umstring']) {
      const value = get(name)
      if (/^[a-z0-9._-]{1,80}$/i.test(value)) headers.set(name, value)
    }
  } else if (profile === 'jm') {
    const param = get('tokenparam')
    const match = /^(\d{10}),\d+\.\d+\.\d+$/.exec(param)
    const digest = get('token')
    if (!match || !fresh(match[1]) || !/^[a-f0-9]{32}$/i.test(digest)) return
    headers.set('tokenparam', param)
    headers.set('token', digest)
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

interface UpstreamFetchResult {
  ok: boolean
  upstream?: Response
  error?: string
  status?: number
}

async function fetchWithRedirects(
  initial: URL,
  method: 'GET' | 'POST',
  headers: Headers,
  body: string | undefined,
): Promise<UpstreamFetchResult> {
  let current = initial
  let currentMethod: 'GET' | 'POST' = method
  let currentBody = body
  let currentHeaders = headers

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res: Response
    try {
      res = await fetchWithTimeout(
        current.toString(),
        { method: currentMethod, headers: currentHeaders, body: currentBody, redirect: 'manual' },
        20_000,
      )
    } catch {
      return { ok: false, error: '源站连不上', status: 502 }
    }

    if (![301, 302, 303, 307, 308].includes(res.status)) {
      return { ok: true, upstream: res }
    }
    const location = res.headers.get('location')
    if (!location) {
      return { ok: true, upstream: res }
    }
    if (hop === MAX_REDIRECTS) {
      res.body?.cancel().catch(() => undefined)
      return { ok: false, error: '重定向次数过多', status: 502 }
    }
    let next: URL
    try {
      next = new URL(location, current)
    } catch {
      res.body?.cancel().catch(() => undefined)
      return { ok: false, error: '重定向地址无效', status: 502 }
    }
    const checked = parsePublicHttpUrl(next.toString())
    if (!checked) {
      res.body?.cancel().catch(() => undefined)
      return { ok: false, error: '重定向目标不允许访问', status: 403 }
    }
    if (checked.origin !== current.origin) {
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

  return { ok: false, error: '源站连不上', status: 502 }
}

export async function handleFetch(c: Context<Env>) {
  const key = c.req.query('k') ?? ''
  const raw = c.req.query('u') ?? ''
  if (!key || !raw) return c.json({ error: '缺少参数' }, 400)

  const parsed = await parseFetchKey(c.env, c.env.DB, key)
  if (!parsed) return c.json({ error: '密钥无效或已过期' }, 403)

  const publicBook=parsed.purpose==='book-public'||parsed.scope?.kind==='book'
  const publicComic=parsed.purpose==='comic-public'||parsed.scope?.kind==='comic'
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

  const method: 'GET' | 'POST' = c.req.method === 'POST' ? 'POST' : 'GET'
  // 客户端发现内容异常（如空分区）重试时带这个头，绕过边缘缓存的读和写
  const noCache = (c.req.header('x-moe-nocache') || '') === '1'

  const baseHeaders = new Headers()
  baseHeaders.set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36')
  baseHeaders.set('Accept', '*/*')
  if (parsed.referer) baseHeaders.set('Referer', parsed.referer)

  for (const [k, v] of Object.entries(c.req.header())) {
    const m = k.match(/^x-proxy-(.+)$/i)
    if (!m || !FORWARDABLE.has(m[1].toLowerCase())) continue
    if((publicBook||publicComic) && !isPublicBookHeader(m[1])) continue
    try {
      baseHeaders.set(m[1].toLowerCase(), v)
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

  let scopeCfg: SourceSecretColumns | null = null
  if (parsed.scope) {
    scopeCfg = await loadSourceConfig(c.env, parsed.scope.kind, parsed.scope.id)
    // A previously signed audiobook source is no longer eligible. Comic
    // and shared text/image parsing continue through their existing routes.
    if (parsed.scope.kind === 'book' && !scopeCfg) return c.json({ error: '书源不可用' }, 403)
  }

  const buildPrepared = (
    cfg: SourceSecretColumns | null,
  ): { headers: Headers; initial: URL; body?: string } | null => {
    const headers = new Headers(baseHeaders)
    const finalUrl = target.toString()
    const finalBody = reqBody
    if (publicBook || publicComic) {
      if (parsed.scope?.kind === 'comic' && method === 'GET' && target.origin === base.origin) {
        applyComicRequestHeaders(target, headers, c.req.raw.headers, cfg?.comicProfile)
      }
      if (parsed.scope && cfg) applyPublicBookHeaders(headers,cfg.headers)
      if ([finalUrl,finalBody,...headers.values()].some(value=>value?.includes('__MOE_SRC_'))) return null
    }
    const initial = parsePublicHttpUrl(finalUrl)
    if (!initial || !sameHost(initial, base)) return null
    if (method === 'GET' && needsBrowserNavigation(initial)) {
      const accept = (headers.get('accept') || '').toLowerCase()
      if (!accept || accept === '*/*' || /text\/html|application\/xhtml/.test(accept)) {
        headers.set('Accept', HTML_ACCEPT)
        if (!headers.has('accept-language')) headers.set('Accept-Language', 'zh-CN,zh;q=0.9')
        if (!headers.has('sec-fetch-dest')) headers.set('Sec-Fetch-Dest', 'document')
        if (!headers.has('sec-fetch-mode')) headers.set('Sec-Fetch-Mode', 'navigate')
        if (!headers.has('sec-fetch-site')) headers.set('Sec-Fetch-Site', 'none')
        if (!headers.has('sec-fetch-user')) headers.set('Sec-Fetch-User', '?1')
        if (!headers.has('upgrade-insecure-requests')) headers.set('Upgrade-Insecure-Requests', '1')
      }
    }
    return { headers, initial, body: finalBody }
  }

  const prepared = buildPrepared(scopeCfg)
  if (!prepared) {
    return c.json({ error: '地址超出授权范围' }, 403)
  }

  let upstream: Response | null = null
  let cache: Cache | null = null
  let cacheReq: Request | null = null
  {
    // 边缘缓存按目标地址（+稳定的 Referer）作键，不把带过期时间的签名参数算进去。
    // 带认证/Cookie 等凭证的请求不进共享缓存，避免串号或泄露私有内容。
    cache = method === 'GET' && !noCache && !hasSensitiveHeaders(prepared.headers) ? edgeCache() : null
    cacheReq = cache ? cacheKeyFor(prepared.initial.toString(), parsed.referer, publicComic) : null
    if (cache && cacheReq) {
      try {
        const hit = await cache.match(cacheReq)
        if (hit) {
          const hitCt = hit.headers.get('Content-Type') || 'text/html; charset=utf-8'
          if (publicBook && /^audio\//i.test(hitCt.trim())) {
            hit.body?.cancel().catch(() => undefined)
            return c.json({ error: '本站不再支持听书' }, 415)
          }
          const imageUrl = isImageLikeUrl(prepared.initial.toString())
          let valid = true
          if (/text\/html/i.test(hitCt)) {
            if (imageUrl) {
              valid = false
            } else {
              try {
                const hitBuf = await hit.clone().arrayBuffer()
                if (looksLikeChallengeHtml(hitBuf, hitCt) || looksLikePollutedHtml(hitBuf, hitCt)) valid = false
              } catch {
                valid = false
              }
            }
          } else if (imageUrl && !/^image\//i.test(hitCt)) {
            valid = false
          }
          if (valid) {
            const out = new Headers()
            out.set('Content-Type', hitCt)
            out.set('Cache-Control', `public, max-age=${CACHE_TTL_SECONDS}`)
            return new Response(hit.body, { status: hit.status, headers: out })
          }
          // 以前可能把盾页/异常页缓存下来，命中后校验失败就删掉并回源重拉
          hit.body?.cancel().catch(() => undefined)
          try {
            await cache.delete(cacheReq)
          } catch {
            // 删除失败时继续回源，本次响应同样不会写缓存
          }
        }
      } catch {
        // 缓存不可用时按正常转发处理
      }
    }

    const fetched = await fetchWithRedirects(prepared.initial, method, prepared.headers, prepared.body)
    if (!fetched.ok || !fetched.upstream) {
      return c.json({ error: fetched.error ?? '源站连不上' }, (fetched.status ?? 502) as 403 | 502)
    }
    upstream = fetched.upstream

  }

  if (!upstream) return c.json({ error: '源站连不上' }, 502)

  const out = new Headers()
  let ct = upstream.headers.get('Content-Type') ?? ''
  if (publicBook && /^audio\//i.test(ct.trim())) {
    upstream.body?.cancel().catch(() => undefined)
    return c.json({ error: '本站不再支持听书' }, 415)
  }
  let body: BodyInit | null = upstream.body
  let buffered: ArrayBuffer | null = null
  const imageUrl = isImageLikeUrl(prepared.initial.toString())
  let pollutedHtml = false

  if (/text\/html/i.test(ct) && (method === 'GET' || !/charset\s*=/i.test(ct))) {
    let buf = await upstream.arrayBuffer()
    if (
      method === 'GET' &&
      !imageUrl &&
      upstream.status >= 200 &&
      upstream.status < 300
    ) {
      let retries = 0
      while (looksLikePollutedHtml(buf, ct) && retries < 2) {
        retries += 1
        // 污染/干净版本按秒级时间片切换，立刻重试会命中同一片，稍等再取
        await new Promise((resolve) => setTimeout(resolve, 900))
        const retryHeaders = new Headers(prepared.headers)
        retryHeaders.set('Cache-Control', 'no-cache')
        retryHeaders.set('Pragma', 'no-cache')
        const again = await fetchWithRedirects(prepared.initial, 'GET', retryHeaders, undefined)
        if (!again.ok || !again.upstream) break
        const againCt = again.upstream.headers.get('Content-Type') ?? ''
        if (!/text\/html/i.test(againCt)) {
          again.upstream.body?.cancel().catch(() => undefined)
          break
        }
        const againBuf = await again.upstream.arrayBuffer()
        if (!looksLikePollutedHtml(againBuf, againCt)) {
          upstream = again.upstream
          ct = againCt
          buf = againBuf
          break
        }
      }
    }
    pollutedHtml = looksLikePollutedHtml(buf, ct)
    buffered = buf
    if (!/charset\s*=/i.test(ct)) {
      const head = new TextDecoder('latin1').decode(buf.slice(0, 2048))
      const m = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i)
      if (m) ct = `${ct}; charset=${m[1]}`
    }
    body = buf
  }

  const ok = upstream.status >= 200 && upstream.status < 300
  if (ok && imageUrl && !/^image\//i.test(ct) && !/text\/html/i.test(ct)) {
    let buf = buffered
    if (!buf) {
      try {
        buf = await upstream.arrayBuffer()
      } catch {
        buf = null
      }
    }
    if (buf) {
      buffered = buf
      body = buf
      const sniffed = sniffImageMime(buf)
      if (sniffed) ct = sniffed
    }
  }

  const isJson = /application\/json/i.test(ct)
  const htmlMismatch = imageUrl && /text\/html/i.test(ct)
  const challenge = !!buffered && /text\/html/i.test(ct) && looksLikeChallengeHtml(buffered, ct)
  const suspicious = challenge || htmlMismatch
  const retryAfter = upstream.headers.get('Retry-After')
  if (retryAfter) out.set('Retry-After', retryAfter.slice(0, 32))
  if (ok && (suspicious || pollutedHtml) && !out.has('Retry-After')) out.set('Retry-After', '2')
  out.set(
    'Cache-Control',
    !ok || isJson || suspicious || pollutedHtml ? 'no-store' : `public, max-age=${CACHE_TTL_SECONDS}`,
  )
  if (pollutedHtml) out.set('X-Moe-Polluted', '1')
  out.set('Content-Type', ct || 'text/html; charset=utf-8')

  if (cache && cacheReq && ok && !isJson && !suspicious && !pollutedHtml) {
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
        if (
          buf.byteLength <= MAX_CACHE_BYTES &&
          !looksLikeChallengeHtml(buf, ct) &&
          !looksLikePollutedHtml(buf, ct)
        ) {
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

  // 盾页或「图片地址返回 HTML」统一转成可重试的网关错误，客户端退避后会再试
  const status = ok && suspicious ? (challenge ? 503 : 502) : upstream.status
  // Fixed, site-generated diagnostic only; do not copy any upstream marker.
  if (upstream.status >= 500) out.set('X-Moe-Response-Origin', 'upstream')
  return new Response(body, { status, headers: out })
}
