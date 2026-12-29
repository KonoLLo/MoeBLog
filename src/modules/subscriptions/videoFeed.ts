import { SubscriptionError, subscriptionUrl } from './download'

interface Entry {
  key: string
  name: string
  api: string
  protocol?: 'json'
  reason?: string
}

function field(value: unknown) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

/** 兼容原有 api_site 映射和数组，只读取站点元数据，不取脚本或扩展。 */
export function videoFeed(data: unknown): Entry[] {
  const config = data as { api_site?: unknown; sites?: unknown } | null
  const raw = config?.api_site ?? config?.sites
  if (!raw || typeof raw !== 'object') return []
  const array = Array.isArray(raw)
  if ((array ? raw.length : Object.keys(raw).length) > 1000) throw new SubscriptionError('单条订阅最多包含 1000 项')
  return Object.entries(raw).map(([id, value], i) => {
    const row = value as Record<string, unknown> | null
    const identity = array ? field(row?.key) : id.trim()
    const name = field(row?.name ?? row?.key).slice(0, 40)
    const invalid = (reason: string): Entry => ({
      key: 'invalid:' + (i + 1), name: name || '第 ' + (i + 1) + ' 项', api: '', reason,
    })
    const protocol = field(row?.protocol).toLowerCase()
    const type = field(row?.type).toLowerCase()
    if (protocol === 'xml' || type === 'xml' || type === '0' || field(row?.format).toLowerCase() === 'xml')
      return invalid('当前仅解析苹果 CMS JSON，已跳过 XML 接口')
    if (config?.api_site == null && type !== '1') return invalid('仅支持 TVBox sites 中的苹果 CMS JSON 接口')
    const api = subscriptionUrl(row?.api ?? row?.url)
    if (!api) return invalid('接口须为公网 HTTP 或 HTTPS 地址')
    if (protocol !== '' && protocol !== 'json') return invalid('协议不受支持')
    if (identity.length > 256 || /[\x00-\x1f\x7f]/.test(identity)) return invalid('站点标识不合法')
    return { key: identity ? 'key:' + identity : api, name, api, protocol: protocol === 'json' || type === '1' ? 'json' : undefined }
  })
}
