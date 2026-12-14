/** iframe 载入事件只能说明浏览器收到了页面，不代表酒馆服务可用，所以状态里刻意没有「在线」 */
export type TavernLoadState = 'loading' | 'loaded' | 'slow' | 'error'
export type TavernStatus = TavernLoadState | 'unconfigured'

const rawUrl = (import.meta.env.VITE_TAVERN_URL ?? '').trim()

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

export const TAVERN_STATUS_TEXT: Record<TavernStatus, string> = {
  unconfigured: '未配置',
  loading: '连接中',
  loaded: '已载入',
  slow: '载入较慢',
  error: '载入失败',
}
