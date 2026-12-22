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
  const m = new Map((results ?? []).map((r) => [r.key, r.key === 'openlist_public_root' ? (r.value ?? '') : (r.value ?? '').trim()]))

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
  // resolveConfig 已统一移除服务地址尾斜杠。缓存必须绑定完整登录身份，
  // 不能依赖 KV 删除即时生效；旧的固定键绝不读取。
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([url, user, pass])))
  const key = 'openlist-token-v2:' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
  try {
    const hit = await env.CACHE?.get(key)
    if (hit) return hit
  } catch { /* KV 限额或瞬时故障不阻止本次登录 */ }

  const res = await fetch(url + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; MoeBLog/1.0)' },
    body: JSON.stringify({ username: user, password: pass }),
    signal: AbortSignal.timeout(12_000),
    redirect: 'manual',
  })
  // 不把登录 POST 正文转发到重定向目标，也不自动重复请求。
  if (res.status >= 300 && res.status < 400) {
    void res.body?.cancel().catch(() => undefined)
    throw new Error('OpenList 登录地址发生重定向，请检查服务地址')
  }
  const data = (await res.json().catch(() => null)) as
    | { code?: number; message?: string; data?: { token?: string } }
    | null
  const token = data?.data?.token
  if (!res.ok || typeof token !== 'string' || !token) {
    throw new Error('OpenList 登录没通过：' + String(data?.message || 'HTTP ' + res.status).slice(0, 60))
  }

  try { await env.CACHE?.put(key, token, { expirationTtl: 600 }) } catch { /* 已取得的令牌仍可供本次请求使用 */ }
  return token
}

/** 路径安全校验只检查解码视图，不改写合法的文件名、空格或字面百分号。 */
export function normalizePath(raw: string): string | null {
  if (!raw.startsWith('/') || raw.length > 400) return null
  const forbidden = (p: string) =>
    /[\\\x00-\x1f\x7f-\x9f]/.test(p) ||
    /%c2%[89][0-9a-f]/i.test(p) ||
    p.split('/').some(seg => seg === '.' || seg === '..')
  if (forbidden(raw)) return null

  // 有些后端还会解码路径。只在校验副本内处理 ASCII 百分号序列，
  // 未配对的百分号、Unicode 文件名及原始字面值不被误解码。
  let view = raw
  for (let i = 0; i < 5; i++) {
    const next = view.replace(/%([0-7][0-9a-f])/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    if (forbidden(next)) return null
    if (next === view) break
    view = next
  }
  // 过深的嵌套不继续解析，明确拒绝而不是传给上游。
  if (/%[0-7][0-9a-f]/i.test(view)) return null
  return raw.replace(/\/{2,}/g, '/')
}

// This optional configured public root does not change the default '/'.
export function publicDrivePath(cfg: OpenListConfig, raw: string): string | null {
  const path = normalizePath(raw)
  if (!path) return null
  const root = cfg.root.replace(/\/+$/, '') || '/'
  return root === '/' ? path : root + (path === '/' ? '' : path)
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

  if (!res.ok) {
    void res.body?.cancel().catch(() => undefined)
    if (res.status >= 300 && res.status < 400) throw new Error('OpenList 接口发生重定向，请检查服务地址')
    throw new Error(`OpenList 返回 ${res.status}`)
  }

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

/** 浏览器直连下载只接受明确的 HTTP(S) 地址；保留合法签名查询。 */
function downloadUrl(raw: unknown): string {
  if (typeof raw !== 'string' || /[\\\x00-\x1f\x7f-\x9f]/.test(raw)) throw new Error('无效下载地址')
  const authority = /^https?:\/\/([^/?#]+)/i.exec(raw)
  if (!authority || authority[1].includes('@')) throw new Error('无效下载地址')
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error()
    return url.href
  } catch { throw new Error('无效下载地址') }
}

/** 实时换取下载直链。直链一般 1–2 小时过期，所以不缓存。 */
export async function getLink(cfg: OpenListConfig, path: string): Promise<string> {
  const d = await call<RawGet>(cfg, '/api/fs/get', { path })
  if (d.raw_url !== undefined && d.raw_url !== null && d.raw_url !== '') return downloadUrl(d.raw_url)

  const encoded = path.split('/').map(encodeURIComponent).join('/')
  const sign = d.sign ? `?sign=${encodeURIComponent(d.sign)}` : ''
  return downloadUrl(`${cfg.url}/d${encoded}${sign}`)
}
