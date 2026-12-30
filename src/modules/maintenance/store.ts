import type { Bindings } from '../../lib/types'
import type { Kind, Level, TaskRecord } from '../../../shared/maintenance/overview'

// 仅后台和维护调度使用。与公开站点配置、业务备份和图床对象索引完全隔离。
const ready = new WeakMap<D1Database, Promise<void>>()
export function ensureStore(db: D1Database): Promise<void> {
  const hit = ready.get(db)
  if (hit) return hit
  const promise = db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS maintenance_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS maintenance_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL)`),
  ]).then(() => {}).catch(e => { ready.delete(db); throw e })
  ready.set(db, promise)
  return promise
}

export async function readState<T>(env: Bindings, key: string, fallback: T): Promise<T> {
  await ensureStore(env.DB)
  const row = await env.DB.prepare('SELECT value FROM maintenance_state WHERE key = ?').bind(key).first<{value:string}>()
  return row ? JSON.parse(row.value) as T : fallback
}

export function setState(db: D1Database, key: string, value: unknown) {
  return db.prepare(`INSERT INTO maintenance_state(key,value,updated_at) VALUES(?,?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`)
    .bind(key, JSON.stringify(value), Date.now())
}

export async function writeState(env: Bindings, key: string, value: unknown) {
  await ensureStore(env.DB)
  await setState(env.DB, key, value).run()
}

// 单条条件写入，避免重复调度或同一告警并发发送两次。
export async function claimSlot(env: Bindings, key: string, slot: string): Promise<boolean> {
  await ensureStore(env.DB)
  const result = await env.DB.prepare(`INSERT INTO maintenance_state(key,value,updated_at) VALUES(?,?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at
    WHERE maintenance_state.value <> excluded.value`)
    .bind(key, JSON.stringify(slot), Date.now()).run()
  return !!result.meta.changes
}

export async function recordTask(env: Bindings, kind: Kind, level: Level, message: string): Promise<void> {
  await ensureStore(env.DB)
  await env.DB.batch([
    env.DB.prepare('INSERT INTO maintenance_events(at,kind,level,message) VALUES(?,?,?,?)')
      .bind(Date.now(), kind, level, message.slice(0, 360)),
    env.DB.prepare('DELETE FROM maintenance_events WHERE id <= (SELECT max(id)-100 FROM maintenance_events)'),
  ])
}

export async function events(env: Bindings) {
  await ensureStore(env.DB)
  return (await env.DB.prepare('SELECT * FROM maintenance_events ORDER BY id DESC LIMIT 30').all<TaskRecord>()).results
}
