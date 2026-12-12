import type { Bindings } from '../../lib/types'

export interface OpenListConfig {
  url: string
  token: string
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
 * 地址优先取环境变量，其次取后台存进 site_config 的值。
 * 令牌只从环境变量读，不进数据库。
 */
export async function resolveConfig(env: Bindings, db: D1Database): Promise<OpenListConfig | null> {
  const token = (env.OPENLIST_TOKEN ?? '').trim()
  if (!token) return null

  let url = (env.OPENLIST_URL ?? '').trim()
  if (!url) {
    const row = await db.prepare("SELECT value FROM site_config WHERE key = 'openlist_url'").first<{ value: string }>()
    url = (row?.value ?? '').trim()
  }
  if (!url) return null

  return { url: url.replace(/\/+$/, ''), token }
}

/** 路径必须以 / 开头，不允许 .. 穿越 */
export function normalizePath(raw: string): string | null {
  const p = raw.trim()
  if (!p.startsWith('/')) return null
  if (p.split('/').some((seg) => seg === '..')) return null
  if (p.length > 400) return null
  return p.replace(/\/{2,}/g, '/')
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
export async function listDir(cfg: OpenListConfig, path: string) {
  const d = await call<RawList>(cfg, '/api/fs/list', { path, page: 1, per_page: 200, refresh: false })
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
  if (d.raw_url) return d.raw_url

  const encoded = path.split('/').map(encodeURIComponent).join('/')
  const sign = d.sign ? `?sign=${encodeURIComponent(d.sign)}` : ''
  return `${cfg.url}/d${encoded}${sign}`
}
