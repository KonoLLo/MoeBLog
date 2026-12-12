import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { requireAdmin } from '../../lib/auth'
import { searchSite, type SiteRow } from './sites'

const SITE_COLUMNS = 'id, name, api_url, protocol, enabled, timeout_ms, last_checked_at, last_latency_ms'

function readSite(body: Record<string, unknown>) {
  const name = String(body.name ?? '').trim().slice(0, 40)
  const apiUrl = String(body.apiUrl ?? '').trim()
  const protocol = body.protocol === 'xml' ? 'xml' : 'json'
  const enabled = body.enabled === false || body.enabled === 0 ? 0 : 1
  const timeoutMs = Math.min(10000, Math.max(1000, Math.trunc(Number(body.timeoutMs) || 3000)))

  let ok = false
  try {
    const u = new URL(apiUrl)
    ok = u.protocol === 'http:' || u.protocol === 'https:'
  } catch {}
  return { name, apiUrl, protocol, enabled, timeoutMs, ok }
}

export function adminRoutes() {
  const admin = new Hono<{ Bindings: Bindings }>()
  admin.use('*', requireAdmin())

  admin.get('/sites', async (c) => {
    const { results } = await c.env.DB.prepare(`SELECT ${SITE_COLUMNS} FROM video_sites ORDER BY id`).all()
    return c.json({ sites: results ?? [] })
  })

  admin.post('/sites', async (c) => {
    let body: Record<string, unknown>
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: '请求格式错误' }, 400)
    }

    const v = readSite(body)
    if (!v.name) return c.json({ error: '名称不能为空' }, 400)
    if (!v.ok) return c.json({ error: '接口地址必须是 http/https 完整地址' }, 400)

    const res = await c.env.DB.prepare(
      'INSERT INTO video_sites (name, api_url, protocol, enabled, timeout_ms, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
      .bind(v.name, v.apiUrl, v.protocol, v.enabled, v.timeoutMs, Math.floor(Date.now() / 1000))
      .run()

    return c.json({ ok: true, id: res.meta.last_row_id }, 201)
  })

  admin.put('/sites/:id', async (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)

    let body: Record<string, unknown>
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: '请求格式错误' }, 400)
    }

    const v = readSite(body)
    if (!v.name) return c.json({ error: '名称不能为空' }, 400)
    if (!v.ok) return c.json({ error: '接口地址必须是 http/https 完整地址' }, 400)

    const res = await c.env.DB.prepare(
      'UPDATE video_sites SET name = ?, api_url = ?, protocol = ?, enabled = ?, timeout_ms = ? WHERE id = ?',
    )
      .bind(v.name, v.apiUrl, v.protocol, v.enabled, v.timeoutMs, id)
      .run()

    if (!res.meta.changes) return c.json({ error: '采集站不存在' }, 404)
    return c.json({ ok: true })
  })

  admin.delete('/sites/:id', async (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
    const res = await c.env.DB.prepare('DELETE FROM video_sites WHERE id = ?').bind(id).run()
    if (!res.meta.changes) return c.json({ error: '采集站不存在' }, 404)
    return c.json({ ok: true })
  })

  /** 健康检查：用固定关键词搜一次，记录延迟 */
  admin.post('/sites/:id/check', async (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)

    const site = await c.env.DB.prepare(`SELECT ${SITE_COLUMNS} FROM video_sites WHERE id = ?`)
      .bind(id)
      .first<SiteRow>()
    if (!site) return c.json({ error: '采集站不存在' }, 404)

    const started = Date.now()
    let ok = false
    let error = ''
    let count = 0
    try {
      const items = await searchSite(site, '测试')
      ok = true
      count = items.length
    } catch (e) {
      error = (e instanceof Error ? e.message : String(e)).slice(0, 80)
    }
    const latency = Date.now() - started

    await c.env.DB.prepare('UPDATE video_sites SET last_checked_at = ?, last_latency_ms = ? WHERE id = ?')
      .bind(Math.floor(Date.now() / 1000), ok ? latency : null, id)
      .run()

    return c.json({ ok, count, latency, error })
  })

  /** 代理域名白名单。配了规则后，代理只放行这些域名。 */
  admin.get('/rules', async (c) => {
    const { results } = await c.env.DB.prepare('SELECT id, domain, referer, origin, user_agent FROM proxy_rules ORDER BY id').all()
    return c.json({ rules: results ?? [] })
  })

  admin.post('/rules', async (c) => {
    let body: Record<string, unknown>
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: '请求格式错误' }, 400)
    }

    const domain = String(body.domain ?? '').trim().toLowerCase()
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return c.json({ error: '域名格式不对' }, 400)

    const referer = String(body.referer ?? '').trim() || null
    const origin = String(body.origin ?? '').trim() || null
    const userAgent = String(body.userAgent ?? '').trim() || null

    try {
      await c.env.DB.prepare('INSERT INTO proxy_rules (domain, referer, origin, user_agent) VALUES (?, ?, ?, ?)').bind(domain, referer, origin, userAgent).run()
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      if (msg.includes('UNIQUE')) return c.json({ error: '这个域名已经有规则了' }, 409)
      throw e
    }
    return c.json({ ok: true }, 201)
  })

  admin.delete('/rules/:id', async (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
    const res = await c.env.DB.prepare('DELETE FROM proxy_rules WHERE id = ?').bind(id).run()
    if (!res.meta.changes) return c.json({ error: '规则不存在' }, 404)
    return c.json({ ok: true })
  })

  return admin
}
