import type { Bindings } from '../../lib/types'

export interface OpenListConfig {
  url: string
  token: string
  root: string
}

/** 配好了给 cfg，配不好给一句能直接显示给用户的 error */
export interface OpenListState {
  cfg: OpenListConfig | null
  error: string
}

export interface DriveFile {
  name: string
  size: number
  isDir: boolean
  modified: string | null
  sign: string | null
  thumb: string | null
  type: string | null
}

/**
 * 地址、令牌、账号密码都能从后台配（存 site_config），后台配置优先、环境变量兜底。
 * 只填了账号密码时先登录换 token，结果缓存 10 分钟——OpenList 重启会作废 token，
 * 缓存太久会一直报未授权。
 * 失败不抛异常：调用点都在 try 外面，抛出去会变成裸 500。
 */
export async function resolveConfig(env: Bindings, db: D1Database): Promise<OpenListState> {
  const { results } = await db
    .prepare("SELECT key, value FROM site_config WHERE key IN ('openlist_url','openlist_token','openlist_user','openlist_pass','openlist_public_root')")
    .all<{ key: string; value: string }>()
  const m = new Map((results ?? []).map((r) => [r.key, (r.value ?? '').trim()]))

  const url = (m.get('openlist_url') || (env.OPENLIST_URL ?? '').trim()).replace(/\/+$/, '')
  if (!url) return { cfg: null, error: '还没有填 OpenList 地址' }

  const root = normalizePath(m.get('openlist_public_root') || '/')
  if (!root) return { cfg: null, error: '公开目录配置无效' }
  const token = m.get('openlist_token') || (env.OPENLIST_TOKEN ?? '').trim()
  if (token) return { cfg: { url, token, root }, error: '' }

  const user = m.get('openlist_user') || ''
  const pass = m.get('openlist_pass') || ''
  if (!user || !pass) return { cfg: null, error: '既没有令牌，也没填用户名和密码' }

  try {
    return { cfg: { url, token: await loginToken(env, url, user, pass), root }, error: '' }
  } catch (e) {
    return { cfg: null, error: e instanceof Error ? e.message : '登录失败' }
  }
}

async function loginToken(env: Bindings, url: string, user: string, pass: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([url, user, pass])))
  const key = 'openlist-token-v2:' + Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('')
  try { const hit = await env.CACHE?.get(key); if (hit) return hit } catch { /* KV 限额时仍可登录 */ }

  const res = await fetch(url + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; MoeBLog/1.0)' },
    body: JSON.stringify({ username: user, password: pass }),
    signal: AbortSignal.timeout(12_000),
    redirect: 'manual',
  })
  const data = (await res.json().catch(() => null)) as
    | { code?: number; message?: string; data?: { token?: string } }
    | null
  const token = data?.data?.token
  if (!token) {
    throw new Error('OpenList 登录没通过：' + String(data?.message || 'HTTP ' + res.status).slice(0, 60))
  }

  try { await env.CACHE?.put(key, token, { expirationTtl: 600 }) } catch { /* 缓存失败不影响已获 token */ }
  return token
}

/** 路径必须以 / 开头，不允许 .. 穿越 */
export function normalizePath(raw: string): string | null {
  const p = raw.trim()
  if (!p.startsWith('/')) return null
  if (p.length > 400 || /[\\\x00-\x1f\x7f]/.test(p)) return null
  const forbidden = (value: string) => /[\\\x00-\x1f\x7f]/.test(value) ||
    value.split('/').some((seg) => seg === '..' || seg === '.')
  if (forbidden(p)) return null
  // 多次解码校验路径穿越，但保留合法文件名的原始字面值。
  let decoded = p
  for (let i = 0; i < 5; i++) {
    if (!/%[0-9a-f]{2}/i.test(decoded)) break
    try { const next = decodeURIComponent(decoded); if (forbidden(next)) return null; if (next === decoded) break; decoded = next }
    catch { return null }
  }
  if (/%[0-9a-f]{2}/i.test(decoded)) return null
  return p.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/'
}

export function publicDrivePath(cfg: OpenListConfig, raw: string): string | null {
  const path = normalizePath(raw)
  if (!path) return null
  return cfg.root === '/' ? path : cfg.root + (path === '/' ? '' : path)
}

async function call<T>(cfg: OpenListConfig, endpoint: string, body: unknown): Promise<T> {
  const res = await fetch(cfg.url + endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: cfg.token,
      'User-Agent': 'Mozilla/5.0 (compatible; MoeBLog/1.0)',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
    redirect: 'manual',
  })

  if (!res.ok) throw new Error(`OpenList 返回 ${res.status}`)

  const data = (await res.json()) as { code?: number; message?: string; data?: T }
  if (data.code !== 200) throw new Error(data.message || 'OpenList 报错')
  return data.data as T
}

interface RawList {
  content?: Array<{
    name: string
    size: number
    is_dir: boolean
    modified?: string
    sign?: string
    thumb?: string
    type?: number
  }>
  total?: number
  readme?: string
  provider?: string
}

/** 列目录。只拉一层，不递归 —— 递归会撞上单次请求 50 个子请求的上限。 */
export async function listDir(cfg: OpenListConfig, path: string, page = 1) {
  const d = await call<RawList>(cfg, '/api/fs/list', { path, page, per_page: 200, refresh: false })
  const files: DriveFile[] = (d.content ?? []).map((f) => ({
    name: f.name,
    size: f.size ?? 0,
    isDir: !!f.is_dir,
    modified: f.modified ?? null,
    sign: f.sign ?? null,
    thumb: f.thumb ?? null,
    type: f.type != null ? String(f.type) : null,
  }))

  return { files, total: d.total ?? files.length, readme: d.readme ?? null, provider: d.provider ?? null }
}

interface RawGet {
  raw_url?: string
  sign?: string
  name?: string
  size?: number
  is_dir?: boolean
}

/** 实时换取下载直链。直链一般 1–2 小时过期，所以不缓存。 */
export async function getLink(cfg: OpenListConfig, path: string): Promise<string> {
  const d = await call<RawGet>(cfg, '/api/fs/get', { path })
  if (d.raw_url) {
    const u = new URL(d.raw_url)
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error('无效下载地址')
    return u.toString()
  }

  const encoded = path.split('/').map(encodeURIComponent).join('/')
  const sign = d.sign ? `?sign=${encodeURIComponent(d.sign)}` : ''
  return `${cfg.url}/d${encoded}${sign}`
}
