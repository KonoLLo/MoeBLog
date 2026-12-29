import { isPublicHost } from '../validation/publicHost'

/** Independent homepage playlist, never a server-side relay or a default service. */
export const METING_CONFIG_KEYS = ['music_api', 'music_server', 'music_type', 'music_id'] as const
export const METING_SERVERS = ['netease', 'tencent', 'kugou', 'xiami'] as const
export const METING_TYPES = ['playlist', 'song', 'album', 'artist'] as const
const ID = /^[A-Za-z0-9_-]{1,96}$/
export function isMetingConfigKey(key: string): boolean {
  return (METING_CONFIG_KEYS as readonly string[]).includes(key)
}

function validParam(key: string, value: string): boolean {
  if (key === 'server') return (METING_SERVERS as readonly string[]).includes(value)
  if (key === 'type') return (METING_TYPES as readonly string[]).includes(value)
  if (key === 'id') return ID.test(value)
  if (key === 'r') return /^\d{1,20}(?:\.\d{1,20})?$/.test(value)
  return false
}

/** Blank disables a setting. Only ordinary public URL components are allowed:
 * no userinfo, auth query keys, custom protocol, port or IP literals. Explicit
 * admin authorization of the public endpoint is still required by the UI. */
export function sanitizeMetingValue(key: string, value: unknown): string | null {
  if (!isMetingConfigKey(key) || typeof value !== 'string' || value.length > 1024 || /[\x00-\x1f\x7f]/.test(value)) return null
  const v = value.trim()
  if (!v) return ''
  if (key !== 'music_api') return validParam(key.slice('music_'.length), v) ? v : null
  if (!/^https:\/\//.test(v) || /[\\#\s]/.test(v)) return null
  let url: URL
  try { url = new URL(v) } catch { return null }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
      !isPublicHost(url.hostname) || /^\d+(?:\.\d+)*$/.test(url.hostname) || url.hostname.includes(':') ||
      !url.hostname.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) return null
  // Placeholders belong exclusively in the known query fields. Limit the path
  // to ordinary route names, not encoded text or credential-bearing path forms.
  if (url.pathname.length > 256 || !/^(?:\/[A-Za-z0-9._-]{0,64})+$/.test(url.pathname) ||
      /(?:^|[\/._-])(?:auth|token|secret|password|credential|api[_-]?key|session)(?=$|[\/._-])/i.test(url.pathname)) return null
  const seen = new Set<string>()
  for (const [key, value] of url.searchParams) {
    if (!['server', 'type', 'id', 'r'].includes(key) || seen.has(key) ||
        (value !== ':' + key && !validParam(key, value))) return null
    seen.add(key)
  }
  return url.href
}
