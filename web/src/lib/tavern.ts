/** iframe 载入事件只能说明浏览器收到了页面，不代表酒馆服务可用，所以状态里刻意没有「在线」 */
export type TavernLoadState = 'loading' | 'loaded' | 'slow' | 'error'
export type TavernStatus = TavernLoadState | 'unconfigured'

const DEFAULT_TAVERN_URL = 'https://ai.hidekk.cn/'
const rawUrl = (import.meta.env.VITE_TAVERN_URL ?? '').trim() || DEFAULT_TAVERN_URL

/**
 * 酒馆地址是构建期的公开配置：只接受 https，本地回环地址例外。
 * 带用户名或密码的 URL 一律拒绝，凭据不能进浏览器构建产物。
 */
export function getTavernUrl(): string {
  if (!rawUrl) return ''

  try {
    const url = new URL(rawUrl)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (url.protocol !== 'https:' && !local) return ''
    if (url.username || url.password) return ''
    return url.toString()
  } catch {
    return ''
  }
}

export function isTavernConfigured(): boolean {
  return getTavernUrl().length > 0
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
