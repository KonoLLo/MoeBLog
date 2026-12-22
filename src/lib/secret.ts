import type { Bindings } from './types'

type SecretKey = 'session' | 'stream'

const caches = new WeakMap<D1Database, Partial<Record<SecretKey, string>>>()

/**
 * 取签名密钥。优先用环境变量；没配或者还是配置文件里的占位值，
 * 就生成一个随机的存进数据库，之后一直用它。
 *
 * 这样一键部署完不用手动 wrangler secret put，密钥也是随机的；
 * 想自己指定的话，用 wrangler secret put 设一个真值即可覆盖。
 */
export async function getSecret(env: Bindings, db: D1Database, key: SecretKey): Promise<string> {
  const fromEnv = key === 'session' ? env.SESSION_SECRET : env.STREAM_SECRET
  if (fromEnv && fromEnv !== 'change-me') {
    return fromEnv
  }

  let cache = caches.get(db)
  if (!cache) { cache = {}; caches.set(db, cache) }
  const hit = cache[key]
  if (hit) return hit

  const rowName = `${key}_secret`
  const row = await db.prepare('SELECT value FROM site_config WHERE key = ?')
    .bind(rowName)
    .first<{ value: string }>()

  if (row?.value) {
    cache[key] = row.value
    return row.value
  }

  const generated = crypto.randomUUID() + crypto.randomUUID()
  await db
    .prepare('INSERT OR IGNORE INTO site_config (key, value, updated_at) VALUES (?, ?, ?)')
    .bind(rowName, generated, Math.floor(Date.now() / 1000))
    .run()

  // 另一冷实例可能先写入；必须读取胜出的权威值。
  const persisted = await db.prepare('SELECT value FROM site_config WHERE key = ?')
    .bind(rowName).first<{ value: string }>()
  if (!persisted?.value) throw new Error('签名密钥初始化失败')
  cache[key] = persisted.value
  return persisted.value
}
