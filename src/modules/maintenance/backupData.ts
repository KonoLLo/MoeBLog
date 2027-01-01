import type { BackupModule } from '../../../shared/maintenance/backup'
import { blogRevisionUpdate, clearCaches } from '../../lib/cache'
import { credentialVault } from '../../lib/credentialVault'
import type { Bindings } from '../../lib/types'
import { invalidateAiConfig } from '../ai/gemini'
import { segment } from '../blog/post'
import { tmdbStatus } from '../video/tmdb'
import { lookup, progressKinds, selectedTables, validateRows, type BackupTable } from './backupDataSchema'

export { backupModuleForTable, backupTables } from './backupDataSchema'
export type BackupCursor = { table: string; after: number }
export type BackupPage = { table: string; after: number; rows: unknown[][]; next: BackupCursor | null }

const snapshot = 'maintenance_backup_rows'
const staged = 'maintenance_restore_pages'
const initSnapshot = `CREATE TABLE IF NOT EXISTS ${snapshot} (
  job TEXT NOT NULL, part TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(job,part,seq)
) WITHOUT ROWID`
const initStage = `CREATE TABLE IF NOT EXISTS ${staged} (
  job TEXT NOT NULL, page INTEGER NOT NULL, part TEXT NOT NULL, start_at INTEGER NOT NULL,
  next_at INTEGER, data TEXT NOT NULL, fts TEXT NOT NULL, keep_tmdb INTEGER NOT NULL,
  PRIMARY KEY(job,page)
) WITHOUT ROWID`

function projection(t: BackupTable) {
  return `SELECT rowid AS seq, json_array(${t.fields.join(',')}) AS data FROM ${t.target}`
}
function signature(tables: BackupTable[]) { return tables.map(t => t.name).join(',') }

// marker 和全部行在一个 D1 事务中产生。重复执行不会把新数据混入原快照。
export async function createBackupSnapshot(db: D1Database, job: string, modules: BackupModule[]) {
  const tables = selectedTables(modules)
  const marker = `SELECT data FROM ${snapshot} WHERE job=? AND part='' AND seq=0`
  await db.batch([
    db.prepare(initSnapshot),
    ...tables.map(t => db.prepare(`INSERT INTO ${snapshot}(job,part,seq,data)
      SELECT ?, '${t.name}', seq, data FROM (${projection(t)}${t.where ? ' WHERE ' + t.where : ''})
      WHERE NOT EXISTS (${marker})`).bind(job, job)),
    db.prepare(`INSERT OR IGNORE INTO ${snapshot} VALUES (?, '', 0, ?)`).bind(job, signature(tables)),
    db.prepare(`SELECT CASE WHEN (${marker})=? THEN 1 ELSE json('snapshot mismatch') END`).bind(job, signature(tables)),
  ])
}

export async function cleanupBackupSnapshot(db: D1Database, job: string) {
  await db.batch([db.prepare(initSnapshot), db.prepare(`DELETE FROM ${snapshot} WHERE job=?`).bind(job)])
}
export async function cleanupRestore(db: D1Database, job: string) {
  await db.batch([db.prepare(initStage), db.prepare(`DELETE FROM ${staged} WHERE job=?`).bind(job)])
}

const position = (v: number) => Number.isSafeInteger(v) && v >= 0

// 限制 D1 返回给 Worker 的总字节。较大的单行独占一页，额外一行只用来判断是否翻页。
export async function readBackupPage(db: D1Database, modules: BackupModule[], cursor: BackupCursor | null,
  limit = 64, job?: string): Promise<BackupPage> {
  const tables = selectedTables(modules)
  const index = cursor === null ? 0 : tables.findIndex(t => t.name === cursor.table)
  const t = tables[index]
  const after = cursor === null ? 0 : cursor.after
  if (!t || !position(after) || !Number.isSafeInteger(limit) || limit < 1) throw new Error('备份分页参数无效')
  limit = Math.min(limit, 128)
  const query = job !== undefined
    ? `SELECT seq,data FROM ${snapshot} WHERE job=? AND part=? AND seq>?`
    : `${projection(t)} WHERE rowid>?${t.where ? ' AND (' + t.where + ')' : ''}`
  const read = db.prepare(`WITH portion AS (
    ${query} ORDER BY seq LIMIT ?
  ), measured AS (
    SELECT seq,data, row_number() OVER (ORDER BY seq) AS n,
      SUM(length(CAST(data AS BLOB))) OVER (ORDER BY seq) AS bytes FROM portion
  )
  SELECT seq, CASE WHEN n=1 OR bytes<=196608 THEN data END AS data FROM measured ORDER BY seq`)
    .bind(...(job !== undefined ? [job, t.name] : []), after, limit + 1)
  type Item = { seq: number; data: string | null }
  let results: Item[]
  if (job !== undefined) {
    const [check, page] = await db.batch<Item>([
      db.prepare(`SELECT data FROM ${snapshot} WHERE job=? AND part='' AND seq=0`).bind(job), read,
    ])
    if (check.results[0]?.data !== signature(tables)) throw new Error('临时快照缺失或模块不匹配')
    results = page.results
  } else {
    results = (await read.all<Item>()).results
  }
  const rows: unknown[][] = []
  for (const item of results) {
    if (!item.data || rows.length === limit) break
    rows.push(JSON.parse(item.data))
  }
  validateRows(t, rows)
  const following = tables[index + 1]
  const next = rows.length < results.length
    ? { table: t.name, after: results[rows.length - 1].seq }
    : following ? { table: following.name, after: 0 } : null
  return { table: t.name, after, rows, next }
}

export function backupImageKeys(page: BackupPage): string[] {
  if (page.table !== 'images') return []
  validateRows(lookup(page.table), page.rows)
  const keys = new Set<string>()
  for (const row of page.rows) if (row[2] === 'r2') {
    keys.add(row[3] as string)
    if (row[8]) keys.add(row[8] as string)
  }
  return [...keys]
}

// 备份的加密密钥和站内授权密钥相互独立。只做可解密性验证，不保存解密结果。
async function checkCredentials(env: Bindings | undefined, name: string, rows: unknown[][]) {
  const warnings = new Set<string>()
  let keepTmdb = false
  for (const row of rows) {
    if (name === 'emby_servers' && row[3] !== null) {
      if (!env) throw new Error('缺少 Emby 授权验证环境')
      const vault = await credentialVault(env, 'Emby', String(row[0]), String(row[2]))
      try { await vault.open(String(row[3])) } catch {
        row[3] = null
        warnings.add('部分 Emby 授权无法解密，请重新绑定账号')
      }
    }
    if (name === 'source_config' && row[0] === '_video_tmdb') {
      if (!env) throw new Error('缺少 TMDB 授权验证环境')
      const value = JSON.parse(String(row[1]))
      if (!value || !['key','token'].includes(value.kind) || typeof value.revision !== 'string' ||
          typeof value.encrypted !== 'string') throw new Error('TMDB 授权格式无效')
      const vault = await credentialVault(env, 'TMDB', value.revision, value.kind)
      try { await vault.open(value.encrypted) } catch {
        keepTmdb = true
        warnings.add('TMDB 授权无法解密，已保留当前配置，请检查授权')
      }
    }
  }
  return { keepTmdb, warnings: [...warnings] }
}

export async function stageBackupPage(db: D1Database, job: string, index: number, page: BackupPage, env?: Bindings) {
  const t = lookup(page.table)
  validateRows(t, page.rows)
  if (!position(index) || !position(page.after) || (page.after > 0 && !page.rows.length)) throw new Error('备份页码错误')
  if (page.next !== null) {
    const next = lookup(page.next.table)
    if (!position(page.next.after) || (next === t ? page.next.after <= page.after || !page.rows.length : page.next.after !== 0))
      throw new Error('备份游标错误')
  }
  const rows = page.rows.map(row => [...row])
  const { keepTmdb, warnings } = await checkCredentials(env, t.name, rows)
  const data = keepTmdb ? rows.filter(row => row[0] !== '_video_tmdb') : rows
  const fts = t.name === 'posts' ? rows.map(r => [r[0], segment(String(r[2])), segment(String(r[3]))]) : []
  await db.batch([
    db.prepare(initStage),
    db.prepare(`INSERT INTO ${staged} VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(job,page) DO UPDATE SET data=CASE WHEN
        part=excluded.part AND start_at=excluded.start_at AND next_at IS excluded.next_at
        AND keep_tmdb=excluded.keep_tmdb AND data=excluded.data AND fts=excluded.fts
        THEN data ELSE NULL END`).bind(job, index, t.name, page.after,
      page.next?.table === t.name ? page.next.after : null, JSON.stringify(data), JSON.stringify(fts), Number(keepTmdb)),
  ])
  return warnings
}

function checkPages(db: D1Database, job: string, tables: BackupTable[], count: number) {
  // 空表也必须有结束页。用数据库检查连续性，避免将整份恢复数据读回 Worker。
  const names = tables.map(t => "'" + t.name + "'").join(',')
  return db.prepare(`WITH pages AS (
    SELECT page, part, start_at, next_at, lag(next_at) OVER (PARTITION BY part ORDER BY page) AS prev
    FROM ${staged} WHERE job=?
  )
  SELECT CASE WHEN count(*)=? AND min(page)=0 AND max(page)=?-1
    AND count(DISTINCT part)=? AND min(part IN (${names}))=1
    AND sum(next_at IS NULL)=? AND sum(start_at=0)=?
    AND min(start_at=coalesce(prev,0))=1
    AND NOT EXISTS (SELECT 1 FROM pages GROUP BY part HAVING sum(next_at IS NULL)<>1 OR sum(start_at=0)<>1)
    THEN 1 ELSE json('incomplete restore') END FROM pages`)
    .bind(job, count, count, tables.length, tables.length, tables.length)
}

function restoreRows(db: D1Database, job: string, t: BackupTable) {
  const fields = [...t.fields]
  const values = fields.map((_, index) => `json_extract(r.value,'$[${index}]')`)
  if (t.name === 'owner_media_progress') {
    fields.push('generation')
    values.push(`(SELECT generation FROM owner_media_progress_epoch WHERE kind=json_extract(r.value,'$[0]'))`)
  }
  return db.prepare(`INSERT INTO ${t.target} (${fields.join(',')})
    SELECT ${values.join(',')} FROM ${staged} AS p,json_each(p.data) AS r
    WHERE p.job=? AND p.part=? ORDER BY p.page,r.key`).bind(job, t.name)
}

export async function commitRestore(env: Bindings, job: string, modules: BackupModule[], pageCount: number,
  extra: D1PreparedStatement[] = []): Promise<void> {
  const db = env.DB
  const tables = selectedTables(modules)
  if (!position(pageCount) || pageCount < tables.length) throw new Error('恢复数据缺少完整模块')
  const statements = [...extra, checkPages(db, job, tables, pageCount)]
  // 先删子表，后写父表。手动关联和 FTS 与正式表一起提交，任一约束失败全部回滚。
  for (const t of [...tables].reverse()) {
    if (t.name === 'source_config') {
      statements.push(db.prepare(`DELETE FROM site_config WHERE (${t.where})
        AND (key<>'_video_tmdb' OR NOT EXISTS (SELECT 1 FROM ${staged} WHERE job=? AND keep_tmdb=1))
        AND (key<>'_listen_sources' OR EXISTS (
          SELECT 1 FROM ${staged} p,json_each(p.data) r
          WHERE p.job=? AND p.part='source_config' AND json_extract(r.value,'$[0]')='_listen_sources'
        ))`).bind(job,job))
    } else {
      statements.push(db.prepare(`DELETE FROM ${t.target}${t.where ? ' WHERE ' + t.where : ''}`))
    }
  }
  if (modules.includes('progress')) {
    statements.push(db.prepare(`INSERT INTO owner_media_progress_epoch(kind,generation)
      VALUES ${progressKinds.map(() => '(?,1)').join(',')} ON CONFLICT(kind) DO UPDATE SET generation=generation+1`)
      .bind(...progressKinds))
  }
  statements.push(...tables.map(t => restoreRows(db, job, t)))
  const checks: string[] = []
  if (modules.includes('blog')) {
    statements.push(db.prepare('DELETE FROM posts_fts'), db.prepare(`INSERT INTO posts_fts(post_id,title_seg,content_seg)
      SELECT json_extract(r.value,'$[0]'),json_extract(r.value,'$[1]'),json_extract(r.value,'$[2]')
      FROM ${staged} p,json_each(p.fts) r WHERE p.job=? AND p.part='posts'`).bind(job))
    checks.push('NOT EXISTS (SELECT 1 FROM comments c LEFT JOIN posts p ON p.id=c.post_id WHERE p.id IS NULL)')
  }
  if (modules.includes('images')) {
    checks.push('NOT EXISTS (SELECT 1 FROM albums a LEFT JOIN images i ON i.id=a.image_id WHERE i.id IS NULL)')
  }
  if (modules.includes('sources')) {
    checks.push(`NOT EXISTS (SELECT 1 FROM site_config c WHERE c.key GLOB 'comic_options:[1-9]*'
      AND NOT EXISTS (SELECT 1 FROM comic_sources s WHERE s.id=CAST(substr(c.key,15) AS INTEGER)))`)
    checks.push('(SELECT count(*) FROM emby_servers WHERE is_default=1)<=1')
  }
  if (checks.length) statements.push(db.prepare(`SELECT CASE WHEN ${checks.join(' AND ')}
    THEN 1 ELSE json('orphaned references') END`))
  statements.push(blogRevisionUpdate(env), db.prepare(`DELETE FROM ${staged} WHERE job=?`).bind(job))
  await db.batch(statements)

  // 已提交后不能因缓存清理失败让上层重试数据切换。
  if (modules.includes('config')) invalidateAiConfig()
  if (modules.includes('sources')) await tmdbStatus(env, true).catch(() => undefined)
  await clearCaches(env).catch(() => undefined)
}
