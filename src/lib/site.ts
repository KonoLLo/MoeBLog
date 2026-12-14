export const SITE_DEFAULTS = {
  posts_per_page: 10,
  rss_limit: 50,
  comment_max_length: 600,
  comment_author_max_length: 24,
} as const

export function siteInt(raw: string | undefined, def: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return def
  const n = Number(raw)
  if (!Number.isFinite(n)) return def
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

export function siteEnabled(raw: string | undefined, def = true): boolean {
  if (raw === 'false' || raw === '0') return false
  if (raw === 'true' || raw === '1') return true
  return def
}

export function normalizeSiteUrl(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!/^https?:\/\//i.test(s)) return ''
  try {
    const u = new URL(s)
    return (u.origin + u.pathname).replace(/\/+$/, '')
  } catch {
    return ''
  }
}

export async function readSiteConfig(db: D1Database, keys: string[]): Promise<Record<string, string>> {
  if (!keys.length) return {}
  const marks = keys.map(() => '?').join(',')
  const { results } = await db
    .prepare(`SELECT key, value FROM site_config WHERE key IN (${marks})`)
    .bind(...keys)
    .all<{ key: string; value: string }>()
  const out: Record<string, string> = {}
  for (const r of results ?? []) out[r.key] = r.value
  return out
}
