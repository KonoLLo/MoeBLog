import type { SourceSubscription, SubscriptionItem } from '../../../shared/media/subscriptions'
import { bookImportRows, validateBookImport } from '../../lib/bookImport'
import { isDedicatedAudioBookRule } from '../../lib/bookSourceKind'
import type { SourceKind } from '../../lib/sourceConfig'
import { digest, downloadIndex, scriptUrl, scriptVersion, SubscriptionError, subscriptionUrl } from './download'

export const tables = {
  book: { table: 'book_sources', identity: 'source_url', content: 'rule_json', backups: 'book_source_backups' },
  comic: { table: 'comic_sources', identity: 'source_key', content: 'script', backups: 'comic_source_backups' },
}
type Incoming = {
  key: string
  name: string
  version: string
  reason?: string
  file?: string
  rule?: string
  enabled?: boolean
}
type Local = { id: number; key: string; body: string }
export type Candidate = { item: SubscriptionItem; remote: Incoming; local?: Local }

function label(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  return String(value).trim().slice(0, 64)
}

function invalid(row: number, name: string, reason: string): Incoming {
  return { key: 'invalid:' + row, name, version: '', reason }
}

function incoming(kind: SourceKind, raw: unknown, base: string, row: number): Incoming {
  const obj = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const name = label(obj.bookSourceName ?? obj.name).slice(0, 40)
  const issue = (reason: string) => invalid(row, name || '第 ' + row + ' 项', reason)
  if (kind === 'comic') {
    const path = typeof obj.fileName === 'string' ? obj.fileName.trim() : ''
    const file = scriptUrl(path, base)
    if (!file || !name) return issue('缺少漫画源名称或有效的相对脚本路径')
    const key = typeof obj.key === 'string' ? obj.key.trim() : ''
    const identity = key || new URL(file).pathname.split('/').pop()!.slice(0, -3)
    if (!identity || identity.length > 40 || /^invalid:|[\x00-\x1f\x7f]/.test(identity)) return issue('漫画源标识不合法')
    return { key: identity, name, file, version: label(obj.version) }
  }
  const checked = validateBookImport(raw)
  if (!checked.value) return issue(checked.reason ?? '书源格式错误')
  const { url, rule, enabled } = checked.value
  if (!subscriptionUrl(url)) return issue('书源地址须为公网 HTTP(S) 地址')
  if (!['ruleSearch', 'ruleBookInfo', 'ruleExplore', 'ruleToc', 'ruleContent'].some(k =>
    rule[k] && typeof rule[k] === 'object' && Object.keys(rule[k]).length))
    return issue('未找到有效的阅读规则')
  const body = JSON.stringify(rule)
  if (new TextEncoder().encode(body).length > 1_500_000) return issue('规则超过 1.5 MB')
  return { key: url, name: checked.value.name, rule: body, enabled, version: label(rule.version ?? rule.lastUpdateTime) }
}

async function feed(kind: SourceKind, subscription: SourceSubscription) {
  const { data, url } = await downloadIndex(subscription.url)
  const rows = kind === 'book' ? bookImportRows(data) : data
  if (!Array.isArray(rows) || !rows.length) throw new SubscriptionError('订阅应包含书源列表')
  if (rows.length > 1000) throw new SubscriptionError('单条订阅最多包含 1000 项')
  const entries = rows.map((raw, i) => incoming(kind, raw, url, i + 1))
  const seen = new Set<string>(), repeated = new Set<string>()
  for (const entry of entries) {
    if (seen.has(entry.key)) repeated.add(entry.key)
    seen.add(entry.key)
  }
  return entries.map((entry, i) => repeated.has(entry.key) ? invalid(i + 1, entry.name, '订阅中有重复标识，请检查订阅') : entry)
}

// A JSON export can reorder object members without changing a rule. Array
// order is significant. Never rewrite the original body for comparison.
function stableRule(body: string) {
  try {
    return JSON.stringify(JSON.parse(body), (_, value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return value
      return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
    })
  } catch { return body }
}

function localBookVersion(body: string) {
  try {
    const rule = JSON.parse(body)
    return label(rule.version ?? rule.lastUpdateTime)
  } catch { return '' }
}

async function compare(subscription: SourceSubscription, remote: Incoming, local?: Local): Promise<Candidate> {
  const { key, name, version, file, rule } = remote
  const item: SubscriptionItem = {
    key, name, sourceId: local?.id, token: '', status: 'invalid', localVersion: '', remoteVersion: version,
  }
  if (remote.reason || (local && rule && isDedicatedAudioBookRule(local.body))) {
    item.reason = remote.reason || '不支持更新专用听书源'
    return { item, remote, local }
  }

  const before = local ? await digest(local.body) : ''
  const sameRule = !!local && !!rule && (local.body === rule || stableRule(local.body) === stableRule(rule))
  const after = sameRule ? before : rule ? await digest(rule) : ''
  // Tie confirmation to both the reviewed row and the local revision. Do not
  // accept source contents, download addresses, or database IDs from the UI.
  item.token = await digest(JSON.stringify([subscription, key, name, file, version, after, local?.id, before]))
  const currentVersion = local && (rule ? localBookVersion(local.body) : scriptVersion(local.body))
  if (local) item.localVersion = currentVersion || before.slice(0, 10)
  item.remoteVersion ||= after.slice(0, 10) || '未标注'
  if (!local) item.status = 'new'
  else if (rule) {
    item.status = before === after ? 'same' : 'changed'
    if (item.status === 'changed' && item.localVersion === item.remoteVersion) {
      item.localVersion += ' · ' + before.slice(0, 8)
      item.remoteVersion += ' · ' + after.slice(0, 8)
    }
  } else if (!version || !currentVersion) {
    item.status = 'compare'
    item.reason = '缺少版本号，选择后下载并比对脚本'
  } else item.status = version === item.localVersion ? 'same' : 'changed'
  return { item, remote, local }
}

export async function candidates(db: D1Database, kind: SourceKind, subscription: SourceSubscription, keys?: Set<string>) {
  const rows = (await feed(kind, subscription)).filter(row => !keys || keys.has(row.key))
  const { table, identity, content } = tables[kind]
  const values = JSON.stringify(rows.filter(row => !row.reason).map(row => row.key))
  const where = `FROM ${table} WHERE ${identity} IN (SELECT value FROM json_each(?))`
  // Bound memory even for a small index referring to many large installed scripts.
  const size = await db.prepare(`SELECT SUM(length(CAST(${content} AS BLOB))) AS bytes ${where}`)
    .bind(values).first<{ bytes: number }>()
  if (size && size.bytes > 16 * 1024 * 1024) throw new SubscriptionError('关联源内容过大，请拆分订阅')
  const result = await db.prepare(`SELECT id, ${identity} AS key, ${content} AS body ${where}`)
    .bind(values).all<Local>()
  const locals = new Map(result.results.map(row => [row.key, row]))
  const list: Candidate[] = []
  for (const row of rows) list.push(await compare(subscription, row, locals.get(row.key)))
  return list
}
