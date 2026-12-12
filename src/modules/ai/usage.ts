import type { Bindings } from '../../lib/types'
import type { AiCategory } from './gemini'

const CATEGORIES: AiCategory[] = ['write', 'generate', 'search', 'comment']

const DEFAULT_LIMITS: Record<AiCategory, number> = {
  write: 100,
  generate: 30,
  search: 40,
  comment: 30,
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

async function limitOf(env: Bindings, cat: AiCategory): Promise<number> {
  const row = await env.DB.prepare('SELECT value FROM site_config WHERE key = ?')
    .bind(`ai_limit_${cat}`)
    .first<{ value: string }>()
  const n = Number(row?.value)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_LIMITS[cat]
}

/**
 * 额度保险丝：调用前先检查，超限直接拒绝，不发请求。
 * 这样即使模型服务那边给了再多额度，本站也不会超过自己设的上限。
 */
export async function charge(
  env: Bindings,
  cat: AiCategory,
): Promise<{ ok: true; used: number; limit: number } | { ok: false; used: number; limit: number }> {
  const day = today()
  const limit = await limitOf(env, cat)

  const row = await env.DB.prepare('SELECT count FROM ai_usage WHERE day = ? AND category = ?')
    .bind(day, cat)
    .first<{ count: number }>()

  const used = row?.count ?? 0
  if (used >= limit) return { ok: false, used, limit }

  await env.DB.prepare(
    `INSERT INTO ai_usage (day, category, count) VALUES (?, ?, 1)
     ON CONFLICT(day, category) DO UPDATE SET count = count + 1`,
  )
    .bind(day, cat)
    .run()

  return { ok: true, used: used + 1, limit }
}

/** 今日各类用量，供后台看板和前端显示 */
export async function readUsage(env: Bindings) {
  const day = today()
  const { results } = await env.DB.prepare('SELECT category, count FROM ai_usage WHERE day = ?')
    .bind(day)
    .all<{ category: string; count: number }>()

  const counts = new Map((results ?? []).map((r) => [r.category, r.count]))

  const items = await Promise.all(
    CATEGORIES.map(async (cat) => ({ category: cat, used: counts.get(cat) ?? 0, limit: await limitOf(env, cat) })),
  )

  return { day, items, totalUsed: items.reduce((a, i) => a + i.used, 0), totalLimit: items.reduce((a, i) => a + i.limit, 0) }
}
