import type { SourceSubscription, SubscriptionResult } from '../../../shared/media/subscriptions'
import { invalidate } from '../../lib/cache'
import { invalidateSourceConfig, type SourceKind } from '../../lib/sourceConfig'
import type { Bindings } from '../../lib/types'
import { type Candidate, candidates, tables } from './compare'
import { digest, downloadScript, message, scriptVersion, SubscriptionError } from './download'

const conflict = '订阅或本地源已变化，请重新检查'

function clearList(env: Bindings, kind: SourceKind) {
  return invalidate(env, kind === 'book' ? 'read-sources-public-v4' : 'comic-sources-public-v5')
}

async function write(env: Bindings, kind: SourceKind, subscription: SourceSubscription, row: Candidate): Promise<SubscriptionResult> {
  const { item, remote, local } = row
  const { key, sourceId } = item
  const body = remote.rule ?? await downloadScript(remote.file!, remote.version)
  if (body === local?.body) return { key, sourceId, status: 'same', localVersion: item.localVersion }

  const db = env.DB
  const { table, identity, content, backups } = tables[kind]
  const subscribed = 'EXISTS (SELECT 1 FROM source_subscriptions WHERE id = ? AND kind = ? AND url = ?)'
  const args = [subscription.id, kind, subscription.url]
  const now = Math.floor(Date.now() / 1000)
  const hash = await digest(body)
  const localVersion = remote.rule ? item.remoteVersion : scriptVersion(body) || hash.slice(0, 10)

  if (!local) {
    const added = await db.prepare(
      `INSERT INTO ${table}(name, ${identity}, ${content}, enabled, created_at)
       SELECT ?, ?, ?, ?, ? WHERE ${subscribed} ON CONFLICT(${identity}) DO NOTHING`,
    ).bind(remote.name, key, body, remote.enabled === false ? 0 : 1, now, ...args).run()
    if (!added.meta.changes) throw new SubscriptionError(conflict)
    return { key, status: 'added', sourceId: added.meta.last_row_id, localVersion }
  }

  // D1 batch is atomic. Apply identical preconditions to both writes, so a
  // stale confirmation cannot clobber either the rule or its previous backup.
  const guard = `id = ? AND ${content} = ? AND ${subscribed}`
  const bindings = [local.id, local.body, ...args]
  const [, updated] = await db.batch([
    db.prepare(
      `INSERT INTO ${backups}(source_id, previous, applied_hash, updated_at)
       SELECT id, ${content}, ?, ? FROM ${table} WHERE ${guard}
       ON CONFLICT(source_id) DO UPDATE SET previous = excluded.previous,
         applied_hash = excluded.applied_hash, updated_at = excluded.updated_at`,
    ).bind(hash, now, ...bindings),
    db.prepare(`UPDATE ${table} SET ${content} = ? WHERE ${guard}`).bind(body, ...bindings),
  ])
  if (!updated.meta.changes) throw new SubscriptionError(conflict)
  await invalidateSourceConfig(env, kind, local.id)
  return { key, sourceId, status: 'updated', localVersion }
}

export async function applySelection(env: Bindings, kind: SourceKind, subscription: SourceSubscription, selected: Map<string, string>) {
  const rows = await candidates(env.DB, kind, subscription, new Set(selected.keys()))
  const entries = [...selected]
  const results: SubscriptionResult[] = []
  async function runOne([key, token]: [string, string]): Promise<SubscriptionResult> {
    const row = rows.find(r => r.item.key === key)
    if (!row || !row.item.token || token !== row.item.token) return { key, status: 'failed', reason: conflict }
    if (row.item.status === 'same') return { key, status: 'same', sourceId: row.item.sourceId, localVersion: row.item.localVersion }
    try {
      return await write(env, kind, subscription, row)
    } catch (e) {
      return { key, status: 'failed', reason: message(e) }
    }
  }
  // Keep at most two script downloads/parses and two D1 batches in flight.
  for (let i = 0; i < entries.length; i += 2) {
    results.push(...await Promise.all(entries.slice(i, i + 2).map(runOne)))
  }
  if (results.some(r => r.status === 'updated' || r.status === 'added')) await clearList(env, kind)
  return results
}

export async function rollback(env: Bindings, kind: SourceKind, id: number) {
  const { table, content, backups } = tables[kind]
  const db = env.DB
  const row = await db.prepare(
    `SELECT s.${content} AS body, b.applied_hash FROM ${table} s
     JOIN ${backups} b ON b.source_id = s.id WHERE s.id = ?`,
  ).bind(id).first<{ body: string; applied_hash: string }>()
  if (!row || await digest(row.body) !== row.applied_hash) return false

  const [updated] = await db.batch([
    db.prepare(
      `UPDATE ${table} SET ${content} = (SELECT previous FROM ${backups} WHERE source_id = ?)
       WHERE id = ? AND ${content} = ? AND EXISTS (SELECT 1 FROM ${backups} WHERE source_id = ? AND applied_hash = ?)`,
    ).bind(id, id, row.body, id, row.applied_hash),
    db.prepare(
      `DELETE FROM ${backups} WHERE source_id = ? AND applied_hash = ?
       AND previous = (SELECT ${content} FROM ${table} WHERE id = ?)`,
    ).bind(id, row.applied_hash, id),
  ])
  if (!updated.meta.changes) return false
  await Promise.all([clearList(env, kind), invalidateSourceConfig(env, kind, id)])
  return true
}
