import type { Bindings } from './types'
import { invalidate } from './cache'
import { sourcePolicyOrigins } from './sourcePolicy'
import {
  BOOK_AUTH_ERROR_RELOGIN,
  BOOK_RELOGIN_MESSAGE,
  BOOK_REFRESH_FAILED_MESSAGE,
  aliceRefresh,
  bookAuthBase,
} from './bookAuth'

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
  refresh_token?: string | null
  token_expires_at?: number | null
  auth_error?: string | null
  source_url?: string | null
  policy_rule?: string | null
}

export interface SourceConfigSummary {
  headers_configured: number
  cookie_configured: number
  token_configured: number
  account_configured: number
  password_configured: number
}

export interface BookConfigSummary extends SourceConfigSummary {
  refresh_token_configured: number
  token_expires_at: number | null
  relogin_required: number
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

export const BOOK_CONFIG_SUMMARY_COLUMNS = `
  ${CONFIG_SUMMARY_COLUMNS},
  CASE WHEN refresh_token IS NOT NULL AND TRIM(refresh_token) <> '' THEN 1 ELSE 0 END AS refresh_token_configured,
  token_expires_at AS token_expires_at,
  CASE WHEN auth_error IS NOT NULL AND TRIM(auth_error) <> '' THEN 1 ELSE 0 END AS relogin_required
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

export function bookConfigSummary(row: Partial<SourceSecretColumns>): BookConfigSummary {
  return {
    ...configSummary(row),
    refresh_token_configured: typeof row.refresh_token === 'string' && row.refresh_token.trim() !== '' ? 1 : 0,
    token_expires_at: typeof row.token_expires_at === 'number' ? row.token_expires_at : null,
    relogin_required: typeof row.auth_error === 'string' && row.auth_error.trim() !== '' ? 1 : 0,
  }
}

export function parseHeadersColumn(raw: string | null): Record<string, string> {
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
  return `source-config:v2:${kind}:${id}`
}

interface BookAuthRow extends SourceSecretColumns {
  refresh_token: string | null
  token_expires_at: number | null
  auth_error: string | null
  source_url: string | null
}

export type BookRefreshResult =
  | { ok: true; row: BookAuthRow }
  | { ok: false; reloginRequired: boolean; message: string }

const bookRefreshInflight = new Map<number, Promise<BookRefreshResult>>()

/**
 * 源配置（含凭据）只缓存在私有 KV binding 里，仅代理层在服务端读取，绝不进入 HTTP 响应或公开缓存。
 * 后台修改凭据/登录结果保存后会立刻删对应键，下一次代理请求即可读到新值。
 */
export async function loadSourceConfig(env: Bindings, kind: SourceKind, id: number): Promise<SourceSecretColumns | null> {
  const table = kind === 'comic' ? 'comic_sources' : 'book_sources'
  const columns =
    kind === 'book'
      ? 'headers, cookie, token, account, password, refresh_token, token_expires_at, auth_error, source_url, CASE WHEN headers IS NOT NULL OR cookie IS NOT NULL OR token IS NOT NULL OR account IS NOT NULL OR password IS NOT NULL OR refresh_token IS NOT NULL THEN rule_json END AS policy_rule'
      : 'headers, cookie, token, account, password, CASE WHEN headers IS NOT NULL OR cookie IS NOT NULL OR token IS NOT NULL OR account IS NOT NULL OR password IS NOT NULL THEN script END AS policy_rule'
  // 授权状态必须实时读取 D1，而不是最终一致的 KV。
  return await env.DB.prepare(`SELECT ${columns} FROM ${table} WHERE id = ? AND enabled = 1`)
    .bind(id).first<SourceSecretColumns>()
}

export async function invalidateSourceConfig(env: Bindings, kind: SourceKind, id: number): Promise<void> {
  await invalidate(env, sourceConfigCacheKey(kind, id))
}

export async function markBookReloginRequired(env: Bindings, id: number): Promise<void> {
  await env.DB.prepare(
    `UPDATE book_sources SET token = NULL, refresh_token = NULL, token_expires_at = NULL, auth_error = ? WHERE id = ?`,
  )
    .bind(BOOK_AUTH_ERROR_RELOGIN, id)
    .run()
  await invalidateSourceConfig(env, 'book', id)
}

/**
 * 用 refresh_token 换新的 access_token。每次先读 D1 最新行，避免其他边缘节点已经续期后
 * 又拿旧 refresh_token 去轮换；同一 isolate 内并发请求共享一次续期。
 */
export async function refreshBookSourceConfig(
  env: Bindings,
  id: number,
  opts: { failedToken?: string | null; nowSec?: number } = {},
): Promise<BookRefreshResult> {
  const pending = bookRefreshInflight.get(id)
  if (pending) return pending

  const failedToken = opts.failedToken ?? null
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000)
  const task = (async (): Promise<BookRefreshResult> => {
    const row = await env.DB.prepare(
      `SELECT headers, cookie, token, account, password, refresh_token, token_expires_at, auth_error, source_url
       FROM book_sources WHERE id = ? AND enabled = 1`,
    )
      .bind(id)
      .first<BookAuthRow>()
    if (!row) return { ok: false, reloginRequired: false, message: '书源配置不存在' }
    if (row.auth_error === BOOK_AUTH_ERROR_RELOGIN) {
      return { ok: false, reloginRequired: true, message: BOOK_RELOGIN_MESSAGE }
    }
    if (failedToken) {
      if (row.token && row.token !== failedToken) return { ok: true, row }
    } else if (typeof row.token_expires_at === 'number' && row.token_expires_at > now + 60) {
      return { ok: true, row }
    }

    const base = bookAuthBase(row.source_url ?? '')
    if (!base) return { ok: false, reloginRequired: false, message: '书源地址无效，无法续期' }

    const refreshToken = (row.refresh_token ?? '').trim()
    if (!refreshToken) {
      if (!row.token) return { ok: true, row }
      await markBookReloginRequired(env, id)
      return { ok: false, reloginRequired: true, message: BOOK_RELOGIN_MESSAGE }
    }

    const res = await aliceRefresh(base, refreshToken)
    if (res.ok) {
      const expiresAt = now + res.expiresIn
      const nextRefresh = res.refreshToken || refreshToken
      await env.DB.prepare(
        `UPDATE book_sources SET token = ?, refresh_token = ?, token_expires_at = ?, auth_error = NULL WHERE id = ?`,
      )
        .bind(res.token, nextRefresh, expiresAt, id)
        .run()
      await invalidateSourceConfig(env, 'book', id)
      return {
        ok: true,
        row: { ...row, token: res.token, refresh_token: nextRefresh, token_expires_at: expiresAt, auth_error: null },
      }
    }
    if (res.kind === 'auth') {
      await markBookReloginRequired(env, id)
      return { ok: false, reloginRequired: true, message: BOOK_RELOGIN_MESSAGE }
    }
    return { ok: false, reloginRequired: false, message: res.error || BOOK_REFRESH_FAILED_MESSAGE }
  })()

  bookRefreshInflight.set(id, task)
  try {
    return await task
  } finally {
    if (bookRefreshInflight.get(id) === task) bookRefreshInflight.delete(id)
  }
}

function extractHostsFromText(text: string, hosts: Set<string>): void {
  for (const m of text.matchAll(/https?:\/\/[^\s"'`<>\\]+/gi)) {
    const candidate = m[0].replace(/[),.;\]}]+$/g, '')
    try {
      const u = new URL(candidate)
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        hosts.add(u.origin.toLowerCase())
      }
    } catch {
      /* 忽略解析不了的片段 */
    }
  }
  // 兼容 JS 用独立字符串保存 host 的书源，但不从任意注释/文本片段推断域名。
  for (const m of text.matchAll(/["'`]((?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?)["'`]/gi)) {
    const h = m[1].toLowerCase()
    hosts.add('https://' + h)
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

/** 可选运维白名单：仅给指定已启用源补充明确的 origin，不接受通配符。 */
export function explicitSourceProxyOrigins(env: Bindings, kind: SourceKind, id: number): Set<string> {
  const origins = new Set<string>()
  try {
    const configured = JSON.parse(env.SOURCE_PROXY_ORIGINS || '{}')[kind + ':' + id]
    if (Array.isArray(configured)) for (const raw of configured.slice(0, 32)) {
      if (typeof raw !== 'string') continue
      try {
        const u = new URL(raw)
        if (['http:', 'https:'].includes(u.protocol) && raw === u.origin && !u.username && !u.password) origins.add(u.origin)
      } catch { /* 不合法的项不影响其余 origin */ }
    }
  } catch { /* 格式异常只使用现有规则 */ }
  return origins
}

export function sourceProxyOrigins(env: Bindings, kind: SourceKind, id: number, source: { script?: string | null; rule_json?: string | null; source_url?: string | null }): Set<string> {
  return new Set([...allowedHostsForSource(kind, source), ...explicitSourceProxyOrigins(env, kind, id), ...sourcePolicyOrigins(env, kind, id)])
}

export function isHostAllowed(url: string, hosts: Set<string>): boolean {
  try {
    const u = new URL(url)
    return hosts.has(u.origin.toLowerCase())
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
