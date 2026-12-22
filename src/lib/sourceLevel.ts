/** 分类独立于启用状态与登录凭据；旧源及导入源默认普通。 */
type SourceTable = 'video_sites' | 'comic_sources' | 'book_sources'

export async function publicSourceLevels(db: D1Database, table: SourceTable) {
  const { results } = await db.prepare(
    `SELECT id, is_special FROM ${table} WHERE enabled = 1 ORDER BY id`,
  ).all<{ id: number; is_special: number }>()
  return results ?? []
}

export async function setSourceSpecial(db: D1Database, table: SourceTable, id: number, special: unknown) {
  if (!Number.isSafeInteger(id) || id < 1 || typeof special !== 'boolean') return 'invalid' as const
  const res = await db.prepare(`UPDATE ${table} SET is_special = ? WHERE id = ?`).bind(special ? 1 : 0, id).run()
  return res.meta.changes ? 'ok' as const : 'missing' as const
}
