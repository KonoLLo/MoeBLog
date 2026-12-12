import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { requireAdmin } from '../../lib/auth'
import { makeFetchKey } from '../proxy/fetch'

const comic = new Hono<{ Bindings: Bindings }>()

/** 启用的书源：连脚本一起给前端，前端在 Web Worker 里执行 */
comic.get('/sources', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, name, source_key, script, image_mode FROM comic_sources WHERE enabled = 1 ORDER BY id',
  ).all()
  return c.json({ sources: results ?? [] })
})

/**
 * 申请转发密钥。书源要抓的地址可能几百个，
 * 所以一次签名覆盖「主地址 + Referer」，具体地址在转发时带查询参数。
 */
comic.post('/sign', async (c) => {
  let body: { base?: unknown; referer?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const base = String(body.base ?? '').trim()
  const referer = String(body.referer ?? '').trim()

  let ok = false
  try {
    const u = new URL(base)
    ok = u.protocol === 'http:' || u.protocol === 'https:'
  } catch {}
  if (!ok) return c.json({ error: '主地址不合法' }, 400)

  const key = await makeFetchKey(c.env, c.env.DB, base, referer)
  return c.json({ key, ttl: 3600 })
})

const admin = new Hono<{ Bindings: Bindings }>()
admin.use('*', requireAdmin())

admin.get('/sources', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, name, source_key, enabled, image_mode, length(script) AS script_size, last_checked_at, last_latency_ms FROM comic_sources ORDER BY id',
  ).all()
  return c.json({ sources: results ?? [] })
})

admin.get('/sources/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
  const row = await c.env.DB.prepare('SELECT id, name, source_key, script, enabled, image_mode FROM comic_sources WHERE id = ?')
    .bind(id)
    .first()
  if (!row) return c.json({ error: '书源不存在' }, 404)
  return c.json({ source: row })
})

/** 导入 Venera 书源脚本 */
admin.post('/sources', async (c) => {
  let body: { name?: unknown; sourceKey?: unknown; script?: unknown; imageMode?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const script = String(body.script ?? '')
  if (script.length < 20) return c.json({ error: '脚本内容不对' }, 400)
  if (script.length > 1_500_000) return c.json({ error: '脚本超过 1.5 MB' }, 413)

  const name = String(body.name ?? '').trim().slice(0, 40)
  const sourceKey = String(body.sourceKey ?? '').trim().slice(0, 40) || `src_${Date.now().toString(36)}`
  const imageMode = body.imageMode === 'proxy' ? 'proxy' : 'direct'
  if (!name) return c.json({ error: '名称不能为空' }, 400)

  try {
    const res = await c.env.DB.prepare(
      'INSERT INTO comic_sources (name, source_key, script, enabled, image_mode, created_at) VALUES (?, ?, ?, 1, ?, ?)',
    )
      .bind(name, sourceKey, script, imageMode, Math.floor(Date.now() / 1000))
      .run()
    return c.json({ ok: true, id: res.meta.last_row_id }, 201)
  } catch (e) {
    const msg = e instanceof Error ? e.message : ''
    if (msg.includes('UNIQUE')) return c.json({ error: '这个标识已经被占用' }, 409)
    throw e
  }
})

admin.put('/sources/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)

  let body: { name?: unknown; enabled?: unknown; imageMode?: unknown; script?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const cur = await c.env.DB.prepare('SELECT name, script, enabled, image_mode FROM comic_sources WHERE id = ?')
    .bind(id)
    .first<{ name: string; script: string; enabled: number; image_mode: string }>()
  if (!cur) return c.json({ error: '书源不存在' }, 404)

  const name = body.name != null ? String(body.name).trim().slice(0, 40) : cur.name
  const enabled = body.enabled != null ? (body.enabled ? 1 : 0) : cur.enabled
  const imageMode = body.imageMode === 'proxy' || body.imageMode === 'direct' ? body.imageMode : cur.image_mode
  const script = body.script != null ? String(body.script) : cur.script
  if (!name) return c.json({ error: '名称不能为空' }, 400)

  await c.env.DB.prepare('UPDATE comic_sources SET name = ?, enabled = ?, image_mode = ?, script = ? WHERE id = ?')
    .bind(name, enabled, imageMode, script, id)
    .run()

  return c.json({ ok: true })
})

admin.delete('/sources/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
  const res = await c.env.DB.prepare('DELETE FROM comic_sources WHERE id = ?').bind(id).run()
  if (!res.meta.changes) return c.json({ error: '书源不存在' }, 404)
  return c.json({ ok: true })
})

comic.route('/admin', admin)

export default comic
