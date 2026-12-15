import type { Context } from 'hono'
import type { Bindings } from '../../lib/types'
import { getSecret } from '../../lib/secret'
import { applySourceConfig, loadSourceConfig, type SourceKind } from '../../lib/sourceConfig'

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
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
}

async function hmac(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return bytesToB64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(payload))))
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
  const exp = Math.floor(Date.now() / 1000) + ttlSec
  const scopePart = scope ? `${scope.kind}:${scope.id}` : ''
  const payload = scope ? `${base}|${referer}|${exp}|${scopePart}` : `${base}|${referer}|${exp}`
  const sig = await hmac(await getSecret(env, db, 'stream'), payload)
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
    const expect = await hmac(await getSecret(env, db, 'stream'), payload)
    if (expect !== o.s) return null

    const u = new URL(o.b)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return { base: o.b, referer, scope }
  } catch {
    return null
  }
}

/** 目标必须和签名时的主地址同域 */
function sameHost(target: URL, base: URL): boolean {
  return target.host === base.host
}

/**
 * 允许书源透传给源站的请求头。
 * 有些站要签名（x-auth-signature）、设备信息（deviceinfo）或 API key，
 * 不放行的话书源只能拿到未授权的响应。
 */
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
  // 禁漫天堂（recode-jm）用 token + tokenparam 做接口鉴权，缺了源站只回非加密结构
  'token',
  'tokenparam',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'sec-fetch-user',
  'sec-fetch-storage-access',
  'cookie',
])

export async function handleFetch(c: Context<Env>) {
  const key = c.req.query('k') ?? ''
  const raw = c.req.query('u') ?? ''
  if (!key || !raw) return c.json({ error: '缺少参数' }, 400)

  const parsed = await parseFetchKey(c.env, c.env.DB, key)
  if (!parsed) return c.json({ error: '密钥无效或已过期' }, 403)

  let target: URL
  try {
    target = new URL(raw)
  } catch {
    return c.json({ error: '地址无效' }, 400)
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return c.json({ error: '只支持 http/https' }, 400)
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

  // 书源自己的头走 x-proxy-* 前缀进来，校验后还原成真实头名
  for (const [k, v] of Object.entries(c.req.header())) {
    const m = k.match(/^x-proxy-(.+)$/i)
    if (!m || !FORWARDABLE.has(m[1].toLowerCase())) continue
    headers.set(m[1].toLowerCase(), v)
  }

  // 登录之类要 POST，请求体原样转给源站
  const reqBody = method === 'POST' ? await c.req.text() : undefined

  // 源配置里的凭据只在这里注入，客户端始终拿不到原值
  let finalUrl = target.toString()
  let finalBody = reqBody
  if (parsed.scope) {
    const cfg = await loadSourceConfig(c.env.DB, parsed.scope.kind, parsed.scope.id)
    if (cfg) {
      const applied = applySourceConfig({ url: finalUrl, headers, body: finalBody }, cfg)
      finalUrl = applied.url
      finalBody = applied.body
    }
  }

  let upstream: Response
  try {
    upstream = await fetch(finalUrl, { method, headers, body: finalBody, redirect: 'follow' })
  } catch {
    return c.json({ error: '源站连不上' }, 502)
  }

  const out = new Headers()
  out.set('Access-Control-Allow-Origin', '*')

  let ct = upstream.headers.get('Content-Type') ?? ''
  let body: BodyInit | null = upstream.body

  // 不少老书站是 GBK 编码但响应头不带 charset，浏览器只能按 UTF-8 解，结果整页乱码。
  // 这里从 HTML 头部把 charset 找出来补进响应头，解码仍然交给浏览器。
  // 只对 HTML 做，图片之类照旧走流，不占内存。
  if (/text\/html/i.test(ct) && !/charset\s*=/i.test(ct)) {
    const buf = await upstream.arrayBuffer()
    const head = new TextDecoder('latin1').decode(buf.slice(0, 2048))
    const m = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i)
    if (m) ct = `${ct}; charset=${m[1]}`
    body = buf
  }

  // JSON 接口不能缓存：有的站（禁漫天堂）用请求那一刻的时间戳加密响应，
  // 缓存下来的旧响应拿新的时间戳去解必然是乱码。HTML 和图片照旧缓存十分钟。
  // 出错的响应也不能缓存，不然 Cloudflare 403 验证页会被边缘节点反复发给后续请求。
  const cacheable = upstream.status >= 200 && upstream.status < 300
  out.set('Cache-Control', !cacheable || /application\/json/i.test(ct) ? 'no-store' : 'public, max-age=600')
  out.set('Content-Type', ct || 'text/html; charset=utf-8')

  return new Response(body, { status: upstream.status, headers: out })
}
