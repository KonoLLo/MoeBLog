export interface EmbyServer {
  id: string
  name: string
  url: string
  enabled: boolean
  isDefault: boolean
  bound: boolean
}

/** 保存站点根或反代前缀，Emby 客户端统一追加 /emby。 */
export function normalizeEmbyUrl(value: unknown): string {
  if (typeof value !== 'string') return ''
  const raw = value.trim()
  if (raw.length > 2048 || /[\s\\?#\u0000-\u001f\u007f]/.test(raw)) return ''
  const authority = /^https?:\/\/([^/]+)/i.exec(raw)?.[1]
  if (!authority || authority.includes('@')) return ''
  try {
    const url = new URL(raw)
    if (url.protocol === 'http:' && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(authority)) return ''
    const base = url.origin + url.pathname.replace(/\/+$/, '').replace(/(?:\/+emby)+$/i, '')
    return base.length <= 2048 ? base : ''
  } catch {
    return ''
  }
}
