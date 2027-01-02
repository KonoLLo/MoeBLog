import { ref } from 'vue'
import { api } from '@/lib/api'
import { isRepoPublicAsset, publicAssetUrl, setAssetCdnBase } from '@/lib/assets'

export interface SiteConfig {
  site_name?: string
  site_slogan?: string
  profile_name?: string
  profile_bio?: string
  profile_url?: string
  avatar_url?: string
  social_github?: string
  social_bilibili?: string
  social_twitter?: string
  social_qq?: string
  social_email?: string
  /** 在线状态：'false' 才关，其余一律显示 */
  status_enable?: string
  status_current?: string
  status_text_online?: string
  status_text_energetic?: string
  status_text_emo?: string
  status_text_study?: string
  status_text_busy?: string
  status_text_dnd?: string
  status_text_sleep?: string
  status_text_away?: string
  hitokoto_api?: string
  hitokoto_fallback_text?: string
  hitokoto_fallback_source?: string
  music_api?: string
  music_server?: string
  music_type?: string
  music_id?: string
  music_autoplay?: string
  music_play_mode?: string
  music_volume?: string
  book_default?: string
  comic_default?: string
  /** 一行一个 model3.json 地址（http(s) 或站内根路径）；留空使用内置默认 Whale（小鲸鱼） */
  live2d_model?: string
  live2d_enabled?: string
  live2d_position?: string
  /** 旧版外部脚本目录字段，已废弃并会在服务端/前台自动忽略 */
  live2d_base?: string
  /**
   * 后台自定义 HLS 去广告规则：一段 JS，约定定义 `function run(m3u8) { return 改后的字符串 }`。
   * 空串用内置规则；执行报错或返回值不像播放列表也退回内置规则。
   */
  ad_filter_code?: string
  /**
   * 装饰插画槽位。站内不自带任何插画，留空就一个节点都不生成，
   * 不用占位图把版面撑坏。
   *   deco_hero_url   头像四周装饰，沿用旧配置键
   *   deco_footer_url 页脚文字两侧的剪影
   *   deco_bg_url     铺满背景的装饰图案
   */
  deco_hero_url?: string
  deco_footer_url?: string
  deco_bg_url?: string
  /** JSON 字符串数组：首页头图轮播图源 */
  cover_urls?: string
  /** 非空时：首页随机图优先从该相册读取 */
  cover_album?: string
  site_description?: string
  site_keywords?: string
  site_url?: string
  site_logo_url?: string
  site_favicon_url?: string
  footer_copyright?: string
  footer_icp?: string
  footer_since?: string
  default_hue?: string
  default_dark?: string
  home_card_style?: string
  site_font?: string
  posts_per_page?: string
  rss_enabled?: string
  rss_limit?: string
  comments_enabled?: string
  comment_max_length?: string
  comment_author_max_length?: string
  nav_menu?: string
  tavern_url?: string
  /** 可选图片代理基址；留空直连原图 */
  image_proxy?: string
  /** 可选 Bangumi 接口基址；留空直连官方 api.bgm.tv */
  bangumi_api?: string
  /** 可选仓库 public/ 静态资源 CDN 基址，留空使用构建时的默认地址 */
  asset_cdn_base?: string
  rom_cdn_base?: string
  hero_title?: string
  hero_subtitle?: string
  hero_primary_text?: string
  hero_primary_url?: string
  hero_secondary_text?: string
  hero_secondary_url?: string
  hero_carousel_seconds?: string
  analytics_enabled?: string
  analytics_head?: string
  analytics_body?: string
  custom_code_enabled?: string
  custom_css?: string
  custom_js?: string
  site_verify_google?: string
  site_verify_bing?: string
  site_verify_baidu?: string
  maintenance_enabled?: string
  maintenance_title?: string
  maintenance_message?: string
}

export const PROJECT_REPOSITORY = 'https://github.com/KonoLLo/MoeBLog'

export const SITE_DEFAULTS = {
  siteName: 'MoeBLog',
  logo: '/logo.png',
  siteSlogan: '一个人的二次元小站',
  siteDescription: '一个人的二次元小站',
  defaultHue: 345,
  defaultDark: false,
  postsPerPage: 10,
  rssEnabled: true,
  rssLimit: 50,
  commentsEnabled: true,
  commentMaxLength: 600,
  commentAuthorMaxLength: 24,
  heroCarouselSeconds: 6.5,
  analyticsEnabled: true,
  customCodeEnabled: true,
  maintenanceEnabled: false,
  maintenanceTitle: '站点维护中',
  maintenanceMessage: '站点正在维护升级，请稍后再来。',
} as const

export function siteFlag(raw: string | undefined, def: boolean): boolean {
  if (raw === 'true' || raw === '1') return true
  if (raw === 'false' || raw === '0') return false
  return def
}

export function siteInt(raw: string | undefined, def: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return def
  const n = Number(raw)
  if (!Number.isFinite(n)) return def
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

export function hasRss(cfg: SiteConfig): boolean {
  return siteFlag(cfg.rss_enabled, SITE_DEFAULTS.rssEnabled)
    && siteInt(cfg.rss_limit, SITE_DEFAULTS.rssLimit, 0, 200) > 0
}

export function siteNumber(raw: string | undefined, def: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return def
  const n = Number(raw)
  if (!Number.isFinite(n)) return def
  return Math.min(max, Math.max(min, n))
}

export function siteHue(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return SITE_DEFAULTS.defaultHue
  const n = Number(raw)
  if (!Number.isFinite(n)) return SITE_DEFAULTS.defaultHue
  return ((Math.round(n) % 360) + 360) % 360
}

export function siteDark(raw: string | undefined): boolean {
  return siteFlag(raw, SITE_DEFAULTS.defaultDark)
}

function initialSiteConfig(): SiteConfig | null {
  if (typeof document === 'undefined') return null
  const el = document.getElementById('moe-site-config')
  if (!el) return null
  try {
    const value = JSON.parse(el.textContent || '')
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  } finally {
    el.remove()
  }
}

const initial = initialSiteConfig()
const config = ref<SiteConfig>(initial || {})
if (initial) setAssetCdnBase(initial.asset_cdn_base)
let pending: Promise<SiteConfig> | null = initial ? Promise.resolve(config.value) : null

/**
 * 素材地址判定：完整 http(s) 或站内根相对路径都算有效。
 * 相对路径要放行，图才能打进 dist 静态资源、跟着站点一起走域名，
 * 不用在后台里写死站点域名。
 * ⚠ 必须排掉 `//host` 这种协议相对写法——它会被浏览器解析成外部站点。
 * 空值或 javascript: 之类一律当没填，返回空串。
 */
export function assetUrl(v?: string | null): string {
  const s = (v || '').trim()
  if (/^https?:\/\//i.test(s)) return s
  if (s.startsWith('/') && !s.startsWith('//') && !s.startsWith('\\')) return s
  return ''
}

/** Live2D 模型地址：http(s) 或站内根路径，拒绝 `//`、反斜杠和伪协议。 */
function live2dModelUrl(v?: string | null): string {
  const s = (v || '').trim()
  if (!s || /[\u0000-\u001f\u007f\\]/.test(s)) return ''
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s)
      return u.protocol === 'http:' || u.protocol === 'https:' ? s : ''
    } catch {
      return ''
    }
  }
  if (!s.startsWith('/') || s.startsWith('//')) return ''
  try {
    const u = new URL(s, 'http://local.invalid')
    return u.origin === 'http://local.invalid' ? s : ''
  } catch {
    return ''
  }
}

/** 默认看板娘模型。生产包不含 Whale 文件，需配置仓库 CDN 或独立模型地址。 */
const WHALE_LIVE2D_MODEL = '/deco/Whale/whale.model3.json'
export const DEFAULT_LIVE2D_MODEL = WHALE_LIVE2D_MODEL
const BUILTIN_LIVE2D_MODELS = [WHALE_LIVE2D_MODEL] as const

function decodePathSafe(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return ''
  }
}

/** 已下架的内置看板娘地址，运行时已不再加载，配置里出现时直接丢弃 */
function isLegacyLive2dModelUrl(raw?: string | null): boolean {
  const s = live2dModelUrl(raw)
  if (!s) return false
  let pathname = ''
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s)
      pathname = decodePathSafe(u.pathname).toLowerCase()
    } catch {
      return false
    }
  } else {
    const cut = s.search(/[?#]/)
    pathname = decodePathSafe(cut >= 0 ? s.slice(0, cut) : s).toLowerCase()
  }
  return /(^|\/)live2d\/(diana|ava)\//.test(pathname) || /\/deco\/deepseek\/大肥鱼\.model3\.json$/.test(pathname)
}

/**
 * 把仓库 public/ 在 jsDelivr 系 CDN 上的模型地址还原成站内根路径，
 * 例如 `https://cdn.example.com/gh/owner/repo@main/public/deco/...`
 * → `/deco/...`，前台再统一映射到后台配置的资源 CDN。
 */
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
    return isRepoPublicAsset(rootPath) ? rootPath : raw
  } catch {
    return raw
  }
}

export function live2dModelUrls(raw?: string): string[] {
  const out: string[] = []
  for (const line of (raw || '').split(/\r?\n/)) {
    const valid = live2dModelUrl(line)
    if (!valid || isLegacyLive2dModelUrl(valid)) continue
    const normalized = normalizeRepoLive2dUrl(valid)
    if (!out.includes(normalized)) out.push(normalized)
    if (out.length >= 8) break
  }
  return out
}

/** 展示用地址：校验后再把仓库 public/ 文件映射到 CDN，后台保存仍保留用户填写的原路径 */
export function assetDisplayUrl(v?: string | null): string {
  return publicAssetUrl(assetUrl(v))
}

export const DECORATIONS = {
  deco_hero_url: { preset: '/deco/avatar-charms.webp', previous: '/deco/hero-reader.webp' },
  deco_bg_url: { preset: '/deco/magic-stationery.webp', previous: '/deco/chibi-sleep.png' },
  deco_footer_url: { preset: '/deco/book-kitten.webp', previous: '/deco/footer-kitten.webp' },
} as const

// 只替换旧版内置素材。保留站长自定义地址和显式清空的设置。
export function decorationPath(cfg: SiteConfig, key: keyof typeof DECORATIONS) {
  const value = cfg[key]?.trim() ?? ''
  const { previous, preset } = DECORATIONS[key]
  return value === previous ? preset : value
}

/** 解析 site-config.cover_urls（JSON 字符串数组），过滤非法地址并去重 */
export function siteCoverUrls(raw?: string, max = 24): string[] {
  const out: string[] = []
  if (typeof raw !== 'string' || !raw.trim()) return out
  try {
    const list = JSON.parse(raw)
    if (!Array.isArray(list)) return out
    for (const item of list) {
      const u = assetUrl(typeof item === 'string' ? item : '')
      if (!u || out.includes(u)) continue
      out.push(u)
      if (out.length >= max) break
    }
  } catch {
    return out
  }
  return out
}

export function live2dModelSelection(raw?: string): string[] {
  const urls = live2dModelUrls(raw)
  return urls.length ? urls : [...BUILTIN_LIVE2D_MODELS]
}

/** 前台加载用：仓库里的 model3.json 自动走 CDN，模型内的相对资源也会跟着走 CDN；默认 Whale 优先 */
export function live2dModelDisplayUrls(raw?: string): string[] {
  return live2dModelSelection(raw).map(publicAssetUrl)
}

/** 导航/按钮链接：允许站内路径、http(s)、mailto/tel 和页内锚点，其他协议一律丢弃。 */
export function linkUrl(v?: string | null): string {
  const s = (v || '').trim()
  if (!s) return ''
  if (/^https?:\/\//i.test(s) || /^mailto:/i.test(s) || /^tel:/i.test(s)) return s
  if (s.startsWith('/') && !s.startsWith('//') && !s.startsWith('\\')) return s
  if (s.startsWith('#')) return s
  return ''
}

export function isInternalLink(v: string): boolean {
  return v.startsWith('/')
}

// 后台连续保存时，只应用最后一次刷新，旧响应也不能清掉新请求。
let configRequest = 0
function fetchSiteConfig(force = false): Promise<SiteConfig> {
  const request = ++configRequest
  return api<SiteConfig>('/api/site-config', force ? { cache: 'no-store' } : undefined)
    .then((d) => {
      if (request !== configRequest) return pending ?? config.value
      const next = d || {}
      setAssetCdnBase(next.asset_cdn_base)
      config.value = next
      return config.value
    })
    .catch(() => {
      if (request !== configRequest) return pending ?? config.value
      // 失败就下次再试，不卡渲染
      pending = null
      return config.value
    })
}

/** 需要「等配置到手再决定做什么」的调用方用这个；只读展示用 useSiteConfig */
export function loadSiteConfig(): Promise<SiteConfig> {
  if (!pending) pending = fetchSiteConfig()
  return pending
}

/** 后台保存配置后强制重新拉取，避免内存里的旧配置让 SPA 导航还按旧值渲染 */
export function refreshSiteConfig(): Promise<SiteConfig> {
  pending = fetchSiteConfig(true)
  return pending
}

/** 全站共用一份配置，谁先调用谁去拉 */
export function useSiteConfig() {
  loadSiteConfig()
  return config
}
