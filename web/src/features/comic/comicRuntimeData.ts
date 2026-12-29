// 漫画源只持有自己的内存映射。持久化层仅接收小型、非敏感的偏好和计数。
const prefix = 'moe.comic.runtime.v1:'
const blocked = /setting|__proto__|prototype|constructor|token|secret|cookie|session|pass|pwd|auth|login|account|identity|email|phone|user|device|pseudo|fingerprint|credential|sign|header|bearer|private|key|url|host|history|search|query|账号|密钥|密码|凭据|令牌/i
const publicField = /^(?:cache|count|counter|visits|lastUpdate|updatedAt|timestamp|page|pageSize|region|locale|lang(?:uage)?|mode|quality|theme|color|sort|order|mirror|line|server|index|version|enabled|flag|pref(?:erences)?|options?|layout|display|filter|state|limit|size|level|type|style|default|category|format|resolution|auto|show|hide|use)(?:[A-Z0-9_][a-zA-Z0-9_]*)?$/

type Value = string | number | boolean
interface Snapshot { epoch: string; items: Record<string, Value> }
export interface RuntimeChange { key: string; epoch: string; field: string; value?: unknown }

function safe(field: string, value: unknown): value is Value {
  if (typeof field !== 'string' || field.length > 64 || blocked.test(field) || !publicField.test(field)) return false
  if (typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value) && Math.abs(value) <= 1e13
  return typeof value === 'string' && /^[\p{L}\p{N} _.-]{0,32}$/u.test(value)
    && !blocked.test(value) && !/[A-Za-z0-9_-]{22}|\d{8}/.test(value)
}

function snapshot(key: string): Snapshot {
  const items: Snapshot['items'] = Object.create(null)
  try {
    const stored = JSON.parse(localStorage.getItem(prefix + key) || 'null')
    if (typeof stored?.epoch === 'string' && stored.items && typeof stored.items === 'object') {
      for (const [field, value] of Object.entries(stored.items).slice(0, 64)) {
        if (safe(field, value)) items[field] = value
      }
      return { items, epoch: stored.epoch }
    }
  } catch { /* 隐私模式或损坏数据退回当前会话 */ }
  return { items, epoch: '' }
}

export function withRuntime<T extends { key: string }>(source: T) {
  return { ...source, runtime: snapshot(source.key) }
}

export function persistRuntime(change: RuntimeChange) {
  const { key, epoch, field, value } = change
  const data = snapshot(key)
  if (epoch !== data.epoch) return // 清除前发出的异步回调不得重新写入
  if (!safe(field, value)) {
    if (!Object.hasOwn(data.items, field)) return
    delete data.items[field]
  } else {
    if (data.items[field] === value || (!Object.hasOwn(data.items, field) && Object.keys(data.items).length >= 64)) return
    data.items[field] = value
  }
  try { localStorage.setItem(prefix + key, JSON.stringify(data)) } catch { /* 仍可在内存使用 */ }
}

export function clearRuntime(key: string) {
  // 保留独立的代次标识，其他标签页的旧实例也不能恢复已清除的数据。
  localStorage.setItem(prefix + key, JSON.stringify({ epoch: crypto.getRandomValues(new Uint32Array(4)).join('-'), items: {} }))
}
