import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Bindings } from '../lib/types'
import { requireAdmin } from '../lib/auth'
import { lxCatalogRouteUrl, parseLxCatalog, LX_CATALOG_MAX_BYTES, type LxCatalog } from './lxCatalog'
import { LX_SCRIPT_MAX_BYTES, LX_ENVELOPE_MAX_BYTES, LX_IMPORT_MAX_BYTES, lxUtf8Bytes as byteLength } from './lxLimits'

/** Strictly isolated inert LX metadata. There is deliberately no fetch,
 * execution, login, provider proxy or mutation of legacy MusicFree records. */
const MAX_SOURCES = 20
const MAX_ROUTES = 4
const ID = /^[a-z0-9_-]{1,48}$/
const HASH = /^[0-9a-f]{64}$/
const encoder = new TextEncoder()

type Summary = {
  kind: 'lx-meta'; version: 1; id: string; name: string
  enabled: boolean; scriptHash: string; catalogHash: string | null; approvedRoutes: string[]
}
type Row = { id: string; script: string | null }
type Bundle = { source: Summary & { catalogHash: string }; script: string; catalog: LxCatalog }
const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const validId = (v: unknown): v is string => typeof v === 'string' && ID.test(v)
const validHash = (v: unknown): v is string => typeof v === 'string' && HASH.test(v)
const validName = (v: unknown): v is string => typeof v === 'string' && !!v.trim() &&
  v === v.trim() && v.length <= 64 && !/[\x00-\x1f\x7f]/.test(v)
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(k => keys.includes(k))
const storageKeys = (id: string) => [`lx-meta/${id}`, `lx-script/${id}`, `lx-catalog/${id}`] as const
const summaryKeys = ['kind', 'version', 'id', 'name', 'enabled', 'scriptHash', 'catalogHash', 'approvedRoutes']

function routes(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > MAX_ROUTES) return null
  const values = v.map(lxCatalogRouteUrl)
  return values.every(Boolean) && new Set(values).size === values.length ? values : null
}

/** Validate only the inert LX static metadata header. This cannot certify a
 * script is secret-free; public authorization and review are explicit attestations. */
function validScript(v: unknown): v is string {
  if (typeof v !== 'string' || !v || v.length > LX_SCRIPT_MAX_BYTES || byteLength(v) > LX_SCRIPT_MAX_BYTES || v.includes('\0')) return false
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
      !validHash(obj.scriptHash) || (obj.catalogHash !== null && !validHash(obj.catalogHash))) return null
  const approvedRoutes = routes(obj.approvedRoutes)
  if (!approvedRoutes || (obj.catalogHash === null && (obj.enabled || approvedRoutes.length))) return null
  return { kind: 'lx-meta', version: 1, id: obj.id, name: obj.name,
    enabled: obj.enabled, scriptHash: obj.scriptHash, catalogHash: obj.catalogHash, approvedRoutes }
}
function envelope(value: string, kind: 'lx-script' | 'lx-catalog', digest: string) {
  const text = JSON.stringify({ kind, version: 1, hash: digest, value })
  return text.length <= LX_ENVELOPE_MAX_BYTES && byteLength(text) <= LX_ENVELOPE_MAX_BYTES ? text : null
}
function readEnvelope(raw: unknown, kind: 'lx-script' | 'lx-catalog', expected: string): string | null {
  const max = kind === 'lx-script' ? LX_SCRIPT_MAX_BYTES : LX_CATALOG_MAX_BYTES
  const obj = decoded(raw, LX_ENVELOPE_MAX_BYTES)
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
    return source && (admin || (source.enabled && source.catalogHash !== null)) ? [source] : []
  })
}
function publicSummary(source: Summary) {
  return { id: source.id, name: source.name, enabled: source.enabled,
    scriptHash: source.scriptHash, catalogHash: source.catalogHash }
}
async function loadState(db: D1Database, id: string, scriptHash: string, catalogHash: string | null) {
  const keys = storageKeys(id)
  const { results } = await db.prepare(
    'SELECT id, script FROM music_source_data WHERE id IN (?, ?, ?) AND login IS NULL',
  ).bind(...keys).all<Row>()
  if (!results || results.length !== (catalogHash === null ? 2 : 3)) return null
  const rows = new Map(results.map(row => [row.id, row] as const))
  const meta = rows.get(keys[0]), scriptRow = rows.get(keys[1]), catalogRow = rows.get(keys[2])
  if (!meta || !scriptRow || (catalogHash === null ? !!catalogRow : !catalogRow)) return null
  const source = readSummary(meta)
  if (!source || source.scriptHash !== scriptHash || source.catalogHash !== catalogHash) return null
  const script = readEnvelope(scriptRow.script, 'lx-script', scriptHash)
  if (script === null || !validScript(script) || await hash(script) !== scriptHash) return null
  const original = [meta.script!, scriptRow.script!, catalogRow?.script ?? null] as const
  if (catalogHash === null) return { source, script, catalog: null, original }
  const json = readEnvelope(catalogRow?.script, 'lx-catalog', catalogHash)
  if (json === null) return null
  let catalog: LxCatalog
  try { catalog = parseLxCatalog(json) } catch { return null }
  if (!catalog.tracks.some(track => track.media.kind === 'lx') || JSON.stringify(catalog) !== json ||
      await hash(json) !== catalogHash) return null
  return { source, script, catalog, original }
}
async function load(db: D1Database, id: string, scriptHash: string, catalogHash: string, admin: boolean) {
  const state = await loadState(db, id, scriptHash, catalogHash)
  if (!state?.catalog || state.source.catalogHash === null || (!admin && !state.source.enabled)) return null
  const bundle: Bundle = { source: { ...state.source, catalogHash }, script: state.script, catalog: state.catalog }
  return { bundle, original: state.original }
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
const limit = bodyLimit({ maxSize: LX_IMPORT_MAX_BYTES, onError: c => c.json({ error: '请求体太大' }, 413) })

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
  const scriptEnvelope = envelope(body.script, 'lx-script', scriptHash)
  const catalogEnvelope = envelope(json, 'lx-catalog', catalogHash)
  if (scriptEnvelope === null || catalogEnvelope === null) return c.json({ error: '导入文件编码后过大' }, 400)
  const keys = storageKeys(body.id)
  const db = c.env.DB
  const count = await db.prepare("SELECT COUNT(*) AS n FROM music_source_data WHERE id GLOB 'lx-meta/*'").first<{n:number}>()
  if ((count?.n ?? 0) >= MAX_SOURCES) return c.json({ error: '音乐源数量已达上限' }, 409)
  // Plain INSERT (not replace/upsert). D1 batch is transactional, even if a
  // colliding key already contains a malformed or unrelated row.
  try {
    await db.batch([
      db.prepare('INSERT INTO music_source_data (id,script,login) VALUES (?, ?, NULL)').bind(keys[0], JSON.stringify(source)),
      db.prepare('INSERT INTO music_source_data (id,script,login) VALUES (?, ?, NULL)').bind(keys[1], scriptEnvelope),
      db.prepare('INSERT INTO music_source_data (id,script,login) VALUES (?, ?, NULL)').bind(keys[2], catalogEnvelope),
    ])
  } catch { return c.json({ error: '导入失败，标识可能已存在；原有数据未覆盖' }, 409) }
  return c.json({ source }, 201)
})

// Register a reviewed local JS file without requiring catalog data. No script
// execution or public bundle access until a catalog is attached and enabled.
lx.post('/admin/sources/register', limit, async c => {
  let body: unknown
  try { body = await c.req.json() } catch { return c.json({ error: '请求格式错误' }, 400) }
  if (!plain(body) || !exact(body, ['id', 'name', 'script', 'confirm']) || body.confirm !== true ||
      !validId(body.id) || !validName(body.name) || !validScript(body.script))
    return c.json({ error: '请确认并导入经审核、公开且无凭证的 LX JS 音源' }, 400)
  const scriptHash = await hash(body.script)
  const scriptEnvelope = envelope(body.script, 'lx-script', scriptHash)
  if (scriptEnvelope === null) return c.json({ error: '音源编码后过大' }, 400)
  const source: Summary = { kind: 'lx-meta', version: 1, id: body.id, name: body.name,
    enabled: false, scriptHash, catalogHash: null, approvedRoutes: [] }
  const keys = storageKeys(body.id)
  // Atomic two-row insert, with the absent catalog key also checked. Never
  // overwrite legacy/orphan rows, even when a reserved key collides.
  try {
    const change = await c.env.DB.prepare(
      `WITH allowed AS MATERIALIZED (
         SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM music_source_data WHERE id IN (?, ?, ?))
         AND (SELECT COUNT(*) FROM music_source_data WHERE id GLOB 'lx-meta/*') < ?
       ) INSERT INTO music_source_data (id,script,login)
       SELECT ?, ?, NULL FROM allowed UNION ALL SELECT ?, ?, NULL FROM allowed`,
    ).bind(...keys, MAX_SOURCES, keys[0], JSON.stringify(source), keys[1], scriptEnvelope).run()
    if (change.meta.changes !== 2) return c.json({ error: '导入失败，标识已存在或音源数量已达上限' }, 409)
  } catch { return c.json({ error: '导入失败，原有数据未覆盖' }, 409) }
  return c.json({ source }, 201)
})

// Attach or replace independently reviewed catalog metadata. Any update
// disables the source until the administrator has tested and re-enabled it.
lx.put('/admin/sources/:id/catalog', limit, async c => {
  let body: unknown
  try { body = await c.req.json() } catch { return c.json({ error: '请求格式错误' }, 400) }
  const id = c.req.param('id')
  if (!validId(id) || !plain(body) || !exact(body, ['confirm','scriptHash','catalogHash','catalog','approvedRoutes']) ||
      body.confirm !== true || !validHash(body.scriptHash) ||
      (body.catalogHash !== null && !validHash(body.catalogHash)) || typeof body.catalog !== 'string')
    return c.json({ error: '需要确认完全匹配的音源版本和公开音乐清单' }, 400)
  const approvedRoutes = routes(body.approvedRoutes)
  if (!approvedRoutes || approvedRoutes.some(url => url.length > 512)) return c.json({ error: '许可请求地址无效' }, 400)
  let catalog: LxCatalog
  try { catalog = parseLxCatalog(body.catalog) } catch { return c.json({ error: '音乐清单无效' }, 400) }
  if (!catalog.tracks.some(track => track.media.kind === 'lx'))
    return c.json({ error: '音乐清单至少包含一条 LX 曲目' }, 400)
  const json = JSON.stringify(catalog)
  if (byteLength(json) > LX_CATALOG_MAX_BYTES) return c.json({ error: '清单过大' }, 400)
  const catalogHash = await hash(json)
  const catalogEnvelope = envelope(json, 'lx-catalog', catalogHash)
  if (catalogEnvelope === null) return c.json({ error: '清单编码后过大' }, 400)
  const state = await loadState(c.env.DB, id, body.scriptHash, body.catalogHash)
  if (!state) return c.json({ error: '音源不可用或版本已变更' }, 404)
  const source: Summary = { ...state.source, catalogHash, approvedRoutes, enabled: false }
  const keys = storageKeys(id)
  // Materialized snapshot guard: either the original catalog envelope still
  // matches, or the catalog key must not yet exist. One statement changes
  // both the metadata and catalog together, without touching the script row.
  const pending = body.catalogHash === null
  const catalogGuard = pending
    ? 'NOT EXISTS (SELECT 1 FROM music_source_data WHERE id=?)'
    : 'EXISTS (SELECT 1 FROM music_source_data WHERE id=? AND script=? AND login IS NULL)'
  const catalogArgs = pending ? [keys[2]] : [keys[2], state.original[2]]
  try {
    const change = await c.env.DB.prepare(
      `WITH allowed AS MATERIALIZED (
         SELECT 1 WHERE EXISTS (SELECT 1 FROM music_source_data WHERE id=? AND script=? AND login IS NULL)
         AND EXISTS (SELECT 1 FROM music_source_data WHERE id=? AND script=? AND login IS NULL)
         AND ${catalogGuard}
       ) INSERT INTO music_source_data (id,script,login)
       SELECT ?, ?, NULL FROM allowed UNION ALL SELECT ?, ?, NULL FROM allowed WHERE 1
       ON CONFLICT(id) DO UPDATE SET script=excluded.script WHERE music_source_data.login IS NULL`,
    ).bind(keys[0], state.original[0], keys[1], state.original[1], ...catalogArgs,
      keys[0], JSON.stringify(source), keys[2], catalogEnvelope).run()
    if (change.meta.changes !== 2) return c.json({ error: '请刷新音源列表再试' }, 409)
  } catch { return c.json({ error: '关联失败，原有数据未覆盖' }, 409) }
  return c.json({ source })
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
      body.confirm !== true || !validHash(body.scriptHash) ||
      (body.catalogHash !== null && !validHash(body.catalogHash)))
    return c.json({ error: '需要确认完全匹配的音源版本' }, 400)
  const state = await loadState(c.env.DB, id, body.scriptHash, body.catalogHash)
  if (!state) return c.json({ error: '音源不可用或版本已变更' }, 404)
  const keys = storageKeys(id)
  const paired = body.catalogHash !== null
  const count = paired ? 3 : 2
  const term = paired ? ' OR (id=? AND script=?)' : ''
  const guard = paired ? '' : 'AND NOT EXISTS (SELECT 1 FROM music_source_data WHERE id=?)'
  const args = [keys[0], state.original[0], keys[1], state.original[1],
    ...(paired ? [keys[2], state.original[2]] : [keys[2]])]
  // No dangling or unknown catalog row may be deleted or silently adopted.
  const change = await c.env.DB.prepare(
    `WITH matched AS MATERIALIZED (
       SELECT id FROM music_source_data WHERE login IS NULL AND
       ((id=? AND script=?) OR (id=? AND script=?)${term}) ${guard}
     ) DELETE FROM music_source_data WHERE id IN (SELECT id FROM matched)
       AND (SELECT COUNT(*) FROM matched)=${count}`,
  ).bind(...args).run()
  if (change.meta.changes !== count) return c.json({ error: '请刷新音源列表再试' }, 409)
  return c.json({ ok: true })
})

export default lx
