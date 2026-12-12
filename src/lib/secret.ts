import type { Bindings } from './types'

type SecretKey = 'session' | 'stream'

const cache: Partial<Record<SecretKey, string>> = {}

/**
 * 取签名密钥。优先用环境变量；没配或者还是配置文件里的占位值，
 * 就生成一个随机的存进数据库，之后一直用它。
 *
 * 这样一键部署完不用手动 wrangler secret put，密钥也是随机的；
 * 想自己指定的话，用 wrangler secret put 设一个真值即可覆盖。
 */
export async function getSecret(env: Bindings, db: D1Database, key: SecretKey): Promise<string> {
  const hit = cache[key]
  if (hit) return hit

  const fromEnv = key === 'session' ? env.SESSION_SECRET : env.STREAM_SECRET
  if (fromEnv && fromEnv !== 'change-me') {
    cache[key] = fromEnv
    return fromEnv
  }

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

  cache[key] = generated
  return generated
}
