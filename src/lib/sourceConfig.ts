import type { Bindings } from './types'
import { cached, invalidate } from './cache'
import { BOOK_NON_AUDIO_SQL } from './bookSourceKind'
export type SourceKind = 'comic' | 'book'

export interface SourceSecretColumns {
  headers: string | null
  comicProfile?: 'copy' | 'jm'
}
export type ConfigField = 'headers'
export type ConfigUpdate = Partial<Record<ConfigField, string | null>>
export type ParseConfigResult = { ok: true; update: ConfigUpdate } | { ok: false; error: string }

const MAX_HEADERS_RAW = 16_384
const MAX_HEADER_COUNT = 50
const MAX_HEADER_VALUE = 4096

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const HEADER_VALUE_BAD_RE = /[\u0000-\u0008\u000a-\u001f\u007f]/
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

function parseConfigUpdate(body: Record<string, unknown>): ParseConfigResult {
  const raw = body.headers
  if (raw === null) return {ok:true, update:{headers:null}}
  if (raw === undefined || typeof raw==='string' && !raw.trim()) return {ok:true, update:{}}
  if (typeof raw !== 'string' && !isPlainObject(raw)) return {ok:false,error:'请求头必须是 JSON 对象'}
  const result=validateHeaders(raw)
  return result.ok ? {ok:true,update:{headers:result.value}} : result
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

function sourceConfigCacheKey(kind: SourceKind, id: number): string {
  return `source-config:public-v4:${kind}:${id}`
}

/**
 * 源配置只缓存公开请求头，旧账号字段不再读取。
 * 后台修改配置后会立刻删对应键，下一次代理请求即可读到新值。
 */
export async function loadSourceConfig(env: Bindings, kind: SourceKind, id: number): Promise<SourceSecretColumns | null> {
  const table = kind === 'comic' ? 'comic_sources' : 'book_sources'
  // 只取脚本开头识别内置协议，管理员自定义的源标识不一定与脚本 key 相同。
  const columns = kind === 'comic' ? 'headers, substr(script, 1, 512) AS preamble' : 'headers'
  const data = await cached<{ row: SourceSecretColumns | null }>(
    env,
    sourceConfigCacheKey(kind, id),
    3600,
    async () => {
      const row = await env.DB.prepare(`SELECT ${columns} FROM ${table} WHERE id = ?${kind === 'book' ? ' AND enabled = 1 AND ' + BOOK_NON_AUDIO_SQL : ' AND enabled = 1'}`)
        .bind(id)
        .first<SourceSecretColumns & { preamble?: string }>()
      if (!row) return { row: null }
      const result: SourceSecretColumns = { headers: JSON.stringify(publicBookHeaders(row.headers)) }
      if (row.preamble && /^\s*class\s+CopyManga\s+extends\s+ComicSource\b/.test(row.preamble)) result.comicProfile = 'copy'
      if (row.preamble && /^\s*class\s+JM\s+extends\s+ComicSource\b/.test(row.preamble)) result.comicProfile = 'jm'
      return { row: result }
    },
    // 失效的源只在本实例短暂记忆，避免每个缺失 ID 都占用一次 KV 写入。
    { shouldWriteKV: ({ row }) => row !== null },
  )
  return data.row ? {headers:JSON.stringify(publicBookHeaders(data.row.headers)), comicProfile:data.row.comicProfile} : null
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

/** 仅允许在书源脚本/规则已声明的域名应用公开配置 */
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

// External book and comic-source login is not supported. Preserve only clearly public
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
    return {ok:false,error:'仅支持无需登录的内容源和公开请求头'} as const
  const parsed=parseConfigUpdate(body)
  if (!parsed.ok) return parsed
  const headers=parsed.update.headers
  if (typeof headers==='string' && Object.keys(parseHeadersColumn(headers)).length!==Object.keys(publicBookHeaders(headers)).length)
    return {ok:false,error:'仅允许公开请求头，不支持内容源登录凭据'} as const
  return parsed
}
export function applyPublicBookHeaders(headers: Headers, raw: string|null) {
  for (const [name,value] of Object.entries(publicBookHeaders(raw))) headers.set(name,value)
}
