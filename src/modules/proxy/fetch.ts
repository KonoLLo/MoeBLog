import type { Context } from 'hono'
import type { Bindings } from '../../lib/types'
import { getSecret } from '../../lib/secret'
import {
  applySourceConfig,
  loadSourceConfig,
  sourceProxyOrigins,
  parseHeadersColumn,
  explicitSourceProxyOrigins,
  isHostAllowed,
  markBookReloginRequired,
  refreshBookSourceConfig,
  type SourceKind,
  type SourceSecretColumns,
} from '../../lib/sourceConfig'
import {
  BOOK_AUTH_ERROR_RELOGIN,
  BOOK_REFRESH_FAILED_CODE,
  BOOK_REFRESH_FAILED_MESSAGE,
  BOOK_RELOGIN_CODE,
  BOOK_RELOGIN_MESSAGE,
  isBookAuthFailure,
} from '../../lib/bookAuth'
import {
  b64urlDecode,
  b64urlEncode,
  fetchWithTimeout,
  readBoundedBody,
  parseHttpReferer,
  parsePublicHttpUrl,
  safeEqual,
} from '../../lib/net'
import { allowsRequestFields, selectSourcePolicy, type SourcePolicy } from '../../lib/sourcePolicy'
import { patchComicSourceScript } from '../comic/sourcePatch'
import { isImageLikeUrl, looksLikeChallengeHtml, looksLikePollutedHtml, sniffImageMime } from './guards'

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
  const payload = scope ? `v2|${base}|${referer}|${exp}|${scopePart}` : `v2|${base}|${referer}|${exp}`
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
    const payload = scope ? `v2|${o.b}|${referer}|${o.e}|${scope.kind}:${scope.id}` : `v2|${o.b}|${referer}|${o.e}`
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
  return target.origin === base.origin
}

/** 内置小说封面图床的无源签名仅允许 HTTPS 图像 GET，禁止转发任意站点。 */
export function isCoverProxyOrigin(url: URL): boolean {
  return url.protocol === 'https:' && !url.port &&
    (url.hostname === 'cuoceng.com' || url.hostname.endsWith('.cuoceng.com'))
}

function secureResponseHeaders(out: Headers): void {
  // 正文由客户端 fetch 解码；直接导航永远形成不可信的隔离文档。
  out.set('Content-Security-Policy', "sandbox; default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  out.set('X-Content-Type-Options', 'nosniff')
  out.set('Referrer-Policy', 'no-referrer')
}

function canShareResponse(res: Response): boolean {
  const control = res.headers.get('Cache-Control') || ''
  const maxAges = [...control.matchAll(/(?:s-maxage|max-age)\s*=\s*(\d+)/gi)].map(m => Number(m[1]))
  return !res.headers.has('Set-Cookie') && !res.headers.has('Vary') && !res.headers.has('Expires') &&
    !/\b(?:private|no-store|no-cache)\b/i.test(control) && maxAges.every(age => age >= CACHE_TTL_SECONDS)
}

function sourceHasCredentials(cfg: SourceSecretColumns | null): boolean {
  return !!(cfg && (cfg.headers || cfg.cookie || cfg.token || cfg.account || cfg.password || cfg.refresh_token))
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
const MAX_PROXY_BYTES = 16 * 1024 * 1024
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

function cacheKeyFor(url: string, headers: Headers): Request | null {
  try {
    const q = new URLSearchParams({ u: url, h: JSON.stringify([...headers.entries()].sort()) })
    return new Request(`https://edge-proxy.invalid/fetch-v2?${q.toString()}`, { method: 'GET' })
  } catch {
    return null
  }
}

function hasSensitiveHeaders(headers: Headers): boolean {
  for (const name of headers.keys()) {
    // 仅标准 AJAX 标记是非凭据；其他值继续按敏感请求头处理。
    if (name.toLowerCase() === 'x-requested-with' && headers.get(name) === 'XMLHttpRequest') continue
    if (SENSITIVE_HEADERS.has(name.toLowerCase()) || !['accept','accept-language','user-agent','referer','content-type','sec-fetch-dest','sec-fetch-mode','sec-fetch-site','sec-fetch-user','upgrade-insecure-requests'].includes(name.toLowerCase())) return true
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

function sourceAuthErrorResponse(code: string, message: string, status: 401 | 502): Response {
  return new Response(JSON.stringify({ code, error: message, message }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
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
  redirectOrigins: Set<string> = new Set(),
  allowTarget: (url: URL, method: 'GET' | 'POST') => boolean = () => true,
): Promise<UpstreamFetchResult> {
  const deadline = Date.now() + 20_000
  let current = initial
  let currentMethod: 'GET' | 'POST' = method
  let currentBody = body
  let currentHeaders = headers

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (Date.now() >= deadline) return { ok: false, error: '源站响应超时', status: 502 }
    let res: Response
    try {
      res = await fetchWithTimeout(
        current.toString(),
        { method: currentMethod, headers: currentHeaders, body: currentBody, redirect: 'manual' },
        Math.max(1, deadline - Date.now()),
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
      // 只允许管理员显式批准的 HTTPS CDN，且原始请求为不含凭据/请求体的 GET。
      if (method !== 'GET' || checked.protocol !== 'https:' || !redirectOrigins.has(checked.origin)) {
        void res.body?.cancel().catch(() => undefined)
        return { ok: false, error: '跨源重定向需要重新授权', status: 403 }
      }
      const safeHeaders = new Headers()
      for (const name of ['accept', 'accept-language', 'user-agent']) {
        const value = currentHeaders.get(name)
        if (value) safeHeaders.set(name, value)
      }
      currentHeaders = safeHeaders
    }
    if ([301, 302, 303].includes(res.status) && currentMethod === 'POST') {
      currentMethod = 'GET'
      currentBody = undefined
      currentHeaders.delete('content-type')
    }
    if (!allowTarget(checked, currentMethod)) {
      void res.body?.cancel().catch(() => undefined)
      return { ok: false, error: '重定向路径未获授权', status: 403 }
    }
    res.body?.cancel().catch(() => undefined)
    current = checked
  }

  return { ok: false, error: '源站连不上', status: 502 }
}

export async function handleFetch(c: Context<Env>) {
  try { return await handleFetchInner(c) } catch (err) {
    if (err instanceof Error && /响应(?:过大|超时)/.test(err.message)) return c.json({ error: err.message }, 502)
    throw err
  }
}

async function handleFetchInner(c: Context<Env>) {
  const key = c.req.query('k') ?? ''
  const raw = c.req.query('u') ?? ''
  if (!key || !raw) return c.json({ error: '缺少参数' }, 400)

  const parsed = await parseFetchKey(c.env, c.env.DB, key)
  // 此标记仅用于尚未发起任何源站请求的无效签名；客户端可安全更新后重试一次。
  if (!parsed) return c.json({ error: '密钥无效或已过期' }, 403, { 'X-Moe-Key-Invalid': '1', 'Cache-Control': 'private, no-store' })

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

  if (c.req.method !== 'GET' && c.req.method !== 'POST') return c.json({ error: '代理方法不允许' }, 405)
  const method: 'GET' | 'POST' = c.req.method
  if (!parsed.scope && (!isCoverProxyOrigin(target) || method !== 'GET')) return c.json({ error: '无源代理仅允许已知图床 GET' }, 403)
  // 客户端发现内容异常（如空分区）重试时带这个头，绕过边缘缓存的读和写
  const noCache = (c.req.header('x-moe-nocache') || '') === '1'

  const baseHeaders = new Headers()
  baseHeaders.set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36')
  baseHeaders.set('Accept', '*/*')
  if (parsed.referer) baseHeaders.set('Referer', parsed.referer)

  for (const [k, v] of Object.entries(c.req.header())) {
    const m = k.match(/^x-proxy-(.+)$/i)
    if (!m || !FORWARDABLE.has(m[1].toLowerCase())) continue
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
    if (!scopeCfg) return c.json({ error: '源已停用或删除' }, 403)
    if (sourceHasCredentials(scopeCfg)) {
      const policy = parsed.scope.kind === 'book' ? { source_url: scopeCfg.source_url, rule_json: scopeCfg.policy_rule } : { script: patchComicSourceScript(scopeCfg.policy_rule || '') }
      if (!isHostAllowed(target.toString(), sourceProxyOrigins(c.env, parsed.scope.kind, parsed.scope.id, policy))) return c.json({ error: '源配置已更新，请重新授权' }, 403)
    }
  }

  if (!parsed.scope && hasSensitiveHeaders(baseHeaders)) return c.json({ error: '封面代理不支持凭据' }, 403)
  if (hasSensitiveHeaders(baseHeaders) && target.protocol !== 'https:') return c.json({ error: '含凭据的源必须使用 HTTPS' }, 403)

  let policy: SourcePolicy | null = null
  if (parsed.scope) {
    policy = selectSourcePolicy(c.env, parsed.scope, target, method)
    const storedConfig = sourceHasCredentials(scopeCfg)
    if (!policy || (storedConfig && !policy.credentials && !policy.explicit) ||
      (storedConfig && policy.credentials && target.protocol !== 'https:') ||
      (scopeCfg?.headers && policy.credentials && Object.keys(parseHeadersColumn(scopeCfg.headers)).some(name => !policy!.headers.includes(name.toLowerCase()))) ||
      !allowsRequestFields(policy, target, baseHeaders, reqBody)) {
      return c.json({ error: '源路径、方法或凭据字段未获授权；请管理员配置 SOURCE_PROXY_POLICIES' }, 403)
    }
    // 已配置登录的源也可有明确批准的公开封面/API 路径。绝不携带存储配置或触发 token 续期。
    if (policy.explicit && !policy.credentials) scopeCfg = null
  }
  const bookScopeId = parsed.scope?.kind === 'book' ? parsed.scope.id : null
  let reloginRequired = false
  let refreshFailure: string | null = null
  if (bookScopeId !== null && scopeCfg) {
    const now = Math.floor(Date.now() / 1000)
    reloginRequired = scopeCfg.auth_error === BOOK_AUTH_ERROR_RELOGIN
    const expiresAt = typeof scopeCfg.token_expires_at === 'number' ? scopeCfg.token_expires_at : null
    const expiresSoon = expiresAt !== null && expiresAt <= now + 60
    if (!reloginRequired && scopeCfg.refresh_token && expiresSoon) {
      const r = await refreshBookSourceConfig(c.env, bookScopeId, {
        failedToken: scopeCfg.token ?? null,
        nowSec: now,
      })
      if (r.ok) {
        scopeCfg = r.row
      } else if (r.reloginRequired) {
        reloginRequired = true
        scopeCfg = {
          ...scopeCfg,
          token: null,
          refresh_token: null,
          token_expires_at: null,
          auth_error: BOOK_AUTH_ERROR_RELOGIN,
        }
      } else {
        refreshFailure = r.message || BOOK_REFRESH_FAILED_MESSAGE
        if (expiresAt !== null && expiresAt <= now) scopeCfg = { ...scopeCfg, token: null }
      }
    }
    if (reloginRequired) scopeCfg = { ...scopeCfg, token: null }
  }

  const bookAuthManaged =
    bookScopeId !== null &&
    !!scopeCfg &&
    !!(
      scopeCfg.token ||
      scopeCfg.refresh_token ||
      scopeCfg.token_expires_at ||
      scopeCfg.auth_error ||
      reloginRequired
    )

  const buildPrepared = (
    cfg: SourceSecretColumns | null,
  ): { headers: Headers; initial: URL; body?: string } | null => {
    const headers = new Headers(baseHeaders)
    let finalUrl = target.toString()
    let finalBody = reqBody
    if (cfg) {
      const applied = applySourceConfig({ url: finalUrl, headers, body: finalBody }, cfg)
      finalUrl = applied.url
      finalBody = applied.body
    }
    const initial = parsePublicHttpUrl(finalUrl)
    if (!initial || !sameHost(initial, base) || initial.pathname !== target.pathname) return null
    if (policy && !allowsRequestFields(policy, initial, headers, finalBody)) return null
    if (!policy?.imageOnly && method === 'GET' && needsBrowserNavigation(initial)) {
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

  let prepared = buildPrepared(scopeCfg)
  if (!prepared) {
    return c.json({ error: '地址超出授权范围' }, 403)
  }

  if (policy?.imageOnly) c.header('Cache-Control', 'private, no-store')
  const permittedRedirects = (headers: Headers) => !policy?.imageOnly && parsed.scope && !sourceHasCredentials(scopeCfg) && !hasSensitiveHeaders(headers) && !/[?&](?:token|key|auth|sign|session|password)=/i.test(prepared!.initial.toString())
    ? explicitSourceProxyOrigins(c.env, parsed.scope.kind, parsed.scope.id) : new Set<string>()

  const allowRedirectTarget = (url: URL, redirectMethod: 'GET' | 'POST') => {
    if (!parsed.scope) return isCoverProxyOrigin(url)
    const next = selectSourcePolicy(c.env, parsed.scope, url, redirectMethod)
    return !!next && !!next.imageOnly === !!policy?.imageOnly && (!sourceHasCredentials(scopeCfg) || next.credentials) &&
      allowsRequestFields(next, url, prepared!.headers, redirectMethod === 'POST' ? prepared!.body : undefined)
  }
  let upstream: Response | null = null
  let cache: Cache | null = null
  let cacheReq: Request | null = null
  let authRetries = 0

  while (true) {
    // 边缘缓存按目标地址（+稳定的 Referer）作键，不把带过期时间的签名参数算进去。
    // 带认证/Cookie 等凭证的请求不进共享缓存，避免串号或泄露私有内容。
    cache = !policy?.imageOnly && method === 'GET' && permittedRedirects(prepared.headers).size === 0 && !noCache && !sourceHasCredentials(scopeCfg) && !hasSensitiveHeaders(prepared.headers) && !/[?&](?:token|key|auth|sign|session|password)=/i.test(prepared.initial.toString()) ? edgeCache() : null
    cacheReq = cache ? cacheKeyFor(prepared.initial.toString(), prepared.headers) : null
    if (cache && cacheReq) {
      try {
        const hit = await cache.match(cacheReq)
        if (hit) {
          const hitCt = hit.headers.get('Content-Type') || 'text/html; charset=utf-8'
          const imageUrl = isImageLikeUrl(prepared.initial.toString())
          let valid = true
          if (/text\/html/i.test(hitCt)) {
            if (imageUrl) {
              valid = false
            } else {
              try {
                const hitBuf = await readBoundedBody(hit.clone(), MAX_PROXY_BYTES)
                if (looksLikeChallengeHtml(hitBuf, hitCt) || looksLikePollutedHtml(hitBuf, hitCt)) valid = false
              } catch {
                valid = false
              }
            }
          } else if (imageUrl && !/^image\//i.test(hitCt)) {
            valid = false
          }
          if (!parsed.scope && !/^image\/(?:jpeg|png|gif|webp|avif|bmp)$/i.test(hitCt)) valid = false
          if (valid) {
            const out = new Headers()
            secureResponseHeaders(out)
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

    const fetched = await fetchWithRedirects(prepared.initial, method, prepared.headers, prepared.body, permittedRedirects(prepared.headers), allowRedirectTarget)
    if (!fetched.ok || !fetched.upstream) {
      return c.json({ error: fetched.error ?? '源站连不上' }, (fetched.status ?? 502) as 403 | 502)
    }
    upstream = fetched.upstream

    let authFailure = false
    if (bookAuthManaged && (upstream.status === 401 || upstream.status === 403)) {
      const buf = await readBoundedBody(upstream, MAX_PROXY_BYTES)
      const sample = new TextDecoder().decode(buf.slice(0, 8192))
      authFailure = isBookAuthFailure(upstream.status, sample)
      if (!authFailure) {
        const rebuilt = new Headers()
        const ct = upstream.headers.get('Content-Type')
        if (ct) rebuilt.set('Content-Type', ct)
        upstream = new Response(buf, { status: upstream.status, headers: rebuilt })
      }
    }
    if (!authFailure) break

    if (reloginRequired) {
      return sourceAuthErrorResponse(BOOK_RELOGIN_CODE, BOOK_RELOGIN_MESSAGE, 401)
    }
    if (refreshFailure) {
      return sourceAuthErrorResponse(
        BOOK_REFRESH_FAILED_CODE,
        refreshFailure || BOOK_REFRESH_FAILED_MESSAGE,
        502,
      )
    }
    if (authRetries >= 1) {
      if (bookScopeId !== null) await markBookReloginRequired(c.env, bookScopeId)
      return sourceAuthErrorResponse(BOOK_RELOGIN_CODE, BOOK_RELOGIN_MESSAGE, 401)
    }

    const refreshToken = (scopeCfg?.refresh_token ?? '').trim()
    if (bookScopeId !== null && scopeCfg && refreshToken) {
      const r = await refreshBookSourceConfig(c.env, bookScopeId, { failedToken: scopeCfg.token ?? null })
      if (r.ok) {
        scopeCfg = r.row
        authRetries++
        const nextPrepared = buildPrepared(scopeCfg)
        if (!nextPrepared) return c.json({ error: '地址超出授权范围' }, 403)
        prepared = nextPrepared
        continue
      }
      if (r.reloginRequired) {
        return sourceAuthErrorResponse(BOOK_RELOGIN_CODE, BOOK_RELOGIN_MESSAGE, 401)
      }
      return sourceAuthErrorResponse(
        BOOK_REFRESH_FAILED_CODE,
        r.message || BOOK_REFRESH_FAILED_MESSAGE,
        502,
      )
    }

    if (bookScopeId !== null && scopeCfg?.token) {
      await markBookReloginRequired(c.env, bookScopeId)
    }
    return sourceAuthErrorResponse(BOOK_RELOGIN_CODE, BOOK_RELOGIN_MESSAGE, 401)
  }

  if (!upstream) return c.json({ error: '源站连不上' }, 502)

  // An explicit dedicated CDN is an image-only relay, not an unrestricted
  // anonymous GET proxy. No cache, bounded body, forced verified raster type.
  if (policy?.imageOnly) {
    const out = new Headers({ 'Cache-Control': 'private, no-store' })
    secureResponseHeaders(out)
    const declared = (upstream.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase()
    const raster = /^image\/(?:jpeg|png|gif|webp|avif|bmp)$/
    const failed = () => {
      void upstream!.body?.cancel().catch(() => undefined)
      out.set('Content-Type', 'text/plain; charset=utf-8')
      return new Response('图片代理未收到允许的栅格图片', {status:502, headers:out})
    }
    if (upstream.status !== 200 || declared && declared !== 'application/octet-stream' && !raster.test(declared)) return failed()
    let bytes: ArrayBuffer
    try { bytes = await readBoundedBody(upstream, 8 * 1024 * 1024) }
    catch { return failed() }
    const sniffed = sniffImageMime(bytes)
    if (!sniffed || !raster.test(sniffed) || declared && declared !== 'application/octet-stream' && declared !== sniffed) return failed()
    out.set('Content-Type', sniffed)
    return new Response(bytes, {status:200, headers:out})
  }

  const out = new Headers()
  let ct = upstream.headers.get('Content-Type') ?? ''
  let body: BodyInit | null = upstream.body
  let buffered: ArrayBuffer | null = null
  const imageUrl = isImageLikeUrl(prepared.initial.toString())
  let pollutedHtml = false

  if (/text\/html/i.test(ct) && (method === 'GET' || !/charset\s*=/i.test(ct))) {
    let buf = await readBoundedBody(upstream, MAX_PROXY_BYTES)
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
        const again = await fetchWithRedirects(prepared.initial, 'GET', retryHeaders, undefined, permittedRedirects(prepared.headers), allowRedirectTarget)
        if (!again.ok || !again.upstream) break
        const againCt = again.upstream.headers.get('Content-Type') ?? ''
        if (!/text\/html/i.test(againCt)) {
          again.upstream.body?.cancel().catch(() => undefined)
          break
        }
        const againBuf = await readBoundedBody(again.upstream, MAX_PROXY_BYTES)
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
      buf = await readBoundedBody(upstream, MAX_PROXY_BYTES)
    }
    if (buf) {
      buffered = buf
      body = buf
      const sniffed = sniffImageMime(buf)
      if (sniffed) ct = sniffed
    }
  }

  if (!buffered) {
    buffered = await readBoundedBody(upstream, MAX_PROXY_BYTES)
    body = buffered
  }
  if (!parsed.scope) {
    const sniffed = sniffImageMime(buffered)
    if (!sniffed) return c.json({ error: '封面代理仅允许图片' }, 502)
    ct = sniffed
  }
  const shareable = !!cache && !!cacheReq && canShareResponse(upstream)
  secureResponseHeaders(out)
  const isJson = /application\/json/i.test(ct)
  const htmlMismatch = imageUrl && /text\/html/i.test(ct)
  const challenge = !!buffered && /text\/html/i.test(ct) && looksLikeChallengeHtml(buffered, ct)
  const suspicious = challenge || htmlMismatch
  const retryAfter = upstream.headers.get('Retry-After')
  if (retryAfter) out.set('Retry-After', retryAfter.slice(0, 32))
  if (ok && (suspicious || pollutedHtml) && !out.has('Retry-After')) out.set('Retry-After', '2')
  out.set(
    'Cache-Control',
    !ok || !shareable || isJson || suspicious || pollutedHtml ? 'private, no-store' : `public, max-age=${CACHE_TTL_SECONDS}`,
  )
  if (pollutedHtml) out.set('X-Moe-Polluted', '1')
  out.set('Content-Type', ct || 'text/html; charset=utf-8')

  if (shareable && cache && cacheReq && ok && !isJson && !suspicious && !pollutedHtml &&
      buffered.byteLength <= MAX_CACHE_BYTES &&
      !looksLikeChallengeHtml(buffered, ct) && !looksLikePollutedHtml(buffered, ct)) {
    const storeHeaders = new Headers()
    secureResponseHeaders(storeHeaders)
    storeHeaders.set('Content-Type', ct || 'text/html; charset=utf-8')
    storeHeaders.set('Cache-Control', `public, max-age=${CACHE_TTL_SECONDS}`)
    const task = cache.put(cacheReq, new Response(buffered.slice(0), { status: upstream.status, headers: storeHeaders })).catch(() => undefined)
    try { c.executionCtx.waitUntil(task) } catch { /* 缓存失败不影响响应 */ }
  }

  // 盾页或「图片地址返回 HTML」统一转成可重试的网关错误，客户端退避后会再试
  const status = ok && suspicious ? (challenge ? 503 : 502) : upstream.status
  return new Response([204, 205, 304].includes(status) ? null : body, { status, headers: out })
}
