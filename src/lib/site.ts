export const SITE_DEFAULTS = {
  posts_per_page: 10,
  rss_limit: 50,
  comment_max_length: 600,
  comment_author_max_length: 24,
  hero_carousel_seconds: 6.5,
  maintenance_title: '站点维护中',
  maintenance_message: '站点正在维护升级，请稍后再来。',
} as const

export const PUBLIC_SITE_CONFIG_KEYS = [
  'site_name','site_slogan','site_description','site_keywords','site_url','site_logo_url','site_favicon_url',
  'profile_name','profile_bio','profile_url','avatar_url',
  'social_qq','social_bilibili','social_github','social_twitter','social_email',
  'status_enable','status_current','status_text_online','status_text_energetic','status_text_emo',
  'status_text_study','status_text_busy','status_text_dnd','status_text_sleep','status_text_away',
  'hitokoto_api','hitokoto_fallback_text','hitokoto_fallback_source',
  'music_server','music_type','music_id','music_fixed','music_autoplay','music_play_mode',
  'music_volume','music_api','music_tracks',
  'live2d_enabled','live2d_model','live2d_base',
  'ad_filter_code',
  'deco_hero_url','deco_footer_url','deco_bg_url',
  'footer_copyright','footer_icp','footer_since',
  'default_hue','default_dark',
  'posts_per_page','rss_enabled','rss_limit','comments_enabled','comment_max_length','comment_author_max_length',
  'nav_menu',
  'tavern_url',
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
