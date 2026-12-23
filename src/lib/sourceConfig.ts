import type { Bindings } from './types'
import { cached, invalidate } from './cache'
export type SourceKind = 'comic' | 'book'

/** 客户端 Worker 不会拿到真实凭据，只用这些占位符；代理转发时替换成服务端保存的值 */
export const SECRET_PLACEHOLDERS = {
  account: '__MOE_SRC_ACCOUNT__',
  password: '__MOE_SRC_PASSWORD__',
  token: '__MOE_SRC_TOKEN__',
  cookie: '__MOE_SRC_COOKIE__',
} as const

export interface SourceSecretColumns {
  headers: string | null
  cookie: string | null
  token: string | null
  account: string | null
  password: string | null
  source_url?: string | null
}

export interface SourceConfigSummary {
  headers_configured: number
  cookie_configured: number
  token_configured: number
  account_configured: number
  password_configured: number
}

export const CONFIG_FIELDS = ['headers', 'cookie', 'token', 'account', 'password'] as const
export type ConfigField = (typeof CONFIG_FIELDS)[number]

export const CONFIG_SUMMARY_COLUMNS = `
  CASE WHEN headers IS NOT NULL AND TRIM(headers) <> '' THEN 1 ELSE 0 END AS headers_configured,
  CASE WHEN cookie IS NOT NULL AND TRIM(cookie) <> '' THEN 1 ELSE 0 END AS cookie_configured,
  CASE WHEN token IS NOT NULL AND TRIM(token) <> '' THEN 1 ELSE 0 END AS token_configured,
  CASE WHEN account IS NOT NULL AND TRIM(account) <> '' THEN 1 ELSE 0 END AS account_configured,
  CASE WHEN password IS NOT NULL AND TRIM(password) <> '' THEN 1 ELSE 0 END AS password_configured
`

const MAX_HEADERS_RAW = 16_384
const MAX_HEADER_COUNT = 50
const MAX_HEADER_VALUE = 4096
const MAX_COOKIE = 8192
const MAX_TOKEN = 8192
const MAX_ACCOUNT = 256
const MAX_PASSWORD = 512

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const HEADER_VALUE_BAD_RE = /[\u0000-\u0008\u000a-\u001f\u007f]/
const CONTROL_RE = /[\u0000-\u001f\u007f]/
const BLOCKED_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
])

const FIELD_LABELS: Record<ConfigField, string> = {
  headers: '请求头',
  cookie: 'Cookie',
  token: 'Token',
  account: '账号',
  password: '密码',
}

export type ConfigUpdate = Partial<Record<ConfigField, string | null>>

export type ParseConfigResult = { ok: true; update: ConfigUpdate } | { ok: false; error: string }

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function validateHeaders(raw: string | Record<string, unknown>): { ok: true; value: string } | { ok: false; error: string } {
  let obj: unknown
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (!text) return { ok: false, error: '请求头不能为空' }
    if (text.length > MAX_HEADERS_RAW) return { ok: false, error: '请求头配置太大，最多 16 KB' }
    if (/^(<js>|@js:)/i.test(text)) {
      return { ok: false, error: '请求头不能是 JS 规则，请填写 JSON 对象，例如 {"User-Agent":"..."}' }
    }
    try {
      obj = JSON.parse(text)
    } catch {
      return { ok: false, error: '请求头必须是合法的 JSON 对象，例如 {"User-Agent":"..."}' }
    }
  } else {
    obj = raw
  }

  if (!isPlainObject(obj)) return { ok: false, error: '请求头必须是 JSON 对象，例如 {"User-Agent":"..."}' }
  const entries = Object.entries(obj)
  if (!entries.length) return { ok: false, error: '请求头 JSON 不能是空对象；要清除请使用清除操作' }
  if (entries.length > MAX_HEADER_COUNT) return { ok: false, error: `请求头最多 ${MAX_HEADER_COUNT} 项` }

  const out: Record<string, string> = {}
  for (const [rawName, rawValue] of entries) {
    const name = rawName.trim()
    if (!name || !HEADER_NAME_RE.test(name)) {
      return { ok: false, error: `请求头名称不合法：${rawName || '（空）'}` }
    }
    if (BLOCKED_HEADERS.has(name.toLowerCase())) {
      return { ok: false, error: `请求头不支持设置 ${name}` }
    }
    if (typeof rawValue !== 'string') {
      return { ok: false, error: `请求头 ${name} 的值必须是字符串` }
    }
    if (rawValue.length > MAX_HEADER_VALUE) {
      return { ok: false, error: `请求头 ${name} 的值太长` }
    }
    if (HEADER_VALUE_BAD_RE.test(rawValue)) {
      return { ok: false, error: `请求头 ${name} 的值包含非法控制字符` }
    }
    out[name] = rawValue
  }

  const value = JSON.stringify(out)
  if (value.length > MAX_HEADERS_RAW) return { ok: false, error: '请求头配置太大，最多 16 KB' }
  return { ok: true, value }
}

function validateCookie(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const text = raw.trim()
  if (!text) return { ok: false, error: 'Cookie 不能为空' }
  if (text.length > MAX_COOKIE) return { ok: false, error: 'Cookie 太长，最多 8 KB' }
  if (CONTROL_RE.test(text)) return { ok: false, error: 'Cookie 不能包含换行或控制字符' }

  const parts = text.split(';')
  const normalized: string[] = []
  for (const part of parts) {
    const seg = part.trim()
    if (!seg) continue
    const eq = seg.indexOf('=')
    if (eq <= 0) return { ok: false, error: 'Cookie 格式不对，应为 name=value，多项用分号分隔' }
    const name = seg.slice(0, eq).trim()
    if (!HEADER_NAME_RE.test(name)) return { ok: false, error: `Cookie 名称不合法：${name || '（空）'}` }
    normalized.push(seg)
  }
  if (!normalized.length) return { ok: false, error: 'Cookie 格式不对，应为 name=value，多项用分号分隔' }
  return { ok: true, value: normalized.join('; ') }
}

function validateToken(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const text = raw.trim()
  if (!text) return { ok: false, error: 'Token 不能为空' }
  if (text.length > MAX_TOKEN) return { ok: false, error: 'Token 太长，最多 8 KB' }
  if (CONTROL_RE.test(text)) return { ok: false, error: 'Token 不能包含换行或控制字符' }
  return { ok: true, value: text }
}

function validateAccount(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const text = raw.trim()
  if (!text) return { ok: false, error: '账号不能为空' }
  if (text.length > MAX_ACCOUNT) return { ok: false, error: '账号太长，最多 256 个字符' }
  if (CONTROL_RE.test(text)) return { ok: false, error: '账号不能包含换行或控制字符' }
  return { ok: true, value: text }
}

function validatePassword(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  if (!raw.trim()) return { ok: false, error: '密码不能为空' }
  if (raw.length > MAX_PASSWORD) return { ok: false, error: '密码太长，最多 512 个字符' }
  if (CONTROL_RE.test(raw)) return { ok: false, error: '密码不能包含换行或控制字符' }
  return { ok: true, value: raw }
}

const VALIDATORS: Record<ConfigField, (raw: any) => { ok: true; value: string } | { ok: false; error: string }> = {
  headers: validateHeaders,
  cookie: (v) => validateCookie(String(v)),
  token: (v) => validateToken(String(v)),
  account: (v) => validateAccount(String(v)),
  password: (v) => validatePassword(String(v)),
}

/**
 * 解析后台提交的配置更新。
 * - 字段缺省或空字符串：不修改
 * - null：清除
 * - 非空字符串：校验后覆盖
 */
export function parseConfigUpdate(body: Record<string, unknown>): ParseConfigResult {
  const update: ConfigUpdate = {}

  for (const field of CONFIG_FIELDS) {
    if (!(field in body)) continue
    const raw = body[field]
    if (raw === undefined) continue
    if (raw === null) {
      update[field] = null
      continue
    }
    if (field === 'headers' && isPlainObject(raw)) {
      const res = validateHeaders(raw)
      if (!res.ok) return res
      update.headers = res.value
      continue
    }
    if (typeof raw !== 'string') {
      return { ok: false, error: `${FIELD_LABELS[field]} 必须是字符串；留空表示不修改，null 表示清除` }
    }
    if (!raw.trim()) continue
    const res = VALIDATORS[field](raw)
    if (!res.ok) return res
    update[field] = res.value
  }

  return { ok: true, update }
}

export function configSummary(row: Partial<SourceSecretColumns>): SourceConfigSummary {
  const has = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? 1 : 0)
  return {
    headers_configured: has(row.headers),
    cookie_configured: has(row.cookie),
    token_configured: has(row.token),
    account_configured: has(row.account),
    password_configured: has(row.password),
  }
}

function parseHeadersColumn(raw: string | null): Record<string, string> {
  if (!raw) return {}
  try {
    const obj = JSON.parse(raw)
    if (!isPlainObject(obj)) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string') out[k] = v
    }
    return out
  } catch {
    return {}
  }
}

function secretMap(row: SourceSecretColumns): [string, string][] {
  return [
    [SECRET_PLACEHOLDERS.account, row.account ?? ''],
    [SECRET_PLACEHOLDERS.password, row.password ?? ''],
    [SECRET_PLACEHOLDERS.token, row.token ?? ''],
    [SECRET_PLACEHOLDERS.cookie, row.cookie ?? ''],
  ]
}

function replaceRaw(text: string, pairs: [string, string][]): string {
  let out = text
  for (const [placeholder, value] of pairs) {
    if (out.includes(placeholder)) out = out.split(placeholder).join(value)
  }
  return out
}

function replaceUrl(text: string, pairs: [string, string][]): string {
  let out = text
  for (const [placeholder, value] of pairs) {
    if (out.includes(placeholder)) out = out.split(placeholder).join(encodeURIComponent(value))
  }
  return out
}

function jsonEscape(s: string): string {
  return JSON.stringify(s).slice(1, -1)
}

function replaceBody(body: string, contentType: string, pairs: [string, string][]): string {
  if (!body.includes('__MOE_SRC_')) return body
  const isJson = /json/i.test(contentType)
  const isForm = /application\/x-www-form-urlencoded/i.test(contentType)
  let out = body
  for (const [placeholder, value] of pairs) {
    if (!out.includes(placeholder)) continue
    const replacement = isJson ? jsonEscape(value) : isForm ? encodeURIComponent(value) : value
    out = out.split(placeholder).join(replacement)
  }
  return out
}

function parseCookiePairs(header: string): [string, string][] {
  const out: [string, string][] = []
  for (const part of header.split(';')) {
    const seg = part.trim()
    if (!seg) continue
    const eq = seg.indexOf('=')
    if (eq <= 0) continue
    out.push([seg.slice(0, eq).trim(), seg.slice(eq + 1)])
  }
  return out
}

function mergeCookieHeader(existing: string | null, configured: string): string {
  const cfg = parseCookiePairs(configured)
  if (!existing || !existing.trim()) return configured
  const cfgNames = new Set(cfg.map(([n]) => n))
  const prev = parseCookiePairs(existing).filter(([n]) => !cfgNames.has(n))
  if (!prev.length && !parseCookiePairs(existing).length) return `${existing}; ${configured}`
  return [...prev, ...cfg].map(([n, v]) => `${n}=${v}`).join('; ')
}

function formatAuthToken(token: string): string {
  if (/^[A-Za-z][A-Za-z0-9+.-]*\s+/.test(token)) return token
  return `Bearer ${token}`
}

function basicAuth(account: string, password: string): string {
  const bytes = new TextEncoder().encode(`${account}:${password}`)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return `Basic ${btoa(bin)}`
}

export interface ApplyConfigInput {
  url: string
  headers: Headers
  body?: string
}

/**
 * 在代理转发前注入源配置。占位符会替换成真实凭据，客户端始终拿不到原值。
 * 配置的 headers 优先于书源动态头；Token 优先于账号密码（HTTP Basic）。
 */
export function applySourceConfig(input: ApplyConfigInput, row: SourceSecretColumns | null): { url: string; body?: string } {
  if (!row) return { url: input.url, body: input.body }

  const cfgHeaders = parseHeadersColumn(row.headers)
  const configuredAuthHeader = Object.keys(cfgHeaders).some((k) => k.toLowerCase() === 'authorization')
  for (const [k, v] of Object.entries(cfgHeaders)) input.headers.set(k, v)

  const pairs = secretMap(row)
  let usedTokenPlaceholder = false
  // 书源动态头里的占位符（x-proxy-* 已还原）
  for (const [k, v] of [...input.headers.entries()]) {
    if (v.includes('__MOE_SRC_')) {
      if (v.includes(SECRET_PLACEHOLDERS.token)) usedTokenPlaceholder = true
      input.headers.set(k, replaceRaw(v, pairs))
    }
  }

  const url = replaceUrl(input.url, pairs)
  const contentType = input.headers.get('content-type') ?? ''
  const body = input.body !== undefined ? replaceBody(input.body, contentType, pairs) : undefined

  if (row.cookie) {
    input.headers.set('cookie', mergeCookieHeader(input.headers.get('cookie'), row.cookie))
  }

  if (!configuredAuthHeader && !usedTokenPlaceholder) {
    const cur = input.headers.get('authorization')?.trim() ?? ''
    if (row.token) {
      if (!cur) input.headers.set('authorization', formatAuthToken(row.token))
      else if (/^(Bearer|Token|Basic|Bot|JWT|OAuth)$/i.test(cur)) input.headers.set('authorization', `${cur} ${row.token}`)
    } else if (row.account && row.password && !cur) {
      input.headers.set('authorization', basicAuth(row.account, row.password))
    }
  }

  return { url, body }
}

function sourceConfigCacheKey(kind: SourceKind, id: number): string {
  return `source-config:${kind === 'book' ? 'public-v3' : 'v2'}:${kind}:${id}`
}

/**
 * 源配置（含凭据）只缓存在私有 KV binding 里，仅代理层在服务端读取，绝不进入 HTTP 响应或公开缓存。
 * 后台修改凭据/登录结果保存后会立刻删对应键，下一次代理请求即可读到新值。
 */
export async function loadSourceConfig(env: Bindings, kind: SourceKind, id: number): Promise<SourceSecretColumns | null> {
  const table = kind === 'comic' ? 'comic_sources' : 'book_sources'
  const columns =
    kind === 'book'
      ? 'headers'
      : 'headers, cookie, token, account, password'
  const data = await cached<{ row: SourceSecretColumns | null }>(
    env,
    sourceConfigCacheKey(kind, id),
    3600,
    async () => {
      const row = await env.DB.prepare(`SELECT ${columns} FROM ${table} WHERE id = ?`)
        .bind(id)
        .first<SourceSecretColumns>()
      // A new book cache namespace stores only public headers, not old account fields.
      if(kind==='book' && row) return {row:{headers:JSON.stringify(publicBookHeaders(row.headers)),cookie:null,token:null,account:null,password:null}}
      return { row: row ?? null }
    },
  )
  return kind === 'book' && data.row ? {headers:data.row.headers, cookie:null,token:null,account:null,password:null} : data.row
}

export async function invalidateSourceConfig(env: Bindings, kind: SourceKind, id: number): Promise<void> {
  await invalidate(env, sourceConfigCacheKey(kind, id))
}

function extractHostsFromText(text: string, hosts: Set<string>): void {
  for (const m of text.matchAll(/https?:\/\/[^\s"'`<>\\]+/gi)) {
    const candidate = m[0].replace(/[),.;\]}]+$/g, '')
    try {
      const u = new URL(candidate)
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        hosts.add(u.host.toLowerCase())
        hosts.add(u.hostname.toLowerCase())
      }
    } catch {
      /* 忽略解析不了的片段 */
    }
  }
  for (const m of text.matchAll(/\b((?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?)\b/gi)) {
    const h = m[1].toLowerCase()
    if (!/^[\d.]+$/.test(h)) hosts.add(h)
  }
}

/** 仅允许给书源脚本/规则里出现过的域名注入凭据，避免拿着源 key 去别的站套凭据 */
export function allowedHostsForSource(
  kind: SourceKind,
  source: { script?: string | null; rule_json?: string | null; source_url?: string | null },
): Set<string> {
  const hosts = new Set<string>()
  if (kind === 'book') {
    if (source.source_url) extractHostsFromText(String(source.source_url), hosts)
    if (source.rule_json) extractHostsFromText(String(source.rule_json), hosts)
  } else {
    if (source.script) extractHostsFromText(String(source.script), hosts)
  }
  return hosts
}

export function isHostAllowed(url: string, hosts: Set<string>): boolean {
  try {
    const u = new URL(url)
    return hosts.has(u.host.toLowerCase()) || hosts.has(u.hostname.toLowerCase())
  } catch {
    return false
  }
}

export function hasAccountLoginMethod(script: string): boolean {
  for (const m of script.matchAll(/\baccount\s*=\s*\{/g)) {
    const at = m.index ?? 0
    const part = script.slice(at, at + 6000)
    if (/\blogin\s*[:=]/.test(part)) return true
  }
  return false
}

// External book-source login is not supported. Preserve only clearly public
// navigation/request preferences; never read or substitute legacy credentials.
const BOOK_PUBLIC_HEADERS = new Set(['accept','accept-language','content-type','user-agent','referer','origin','x-requested-with','cache-control','pragma'])
export function isPublicBookHeader(name:string):boolean { return BOOK_PUBLIC_HEADERS.has(name.toLowerCase()) }
export const BOOK_PUBLIC_CONFIG_SUMMARY_COLUMNS =
  'CASE WHEN headers IS NOT NULL AND TRIM(headers) <> \'\' THEN 1 ELSE 0 END AS headers_configured'
export function bookPublicConfigSummary(row: Partial<SourceSecretColumns>) {
  return {headers_configured: Object.keys(publicBookHeaders(row.headers ?? null)).length ? 1 : 0}
}
function publicBookHeaders(raw: string | null): Record<string,string> {
  const out: Record<string,string> = {}
  for (const [name,value] of Object.entries(parseHeadersColumn(raw))) {
    if (isPublicBookHeader(name) && !value.includes('__MOE_SRC_')) out[name]=value
  }
  return out
}
export function parseBookPublicConfigUpdate(body: Record<string,unknown>) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k=>k !== 'headers'))
    return {ok:false,error:'仅支持无需登录的书源和公开请求头'} as const
  const parsed=parseConfigUpdate(body)
  if (!parsed.ok) return parsed
  const headers=parsed.update.headers
  if (typeof headers==='string' && Object.keys(parseHeadersColumn(headers)).length!==Object.keys(publicBookHeaders(headers)).length)
    return {ok:false,error:'仅允许公开请求头，不支持书源登录凭据'} as const
  return parsed
}
export function applyPublicBookHeaders(headers: Headers, raw: string|null) {
  for (const [name,value] of Object.entries(publicBookHeaders(raw))) headers.set(name,value)
}
