import { useSiteConfig } from '@/lib/siteConfig'

/** iframe 载入事件只能说明浏览器收到了页面，不代表酒馆服务可用，所以状态里刻意没有「在线」 */
export type TavernLoadState = 'loading' | 'loaded' | 'slow' | 'error'
export type TavernStatus = TavernLoadState | 'unconfigured'
export type TavernAnimationState = 'idle' | 'entering' | 'waiting' | 'revealing' | 'ready' | 'leaving'

const cfg = useSiteConfig()

/**
 * 酒馆地址来自后台「站点设置 → 酒馆」的运行时配置，留空表示未启用。
 * 只接受 http(s) 地址，拒绝 javascript:/data: 等协议和带用户名密码的 URL，
 * 避免后台配置被写成脚本或把凭据带进 iframe 地址。
 */
export function normalizeTavernUrl(raw?: string | null): string {
  const s = (raw ?? '').trim()
  if (!s) return ''
  try {
    const url = new URL(s)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    if (url.username || url.password) return ''
    return url.toString()
  } catch {
    return ''
  }
}

export function getTavernUrl(): string {
  return normalizeTavernUrl(cfg.value.tavern_url)
}

export function isTavernConfigured(): boolean {
  return getTavernUrl().length > 0
}

/** 提前把 DNS / TCP / TLS 握好；iframe 真正发起导航时直接用已建立的连接 */
export function warmTavernOrigin() {
  const url = getTavernUrl()
  if (!url || !document.head) return
  if (document.head.querySelector('link[data-tavern-preconnect]')) return
  try {
    const origin = new URL(url).origin
    const link = document.createElement('link')
    link.rel = 'preconnect'
    link.href = origin
    link.dataset.tavernPreconnect = '1'
    document.head.appendChild(link)
  } catch {
    // 地址在校验阶段已确保合法，这里只处理极端运行环境
  }
}

const SOURCE_KEY = 'moeblog:tavern-source'

/** 记住进入酒馆前的站内页面，退出按钮才能回到原处。 */
export function rememberTavernSource(path: string) {
  try {
    if (path.startsWith('/') && !path.startsWith('/tavern')) sessionStorage.setItem(SOURCE_KEY, path)
  } catch {
    // 隐私模式下 sessionStorage 可能不可写，退出时回首页即可
  }
}

export function takeTavernSource(): string {
  try {
    const path = sessionStorage.getItem(SOURCE_KEY) ?? ''
    sessionStorage.removeItem(SOURCE_KEY)
    if (path.startsWith('/') && !path.startsWith('/tavern')) return path
  } catch {
    // 读不到就用首页兜底
  }
  return '/'
}

export function clearTavernSource() {
  try {
    sessionStorage.removeItem(SOURCE_KEY)
  } catch {
    // 忽略不可用的存储
  }
}

export const TAVERN_STATUS_TEXT: Record<TavernStatus, string> = {
  unconfigured: '未配置',
  loading: '连接中',
  loaded: '已载入',
  slow: '载入较慢',
  error: '载入失败',
}
