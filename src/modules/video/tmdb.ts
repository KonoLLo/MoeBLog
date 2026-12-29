import { credentialVault } from '../../lib/credentialVault'
import type { Bindings } from '../../lib/types'

type Kind = 'key' | 'token'
type Stored = { kind: Kind; revision: string; encrypted: string }
export type TmdbCredential = { kind: Kind; value: string }

// 同一实例内只短暂复用密文，周榜和站点列表共享读取。不向 KV 或 Cache API 写入凭据。
const records = new WeakMap<D1Database, { expires: number; value: Stored | null }>()
function remember(db: D1Database, value: Stored | null) {
  records.set(db, { value, expires: Date.now() + 60_000 })
}

async function readStored(db: D1Database, fresh: boolean) {
  if (!db) return null
  const previous = records.get(db)
  if (!fresh && previous && previous.expires > Date.now()) return previous.value
  const row = await db.prepare("SELECT value FROM site_config WHERE key = '_video_tmdb'").first<{ value: string }>()
  const value: Stored | null = row?.value ? JSON.parse(row.value) : null
  // 后台保存完成后，迟到的旧查询不能把新配置覆盖掉。
  if (records.get(db) !== previous) return records.get(db)?.value ?? null
  remember(db, value)
  return value
}

function fromEnv(env: Bindings): TmdbCredential | null {
  const token = env.TMDB_READ_TOKEN?.trim()
  const key = env.TMDB_API_KEY?.trim()
  return token ? { kind: 'token', value: token } : key ? { kind: 'key', value: key } : null
}

export function parseCredential(input: unknown): TmdbCredential | null {
  if (typeof input !== 'string') return null
  const raw = input.trim()
  const value = raw.replace(/^Bearer\s+/i, '')
  if (!/^[a-zA-Z0-9_.-]{16,2048}$/.test(value)) return null
  return { kind: value.includes('.') || raw !== value ? 'token' : 'key', value }
}

function describe(env: Bindings, row: Stored | null) {
  const fallback = fromEnv(env)
  return {
    source: row ? 'admin' : fallback ? 'env' : 'none',
    kind: row?.kind ?? fallback?.kind ?? null,
    hasEnv: !!fallback,
    revision: row?.revision ?? (fallback ? 'worker' : 'off'),
  }
}

export async function tmdbStatus(env: Bindings, fresh = false) {
  return describe(env, await readStored(env.DB, fresh))
}

export async function tmdbCredential(env: Bindings, revision: string): Promise<TmdbCredential | null> {
  const row = await readStored(env.DB, false)
  if (!row) return revision === 'worker' ? fromEnv(env) : null
  if (revision !== row.revision) return null
  const vault = await credentialVault<string>(env, 'TMDB', row.revision, row.kind)
  return { kind: row.kind, value: await vault.open(row.encrypted) }
}

export async function saveTmdb(env: Bindings, input: TmdbCredential | null) {
  let row: Stored | null = null
  if (input) {
    const revision = crypto.randomUUID()
    const vault = await credentialVault<string>(env, 'TMDB', revision, input.kind)
    row = { revision, kind: input.kind, encrypted: await vault.seal(input.value) }
    await env.DB.prepare(
      "INSERT INTO site_config (key, value, updated_at) VALUES ('_video_tmdb', ?, ?) " +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
    ).bind(JSON.stringify(row), Math.floor(Date.now() / 1000)).run()
  } else {
    await env.DB.prepare("DELETE FROM site_config WHERE key = '_video_tmdb'").run()
  }
  remember(env.DB, row)
  return describe(env, row)
}
