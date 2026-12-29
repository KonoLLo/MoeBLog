import type { Bindings } from './types'
import { cached } from './cache'
import { isMetingConfigKey, sanitizeMetingValue } from '../../shared/media/metingConfig'

export const SITE_DEFAULTS = {
  posts_per_page: 10,
  rss_limit: 50,
  comment_max_length: 600,
  comment_author_max_length: 24,
  hero_carousel_seconds: 6.5,
  maintenance_title: '站点维护中',
  maintenance_message: '站点正在维护升级，请稍后再来。',
} as const

/** Retired music, default video source and manual image mapping values remain in D1, no longer used or exposed. */
export const RETIRED_SITE_CONFIG_KEYS = [
  'music_sources', 'music_fixed', 'music_tracks',
  'music_order', 'music_kinds', 'music_plugins', 'music_default', 'video_default', 'image_variants',
] as const
const RETIRED_SITE_CONFIG = new Set<string>(RETIRED_SITE_CONFIG_KEYS)

export const PUBLIC_SITE_CONFIG_KEYS = [
  'site_name','site_slogan','site_description','site_keywords','site_url','site_logo_url','site_favicon_url',
  'profile_name','profile_bio','profile_url','avatar_url',
  'social_qq','social_bilibili','social_github','social_twitter','social_email',
  'status_enable','status_current','status_text_online','status_text_energetic','status_text_emo',
  'status_text_study','status_text_busy','status_text_dnd','status_text_sleep','status_text_away',
  'hitokoto_api','hitokoto_fallback_text','hitokoto_fallback_source',
  'music_autoplay','music_play_mode','music_volume',
  'music_api','music_server','music_type','music_id',
  'book_default','comic_default',
  'live2d_enabled','live2d_model',
  'ad_filter_code',
  'deco_hero_url','deco_footer_url','deco_bg_url','cover_urls','cover_album',
  'footer_copyright','footer_icp','footer_since',
  'default_hue','default_dark',
  'posts_per_page','rss_enabled','rss_limit','comments_enabled','comment_max_length','comment_author_max_length',
  'nav_menu',
  'tavern_url',
  'image_proxy','bangumi_api','asset_cdn_base',
  'hero_title','hero_subtitle','hero_primary_text','hero_primary_url','hero_secondary_text','hero_secondary_url',
  'hero_carousel_seconds',
  'analytics_enabled','analytics_head','analytics_body',
  'custom_code_enabled','custom_css','custom_js',
  'site_verify_google','site_verify_bing','site_verify_baidu',
  'maintenance_enabled','maintenance_title','maintenance_message',
] as const

export function siteInt(raw: string | undefined, def: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return def
  const n = Number(raw)
  if (!Number.isFinite(n)) return def
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

export function siteEnabled(raw: string | undefined, def = true): boolean {
  if (raw === 'false' || raw === '0') return false
  if (raw === 'true' || raw === '1') return true
  return def
}

export function normalizeSiteUrl(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!/^https?:\/\//i.test(s)) return ''
  try {
    const u = new URL(s)
    return (u.origin + u.pathname).replace(/\/+$/, '')
  } catch {
    return ''
  }
}

export async function readSiteConfig(db: D1Database, keys: string[]): Promise<Record<string, string>> {
  if (!keys.length) return {}
  const marks = keys.map(() => '?').join(',')
  const { results } = await db
    .prepare(`SELECT key, value FROM site_config WHERE key IN (${marks})`)
    .bind(...keys)
    .all<{ key: string; value: string }>()
  const out: Record<string, string> = {}
  for (const r of results ?? []) out[r.key] = r.value
  return out
}

/** 看板娘模型地址判定：http(s) 或站内根路径，拒绝 `//`、反斜杠和伪协议。 */
function isLive2dModelUrl(raw: string): boolean {
  const s = raw.trim()
  if (!s || /[\u0000-\u001f\u007f\\]/.test(s)) return false
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s)
      return u.protocol === 'http:' || u.protocol === 'https:'
    } catch {
      return false
    }
  }
  if (!s.startsWith('/') || s.startsWith('//')) return false
  try {
    const u = new URL(s, 'http://local.invalid')
    return u.origin === 'http://local.invalid'
  } catch {
    return false
  }
}

function decodePathSafe(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return ''
  }
}

/** 已下架的内置看板娘地址，运行时已不再加载，配置里出现时直接丢弃。 */
function isLegacyLive2dModelUrl(raw: string): boolean {
  let pathname = ''
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw)
      pathname = decodePathSafe(u.pathname).toLowerCase()
    } catch {
      return false
    }
  } else {
    const cut = raw.search(/[?#]/)
    pathname = decodePathSafe(cut >= 0 ? raw.slice(0, cut) : raw).toLowerCase()
  }
  return /(^|\/)live2d\/(diana|ava)\//.test(pathname) || /\/deco\/deepseek\/大肥鱼\.model3\.json$/.test(pathname)
}

/** 仓库 public/ 文件在 jsDelivr 系 CDN 上的地址还原为站内根路径，再由前端映射到后台配置的资源 CDN。 */
function normalizeRepoLive2dUrl(raw: string): string {
  if (!/^https?:\/\//i.test(raw)) return raw
  try {
    const u = new URL(raw)
    if (!/^(?:[^/]+\.)?(?:jsdmirror\.cn|jsdelivr\.net)$/i.test(u.hostname)) return raw
    const m = /^\/gh\/[^/]+\/[^/@]+@[^/]+\/(.+)$/i.exec(u.pathname)
    if (!m) return raw
    const decoded = decodePathSafe(m[1])
    if (!decoded.startsWith('public/')) return raw
    const rootPath = '/' + decoded.slice('public/'.length)
    if (rootPath.includes('..') || rootPath.startsWith('//')) return raw
    return rootPath
  } catch {
    return raw
  }
}

export function sanitizeLive2dModelValue(raw?: string | null): string {
  const out: string[] = []
  for (const line of String(raw ?? '').split(/\r?\n/)) {
    const s = line.trim()
    if (!isLive2dModelUrl(s) || isLegacyLive2dModelUrl(s)) continue
    const normalized = normalizeRepoLive2dUrl(s)
    if (!out.includes(normalized)) out.push(normalized)
    if (out.length >= 8) break
  }
  return out.join('\n')
}

function isAssetUrl(raw: string): boolean {
  const s = raw.trim()
  if (/^https?:\/\//i.test(s)) return true
  return s.startsWith('/') && !s.startsWith('//')
}

function compactCoverUrls(raw: string): string {
  const urls: string[] = []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item !== 'string') continue
        const s = item.trim()
        if (!isAssetUrl(s) || urls.includes(s)) continue
        urls.push(s)
        if (urls.length >= 24) break
      }
    }
  } catch {
    return '[]'
  }
  return JSON.stringify(urls)
}

/** Empty means the previous manual source; only an ordinary album name is valid. */
export function sanitizeCoverAlbumName(value:unknown):string|null {
  if(typeof value!=='string')return null
  const name=value.trim()
  return name.length<=24&&!/[\x00-\x1f\x7f]/.test(name)?name:null
}

/** 返回给前台的公开配置统一清洗：丢弃废弃字段，并迁移旧模型地址。 */
export function sanitizeSiteConfig(cfg: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(cfg ?? {})) {
    if (k === 'live2d_base' || RETIRED_SITE_CONFIG.has(k)) continue
    if (isMetingConfigKey(k)) {
      const safe = sanitizeMetingValue(k, v)
      if (safe !== null) out[k] = safe
      continue
    }
    out[k] =
      k === 'live2d_model'
        ? sanitizeLive2dModelValue(v)
        : k === 'cover_urls'
          ? compactCoverUrls(v)
          : k === 'cover_album' ? sanitizeCoverAlbumName(v) ?? '' : v
  }
  return out
}

/** 公开站点配置：整份进 KV 缓存 10 分钟，后台保存时清 site-config 键。 */
export async function getPublicSiteConfig(env: Bindings): Promise<Record<string, string>> {
  const keys = [...PUBLIC_SITE_CONFIG_KEYS, 'live2d_base']
  const keysSql = keys.map((k) => `'${k}'`).join(',')
  const config = await cached<Record<string, string>>(env, 'site-config', 600, async () => {
    const { results } = await env.DB.prepare(
      `SELECT key, value FROM site_config WHERE key IN (${keysSql})`,
    ).all<{ key: string; value: string }>()

    const raw: Record<string, string> = {}
    for (const r of results ?? []) raw[r.key] = r.value
    const clean = sanitizeSiteConfig(raw)
    const cleanup: D1PreparedStatement[] = []
    if ('live2d_base' in raw) {
      cleanup.push(env.DB.prepare("DELETE FROM site_config WHERE key = 'live2d_base'"))
    }
    if ('live2d_model' in raw && raw.live2d_model !== clean.live2d_model) {
      cleanup.push(
        env.DB.prepare(
          "UPDATE site_config SET value = ?, updated_at = ? WHERE key = 'live2d_model'",
        ).bind(clean.live2d_model ?? '', Math.floor(Date.now() / 1000)),
      )
    }
    if (cleanup.length) {
      try {
        await env.DB.batch(cleanup)
      } catch {
        // 旧配置清理失败不影响本次下发，读取时仍会持续清洗
      }
    }
    return clean
  })
  // A previous deployment's cached config may still contain retired values.
  // Filter at read time rather than mutating historical D1/KV rows.
  if (Object.keys(config).some(key => RETIRED_SITE_CONFIG.has(key) || isMetingConfigKey(key))) {
    const visible = { ...config }
    for (const key of Object.keys(visible)) {
      if (RETIRED_SITE_CONFIG.has(key)) delete visible[key]
      else if (isMetingConfigKey(key)) {
        const safe = sanitizeMetingValue(key, visible[key])
        if (safe === null) delete visible[key]
        else visible[key] = safe
      }
    }
    return visible
  }
  return config
}
