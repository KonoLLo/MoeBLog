import type { Bindings } from './types'

/**
 * 读缓存优先。
 * KV 写额度只有 1000/天，所以只用在「读多写少、变化慢」的地方：
 * 站点配置、分类标签这类。写入失败不影响返回。
 */
export async function cached<T>(env: Bindings, key: string, ttlSec: number, load: () => Promise<T>): Promise<T> {
  const kv = env.CACHE
  if (kv) {
    try {
      const hit = await kv.get(key, 'json')
      if (hit != null) return hit as T
    } catch {
      // 缓存读失败就当没有
    }
  }

  const value = await load()

  if (kv) {
    try {
      await kv.put(key, JSON.stringify(value), { expirationTtl: ttlSec })
    } catch {
      // 写失败不影响本次返回
    }
  }

  return value
}

/** 数据变了就清掉对应缓存。key 传前缀，清掉所有以它开头的键。 */
export async function invalidate(env: Bindings, key: string): Promise<void> {
  const kv = env.CACHE
  if (!kv) return
  try {
    await kv.delete(key)
  } catch {
    // 忽略
  }
}
