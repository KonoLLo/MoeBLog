import type { Bindings } from '../../lib/types'
import type { AiCategory } from './gemini'

const CATEGORIES: AiCategory[] = ['write', 'generate', 'comment']

const DEFAULT_LIMITS: Record<AiCategory, number> = {
  write: 100,
  generate: 30,
  comment: 30,
}
const DEFAULT_DAILY_LIMIT = 200

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw)
  return raw?.trim() && Number.isSafeInteger(n) && n >= 0 ? n : fallback
}

async function readLimits(env: Bindings): Promise<{ daily: number; items: Record<AiCategory, number> }> {
  const keys = [...CATEGORIES.map((cat) => `ai_limit_${cat}`), 'ai_daily_limit']
  const { results } = await env.DB.prepare(
    `SELECT key, value FROM site_config WHERE key IN (${keys.map(() => '?').join(',')})`,
  )
    .bind(...keys)
    .all<{ key: string; value: string }>()
  const m = new Map((results ?? []).map((r) => [r.key, r.value]))
  const items = {} as Record<AiCategory, number>
  for (const cat of CATEGORIES) items[cat] = positiveInt(m.get(`ai_limit_${cat}`), DEFAULT_LIMITS[cat])
  return { daily: positiveInt(m.get('ai_daily_limit'), DEFAULT_DAILY_LIMIT), items }
}

/**
 * 额度保险丝：调用前先检查，超限直接拒绝，不发请求。
 * 分类上限和全局每日上限一起校验，更新语句带条件，避免并发请求把额度打穿。
 */
export async function charge(
  env: Bindings,
  cat: AiCategory,
): Promise<{ ok: true; used: number; limit: number; day: string } | { ok: false; used: number; limit: number }> {
  const day = today()
  const limits = await readLimits(env)
  const limit = limits.items[cat]

  const stats = await env.DB.prepare(
    `SELECT
       (SELECT count FROM ai_usage WHERE day = ? AND category = ?) AS used,
       (SELECT COALESCE(SUM(count), 0) FROM ai_usage WHERE day = ?) AS total`,
  )
    .bind(day, cat, day)
    .first<{ used: number | null; total: number | null }>()

  const used = Number(stats?.used ?? 0)
  const total = Number(stats?.total ?? 0)
  if (used >= limit || total >= limits.daily) {
    return { ok: false, used, limit }
  }

  const [, updated] = await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO ai_usage (day, category, count) VALUES (?, ?, 0)').bind(day, cat),
    env.DB.prepare(
      `UPDATE ai_usage SET count = count + 1
       WHERE day = ? AND category = ? AND count < ?
         AND (SELECT COALESCE(SUM(count), 0) FROM ai_usage WHERE day = ?) < ?`,
    ).bind(day, cat, limit, day, limits.daily),
  ])
  if (!updated.meta.changes) {
    const latest = await env.DB.prepare(
      `SELECT
         (SELECT count FROM ai_usage WHERE day = ? AND category = ?) AS used,
         (SELECT COALESCE(SUM(count), 0) FROM ai_usage WHERE day = ?) AS total`,
    )
      .bind(day, cat, day)
      .first<{ used: number | null; total: number | null }>()
    return { ok: false, used: Number(latest?.used ?? used), limit }
  }

  return { ok: true, used: used + 1, limit, day }
}

/** 调用失败时退还本次已扣额度 */
export async function refund(env: Bindings, cat: AiCategory, day: string): Promise<void> {
  try {
    await env.DB.prepare(
      'UPDATE ai_usage SET count = CASE WHEN count > 0 THEN count - 1 ELSE 0 END WHERE day = ? AND category = ?',
    )
      .bind(day, cat)
      .run()
  } catch {
    // 退还是尽力而为，不覆盖原始错误
  }
}

/** 默认读取今天的用量，维护任务可指定刚结束的 UTC 日期。 */
export async function readUsage(env: Bindings, day = today()) {
  const [{ results }, limits] = await Promise.all([
    env.DB.prepare('SELECT category, count FROM ai_usage WHERE day = ?')
      .bind(day)
      .all<{ category: string; count: number }>(),
    readLimits(env),
  ])

  const counts = new Map((results ?? []).map((r) => [r.category, r.count]))
  const items = CATEGORIES.map((cat) => ({
    category: cat,
    used: counts.get(cat) ?? 0,
    limit: limits.items[cat],
  }))

  return {
    day,
    items,
    totalUsed: items.reduce((a, i) => a + i.used, 0),
    totalLimit: limits.daily,
  }
}
