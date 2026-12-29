import type { SourceSubscription, SubscriptionItem, SubscriptionResult } from '../../../shared/media/subscriptions'
import { invalidate } from '../../lib/cache'
import type { Bindings } from '../../lib/types'
import { digest, downloadIndex, message, SubscriptionError, subscriptionUrl } from './download'
import { videoFeed } from './videoFeed'

interface Site { name: string; api_url: string; protocol: string }
interface Local extends Site { id: number; site_key: string | null }
interface Candidate { item: SubscriptionItem; local?: Local; remote?: Site }

const conflict = '订阅或本地采集站已变化，请重新检查'

export function clearVideoSites(env: Bindings) {
  return Promise.all([invalidate(env, 'video-sites-v2'), invalidate(env, 'video-home')])
}

function version(site: Site) {
  return [site.name, site.protocol.toUpperCase(), site.api_url].join(' · ')
}

function duplicates(values: string[]) {
  const seen = new Set<string>(), repeated = new Set<string>()
  for (const value of values) {
    if (seen.has(value)) repeated.add(value)
    seen.add(value)
  }
  return repeated
}

export async function videoCandidates(db: D1Database, sub: SourceSubscription, selected?: Map<string, string>) {
  const entries = videoFeed((await downloadIndex(sub.url)).data)
  if (!entries.length) throw new SubscriptionError('订阅应包含 api_site 或 sites 采集站列表')
  const keys = duplicates(entries.map(row => row.key))
  const urls = duplicates(entries.map(row => row.api))

  // 只读站点元数据。已导入项按订阅内的稳定标识跟踪换址，旧站按接口匹配，避免误改同名站点。
  const { results } = await db.prepare(
    `SELECT s.id, s.name, s.api_url, s.protocol, l.site_key FROM video_sites s
     LEFT JOIN video_subscription_sites l ON l.source_id = s.id AND l.subscription_id = ?`,
  ).bind(sub.id).all<Local>()
  const linked = new Map<string, Local>()
  const installed = new Map<string, Local | null>()
  for (const site of results) {
    if (site.site_key) linked.set(site.site_key, site)
    const url = subscriptionUrl(site.api_url)
    if (url) installed.set(url, installed.has(url) ? null : site)
  }

  const candidates: Candidate[] = []
  for (const [i, entry] of entries.entries()) {
    const { key, api } = entry
    if (selected && !selected.has(key)) continue
    const match = installed.get(api)
    const local = linked.get(key) ?? match ?? undefined
    const name = entry.name || local?.name || (api ? new URL(api).host.slice(0, 40) : '')
    let reason = entry.reason
    if (!reason && (keys.has(key) || urls.has(api))) reason = '订阅中有重复标识或接口地址'
    if (!reason && (match === null || (match && match !== local) || (local?.site_key && local.site_key !== key)))
      reason = '接口与其他采集站或订阅标识冲突，请核对后再更新'
    if (reason) {
      candidates.push({ item: { key: 'invalid:' + i, name, reason, status: 'invalid', localVersion: '', remoteVersion: '', token: '' } })
      continue
    }
    const remote = { name, api_url: api, protocol: entry.protocol ?? local?.protocol ?? 'json' }
    const same = local && local.name === name && subscriptionUrl(local.api_url) === api && local.protocol === remote.protocol
    const item: SubscriptionItem = {
      key, name, status: !local ? 'new' : same ? 'same' : 'changed', sourceId: local?.id,
      localVersion: local ? version(local) : '', remoteVersion: version(remote),
      token: await digest(JSON.stringify([sub, key, local, remote])),
    }
    if (same && !local?.site_key && key.startsWith('key:')) {
      item.status = 'compare'
      item.reason = '与本地配置相同。勾选后仅关联站点标识，以便后续检查接口换址。'
    }
    candidates.push({ item, remote, local })
  }
  return candidates
}

async function write(db: D1Database, sub: SourceSubscription, key: string, remote: Site, local?: Local) {
  const now = Math.floor(Date.now() / 1000)
  const available = `EXISTS (SELECT 1 FROM video_subscriptions WHERE id = ? AND url = ? AND name = ?)
    AND NOT EXISTS (SELECT 1 FROM video_sites WHERE api_url = ? AND id <> ?)`
  const args = [sub.id, sub.url, sub.name, remote.api_url, local?.id ?? 0]
  const values = [remote.name, remote.api_url, remote.protocol]
  const statements: D1PreparedStatement[] = []
  if (!local) {
    statements.push(db.prepare(
      `INSERT INTO video_sites(name, api_url, protocol, enabled, timeout_ms, created_at)
       SELECT ?, ?, ?, 1, 6000, ? WHERE ${available}`,
    ).bind(...values, now, ...args))
  } else {
    const guard = `id = ? AND name = ? AND api_url = ? AND protocol = ? AND ${available}`
    const checks = [local.id, local.name, local.api_url, local.protocol, ...args]
    // 备份和更新在同一事务内复核相同的本地版本。独立设置与检测结果不参与版本比较。
    statements.push(db.prepare(
      `INSERT INTO video_source_backups(source_id, previous, applied, updated_at)
       SELECT id, json_array(name, api_url, protocol), json_array(?, ?, ?), ? FROM video_sites WHERE ${guard}
       ON CONFLICT(source_id) DO UPDATE SET previous = excluded.previous, applied = excluded.applied,
         updated_at = excluded.updated_at`,
    ).bind(...values, now, ...checks))
    statements.push(db.prepare(
      `UPDATE video_sites SET name = ?, api_url = ?, protocol = ?, last_checked_at = NULL, last_latency_ms = NULL
       WHERE ${guard}`,
    ).bind(...values, ...checks))
  }
  const writeIndex = statements.length - 1
  if (key.startsWith('key:') && !local?.site_key) {
    // 同一 D1 batch 内，只有紧邻的站点写入成功才可关联，唯一性冲突会撤销整笔操作。
    statements.push(db.prepare(
      `INSERT INTO video_subscription_sites(subscription_id, site_key, source_id)
       SELECT ?, ?, id FROM video_sites WHERE api_url = ? AND changes() = 1`,
    ).bind(sub.id, key, remote.api_url))
  }
  const result = (await db.batch(statements))[writeIndex]
  if (!result.meta.changes) throw new SubscriptionError(conflict)
  return local?.id ?? result.meta.last_row_id
}

export async function applyVideoSelection(env: Bindings, sub: SourceSubscription, selected: Map<string, string>) {
  const rows = await videoCandidates(env.DB, sub, selected)
  const results: SubscriptionResult[] = []
  for (const [key, token] of selected) {
    const row = rows.find(r => r.item.key === key)
    if (!row?.remote || token !== row.item.token) {
      results.push({ key, status: 'failed', reason: conflict })
      continue
    }
    if (row.item.status === 'same') {
      results.push({ key, status: 'same', sourceId: row.item.sourceId })
      continue
    }
    try {
      if (row.item.status === 'compare' && row.local) {
        // 一次性导入的源由管理员明确勾选后再关联。既不覆盖配置或备份，也不清公开缓存。
        const { id, name, api_url, protocol } = row.local
        const linked = await env.DB.prepare(
          `INSERT INTO video_subscription_sites(subscription_id, site_key, source_id)
           SELECT ?, ?, id FROM video_sites WHERE id = ? AND name = ? AND api_url = ? AND protocol = ?
           AND EXISTS (SELECT 1 FROM video_subscriptions WHERE id = ? AND url = ? AND name = ?)
           ON CONFLICT DO NOTHING`,
        ).bind(sub.id, key, id, name, api_url, protocol, sub.id, sub.url, sub.name).run()
        if (!linked.meta.changes) throw new SubscriptionError(conflict)
        results.push({ key, status: 'same', sourceId: id, reason: '已关联站点标识，可跟踪换址' })
        continue
      }
      const sourceId = await write(env.DB, sub, key, row.remote, row.local)
      results.push({ key, sourceId, status: row.local ? 'updated' : 'added', localVersion: row.item.remoteVersion })
    } catch (e) {
      results.push({ key, status: 'failed', reason: message(e) })
    }
  }
  if (results.some(r => r.status === 'added' || r.status === 'updated')) await clearVideoSites(env)
  return results
}

export async function rollbackVideo(env: Bindings, id: number) {
  const db = env.DB
  const [updated] = await db.batch([
    db.prepare(
      `UPDATE video_sites AS s SET name = json_extract(b.previous, '$[0]'),
         api_url = json_extract(b.previous, '$[1]'), protocol = json_extract(b.previous, '$[2]'),
         last_checked_at = NULL, last_latency_ms = NULL
       FROM video_source_backups b WHERE s.id = ? AND b.source_id = s.id
         AND b.applied = json_array(s.name, s.api_url, s.protocol)
         AND NOT EXISTS (SELECT 1 FROM video_sites WHERE id <> s.id AND api_url = json_extract(b.previous, '$[1]'))`,
    ).bind(id),
    db.prepare('DELETE FROM video_source_backups WHERE source_id = ? AND changes() = 1').bind(id),
  ])
  if (!updated.meta.changes) return false
  await clearVideoSites(env)
  return true
}
