import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Bindings } from '../lib/types'
import { requireAdmin } from '../lib/auth'
import { lxCatalogRouteUrl, parseLxCatalog, LX_CATALOG_MAX_BYTES, type LxCatalog } from './lxCatalog'

/** Strictly isolated inert LX metadata. There is deliberately no fetch,
 * execution, login, provider proxy or mutation of legacy MusicFree records. */
const MAX_SCRIPT = 192 * 1024
const MAX_BODY = 1024 * 1024
const MAX_SOURCES = 20
const MAX_ROUTES = 4
const ID = /^[a-z0-9_-]{1,48}$/
const HASH = /^[0-9a-f]{64}$/
const encoder = new TextEncoder()

type Summary = {
  kind: 'lx-meta'; version: 1; id: string; name: string
  enabled: boolean; scriptHash: string; catalogHash: string; approvedRoutes: string[]
}
type Row = { id: string; script: string | null }
type Bundle = { source: Summary; script: string; catalog: LxCatalog }
const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const validId = (v: unknown): v is string => typeof v === 'string' && ID.test(v)
const validHash = (v: unknown): v is string => typeof v === 'string' && HASH.test(v)
const validName = (v: unknown): v is string => typeof v === 'string' && !!v.trim() &&
  v === v.trim() && v.length <= 64 && !/[\x00-\x1f\x7f]/.test(v)
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(k => keys.includes(k))
const storageKeys = (id: string) => [`lx-meta/${id}`, `lx-script/${id}`, `lx-catalog/${id}`] as const
const byteLength = (s: string) => encoder.encode(s).byteLength
const summaryKeys = ['kind', 'version', 'id', 'name', 'enabled', 'scriptHash', 'catalogHash', 'approvedRoutes']

function routes(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > MAX_ROUTES) return null
  const values = v.map(lxCatalogRouteUrl)
  return values.every(Boolean) && new Set(values).size === values.length ? values : null
}

/** Validate only the inert LX static metadata header. This cannot certify a
 * script is secret-free; public authorization and review are explicit attestations. */
function validScript(v: unknown): v is string {
  if (typeof v !== 'string' || !v || v.length > MAX_SCRIPT || byteLength(v) > MAX_SCRIPT || v.includes('\0')) return false
  const header = v.replace(/^\uFEFF/, '').match(/^\s*\/\*([\s\S]*?)\*\//)?.[1]
  if (!header || header.length > 4096 || !v.slice(v.indexOf('*/') + 2).trim()) return false
  const lengths = { name: 64, description: 256, version: 64, author: 128, homepage: 1024 }
  const seen = new Set<string>()
  for (const line of header.split(/\r?\n/)) {
    const match = line.match(/^\s*\*?\s*@(name|description|version|author|homepage)\s+(.+)$/)
    if (!match) continue
    const key = match[1] as keyof typeof lengths
    const value = match[2].trim()
    if (!value || value.length > lengths[key] || /[\x00-\x1f\x7f]/.test(value) || seen.has(key)) return false
    seen.add(key)
  }
  // Conservative rejection of common credential/device mechanisms. No claim
  // of exhaustive detection; this accepts only administrator-reviewed public JS.
  if (/\b(?:authorization|cookie|password|refresh[_-]?token|access[_-]?token|api[_-]?key|credential|device[_-]?id|drm|decrypt)\b/i.test(v)) return false
  return seen.has('name')
}
async function hash(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value))
  return Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, '0')).join('')
}
function decoded(raw: unknown, max: number): unknown {
  if (typeof raw !== 'string' || raw.length > max || byteLength(raw) > max) return null
  try { return JSON.parse(raw) } catch { return null }
}
function readSummary(row: Row): Summary | null {
  const obj = decoded(row.script, 16 * 1024)
  if (!plain(obj) || !exact(obj, summaryKeys) || obj.kind !== 'lx-meta' ||
      obj.version !== 1 || !validId(obj.id) || row.id !== storageKeys(obj.id)[0] ||
      !validName(obj.name) || typeof obj.enabled !== 'boolean' ||
      !validHash(obj.scriptHash) || !validHash(obj.catalogHash)) return null
  const approvedRoutes = routes(obj.approvedRoutes)
  if (!approvedRoutes) return null
  return { kind: 'lx-meta', version: 1, id: obj.id, name: obj.name,
    enabled: obj.enabled, scriptHash: obj.scriptHash, catalogHash: obj.catalogHash, approvedRoutes }
}
function envelope(value: string, kind: 'lx-script' | 'lx-catalog', digest: string) {
  return JSON.stringify({ kind, version: 1, hash: digest, value })
}
function readEnvelope(raw: unknown, kind: 'lx-script' | 'lx-catalog', expected: string): string | null {
  const max = kind === 'lx-script' ? MAX_SCRIPT : LX_CATALOG_MAX_BYTES
  const obj = decoded(raw, MAX_BODY)
  if (!plain(obj) || !exact(obj, ['kind', 'version', 'hash', 'value']) ||
      obj.kind !== kind || obj.version !== 1 || obj.hash !== expected ||
      typeof obj.value !== 'string' || obj.value.length > max || byteLength(obj.value) > max) return null
  return obj.value
}
async function list(db: D1Database, admin: boolean) {
  // Login is never selected or deserialized. Unknown or malformed rows ignored.
  const { results } = await db.prepare(
    "SELECT id, script FROM music_source_data WHERE id GLOB 'lx-meta/*' AND login IS NULL ORDER BY id LIMIT ?",
  ).bind(MAX_SOURCES).all<Row>()
  return (results || []).flatMap(row => {
    const source = readSummary(row)
    return source && (admin || source.enabled) ? [source] : []
  })
}
function publicSummary(source: Summary) {
  return { id: source.id, name: source.name, enabled: source.enabled,
    scriptHash: source.scriptHash, catalogHash: source.catalogHash }
}
async function load(db: D1Database, id: string, scriptHash: string, catalogHash: string, admin: boolean) {
  const keys = storageKeys(id)
  const { results } = await db.prepare(
    'SELECT id, script FROM music_source_data WHERE id IN (?, ?, ?) AND login IS NULL',
  ).bind(...keys).all<Row>()
  if (!results || results.length !== 3) return null
  const rows = new Map(results.map(row => [row.id, row] as const))
  const meta = rows.get(keys[0])
  const scriptRow = rows.get(keys[1])
  const catalogRow = rows.get(keys[2])
  if (!meta || !scriptRow || !catalogRow) return null
  const source = readSummary(meta)
  if (!source || (!admin && !source.enabled) || source.scriptHash !== scriptHash || source.catalogHash !== catalogHash) return null
  const script = readEnvelope(scriptRow.script, 'lx-script', scriptHash)
  const json = readEnvelope(catalogRow.script, 'lx-catalog', catalogHash)
  if (script === null || json === null || !validScript(script)) return null
  let catalog: LxCatalog
  try { catalog = parseLxCatalog(json) } catch { return null }
  if (!catalog.tracks.some(track => track.media.kind === 'lx') || JSON.stringify(catalog) !== json) return null
  if (await hash(script) !== scriptHash || await hash(json) !== catalogHash) return null
  const bundle: Bundle = { source, script, catalog }
  return { bundle, original: [meta.script!, scriptRow.script!, catalogRow.script!] as const }
}

const lx = new Hono<{ Bindings: Bindings }>()
lx.use('*', async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
})
// Only exact routes are exposed; all writes require normal administrator auth.
lx.use('/admin/*', requireAdmin())
lx.use('/admin/*', async (c, next) => {
  if (c.req.method !== 'GET') {
    const origin = c.req.header('Origin')
    if ((origin && origin !== new URL(c.req.url).origin) || c.req.header('Sec-Fetch-Site') === 'cross-site')
      return c.json({ error: '禁止跨站修改' }, 403)
    if (!/^application\/json(?:;|$)/i.test(c.req.header('Content-Type') || ''))
      return c.json({ error: '需要 JSON 请求' }, 415)
  }
  await next()
})
const limit = bodyLimit({ maxSize: MAX_BODY, onError: c => c.json({ error: '请求体太大' }, 413) })

lx.get('/sources', async c => c.json({ items: (await list(c.env.DB, false)).map(publicSummary) }))
lx.get('/admin/sources', async c => c.json({ items: await list(c.env.DB, true) }))
lx.get('/sources/:id/bundle', async c => {
  const id = c.req.param('id'), sh = c.req.query('scriptHash'), ch = c.req.query('catalogHash')
  if (!validId(id) || !validHash(sh) || !validHash(ch)) return c.json({ error: '参数无效' }, 400)
  const result = await load(c.env.DB, id, sh, ch, false)
  return result ? c.json(result.bundle) : c.json({ error: '音源不可用或版本已变更' }, 404)
})
lx.get('/admin/sources/:id/bundle', async c => {
  const id = c.req.param('id'), sh = c.req.query('scriptHash'), ch = c.req.query('catalogHash')
  if (!validId(id) || !validHash(sh) || !validHash(ch)) return c.json({ error: '参数无效' }, 400)
  const result = await load(c.env.DB, id, sh, ch, true)
  return result ? c.json(result.bundle) : c.json({ error: '音源不可用或版本已变更' }, 404)
})

lx.post('/admin/sources', limit, async c => {
  let body: unknown
  try { body = await c.req.json() } catch { return c.json({ error: '请求格式错误' }, 400) }
  if (!plain(body) || !exact(body, ['id', 'name', 'script', 'catalog', 'approvedRoutes', 'confirm']) ||
      body.confirm !== true || !validId(body.id) || !validName(body.name) || !validScript(body.script) ||
      typeof body.catalog !== 'string') return c.json({ error: '请确认并导入经审核、公开且无凭证的 LX 源和音乐清单' }, 400)
  const approvedRoutes = routes(body.approvedRoutes)
  if (!approvedRoutes) return c.json({ error: '许可请求地址无效' }, 400)
  let catalog: LxCatalog
  try { catalog = parseLxCatalog(body.catalog) } catch { return c.json({ error: '音乐清单无效' }, 400) }
  if (!catalog.tracks.some(track => track.media.kind === 'lx'))
    return c.json({ error: '音乐清单至少包含一条 LX 曲目' }, 400)
  const json = JSON.stringify(catalog)
  if (byteLength(json) > LX_CATALOG_MAX_BYTES) return c.json({ error: '清单过大' }, 400)
  const scriptHash = await hash(body.script), catalogHash = await hash(json)
  const source: Summary = { kind: 'lx-meta', version: 1, id: body.id, name: body.name,
    enabled: false, scriptHash, catalogHash, approvedRoutes }
  const keys = storageKeys(body.id)
  const db = c.env.DB
  const count = await db.prepare("SELECT COUNT(*) AS n FROM music_source_data WHERE id GLOB 'lx-meta/*'").first<{n:number}>()
  if ((count?.n ?? 0) >= MAX_SOURCES) return c.json({ error: '音乐源数量已达上限' }, 409)
  // Plain INSERT (not replace/upsert). D1 batch is transactional, even if a
  // colliding key already contains a malformed or unrelated row.
  try {
    await db.batch([
      db.prepare('INSERT INTO music_source_data (id,script,login) VALUES (?, ?, NULL)').bind(keys[0], JSON.stringify(source)),
      db.prepare('INSERT INTO music_source_data (id,script,login) VALUES (?, ?, NULL)').bind(keys[1], envelope(body.script, 'lx-script', scriptHash)),
      db.prepare('INSERT INTO music_source_data (id,script,login) VALUES (?, ?, NULL)').bind(keys[2], envelope(json, 'lx-catalog', catalogHash)),
    ])
  } catch { return c.json({ error: '导入失败，标识可能已存在；原有数据未覆盖' }, 409) }
  return c.json({ source }, 201)
})

lx.put('/admin/sources/:id', limit, async c => {
  let body: unknown
  try { body = await c.req.json() } catch { return c.json({ error: '请求格式错误' }, 400) }
  const id = c.req.param('id')
  if (!validId(id) || !plain(body) || !exact(body, ['confirm','scriptHash','catalogHash','enabled']) ||
      body.confirm !== true || typeof body.enabled !== 'boolean' ||
      !validHash(body.scriptHash) || !validHash(body.catalogHash)) return c.json({ error: '需要确认完全匹配的音源版本' }, 400)
  const result = await load(c.env.DB, id, body.scriptHash, body.catalogHash, true)
  if (!result) return c.json({ error: '音源不可用或版本已变更' }, 404)
  const source: Summary = { ...result.bundle.source, enabled: body.enabled }
  const change = await c.env.DB.prepare(
    'UPDATE music_source_data SET script=? WHERE id=? AND script=? AND login IS NULL',
  ).bind(JSON.stringify(source), storageKeys(id)[0], result.original[0]).run()
  if (change.meta.changes !== 1) return c.json({ error: '请刷新音源列表再试' }, 409)
  return c.json({ source })
})

lx.delete('/admin/sources/:id', limit, async c => {
  let body: unknown
  try { body = await c.req.json() } catch { return c.json({ error: '请求格式错误' }, 400) }
  const id = c.req.param('id')
  if (!validId(id) || !plain(body) || !exact(body, ['confirm','scriptHash','catalogHash']) ||
      body.confirm !== true || !validHash(body.scriptHash) || !validHash(body.catalogHash))
    return c.json({ error: '需要确认完全匹配的音源版本' }, 400)
  const result = await load(c.env.DB, id, body.scriptHash, body.catalogHash, true)
  if (!result) return c.json({ error: '音源不可用或版本已变更' }, 404)
  const keys = storageKeys(id)
  // Materialized snapshot guard: all three stored values must still match
  // before this single statement removes them. Unknown/legacy rows untouched.
  const change = await c.env.DB.prepare(
    `WITH matched AS MATERIALIZED (
       SELECT id FROM music_source_data WHERE login IS NULL AND
       ((id=? AND script=?) OR (id=? AND script=?) OR (id=? AND script=?))
     ) DELETE FROM music_source_data WHERE id IN (SELECT id FROM matched)
       AND (SELECT COUNT(*) FROM matched)=3`,
  ).bind(keys[0], result.original[0], keys[1], result.original[1], keys[2], result.original[2]).run()
  if (change.meta.changes !== 3) return c.json({ error: '请刷新音源列表再试' }, 409)
  return c.json({ ok: true })
})

export default lx
