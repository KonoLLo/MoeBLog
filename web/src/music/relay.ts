import type { RelayRequest, RelayResponse } from './runtime'

const KUWO_HEADERS = new Set(['user-agent', 'referer', 'accept', 'accept-language'])
const KUWO_SOURCE = 'kwplayerhd_ar_4.3.0.8_tianbao_T1A_qirui.apk'

export function kuwoMobiUrl(request: RelayRequest) {
  if (!request || typeof request !== 'object') return ''
  if (String(request.method || '').toUpperCase() !== 'GET') return ''
  if (typeof request.body === 'string' ? request.body.length > 0 : !!request.body) return ''
  if (request.responseType !== 'text') return ''
  if (!request.headers || typeof request.headers !== 'object' || Array.isArray(request.headers))
    return ''
  for (const key of Object.keys(request.headers)) if (!KUWO_HEADERS.has(key.toLowerCase())) return ''
  if (typeof request.url !== 'string' || request.url.length > 1024) return ''
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return ''
  }
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'nmobi.kuwo.cn' ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname !== '/mobi.s'
  )
    return ''
  const keys = [...url.searchParams.keys()]
  if (keys.length !== 6 || new Set(keys).size !== 6) return ''
  if (!keys.every((key) => ['f', 'user', 'source', 'type', 'rid', 'br'].includes(key))) return ''
  if (
    url.searchParams.get('f') !== 'web' ||
    url.searchParams.get('user') !== '0' ||
    url.searchParams.get('source') !== KUWO_SOURCE ||
    url.searchParams.get('type') !== 'convert_url_with_sign'
  )
    return ''
  if (!/^\d{1,12}$/.test(url.searchParams.get('rid') || '')) return ''
  if (!/^[0-9a-z]{2,12}$/.test(url.searchParams.get('br') || '')) return ''
  return url.href
}

export function kuwoPreview(text: string) {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return false
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const payload = value as { code?: unknown; data?: unknown }
  if (payload.code !== 200) return false
  if (!payload.data || typeof payload.data !== 'object' || Array.isArray(payload.data)) return false
  const data = payload.data as { duration?: unknown; bitrate?: unknown }
  const duration = Number(data.duration)
  const bitrate = Number(data.bitrate)
  return !(duration > 45) || !(bitrate >= 32)
}

export async function relayKuwoDirect(
  request: RelayRequest,
  fetcher: typeof fetch = fetch,
): Promise<RelayResponse | null> {
  const url = kuwoMobiUrl(request)
  if (!url) return null
  let last: RelayResponse | null = null
  for (let attempt = 0; attempt < 4; attempt++) {
    let response: Response
    try {
      response = await fetcher(url, {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(8000),
      })
    } catch {
      return null
    }
    if (response.status === 429)
      throw Object.assign(Error('上游音乐服务请求过于频繁，请稍后重试或切换音源'), { code: 'rate_limited' })
    if (!response.ok) return null
    let text: string
    try {
      text = await response.text()
    } catch {
      return null
    }
    if (text.length > 1200000) return null
    const contentType = response.headers.get('content-type')
    last = {
      status: response.status,
      statusText: response.statusText || '',
      headers: contentType ? { 'content-type': contentType } : {},
      text,
    }
    if (!kuwoPreview(text)) return last
  }
  return last
}
