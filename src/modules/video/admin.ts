import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { requireAdmin } from '../../lib/auth'
import { invalidate } from '../../lib/cache'
import { setSourceSpecial } from '../../lib/sourceLevel'
import { subscriptionRoutes } from '../subscriptions'
import { downloadIndex, message, subscriptionUrl } from '../subscriptions/download'
import { clearVideoSites } from '../subscriptions/video'
import { videoFeed } from '../subscriptions/videoFeed'
import { searchSite, type SiteRow } from './sites'
import { diagnoseVideoSources } from './diagnostics'
import { embyRoutes } from './emby'
import { installTmdbAdmin } from './trending'

const SITE_COLUMNS = 'id, name, api_url, protocol, enabled, timeout_ms, last_checked_at, last_latency_ms, is_special'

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
  admin.use('/tmdb', async (c, next) => {
    await next()
    c.header('Cache-Control', 'private, no-store')
  })
  admin.use('/emby/*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'private, no-store')
  })
  admin.use('*', requireAdmin())
  installTmdbAdmin(admin)
  admin.route('/emby', embyRoutes())
  admin.post('/diagnostics', diagnoseVideoSources)
  admin.route('/subscriptions', subscriptionRoutes('video'))

  /**
   * 代理规则整份进 KV，改完必须立刻清键，否则最长 1 小时内播放还按旧规则走。
   * 只挂在 /rules* 上：站点增删和规则无关，别为此白耗 KV 删除额度。
   */
  admin.use('/rules*', async (c, next) => {
    await next()
    if (c.req.method !== 'GET' && c.res.status < 400) await invalidate(c.env, 'proxy-rules')
  })

  /** 采集站列表也进了 KV，后台增删改站点后立刻清掉，保存马上生效。 */
  admin.use('/sites*', async (c, next) => {
    await next()
    // 健康检查只改后台检测数据，导入则在确有新增时自行清缓存。
    if (c.req.method === 'POST' && /\/sites\/(?:[^/]+\/check|import)$/.test(c.req.path)) return
    if (c.req.method !== 'GET' && c.res.status < 400) {
      await clearVideoSites(c.env)
    }
  })

  admin.get('/sites', async (c) => {
    const { results } = await c.env.DB.prepare(`SELECT ${SITE_COLUMNS} FROM video_sites ORDER BY COALESCE(sort_order, id), id`).all()
    return c.json({ sites: results ?? [] })
  })

  /** 手动调顺序：按传进来的 id 数组顺序重写 sort_order */
  admin.put('/sites/order', async (c) => {
    let body: { ids?: unknown }
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: '请求格式错误' }, 400)
    }
    const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter((n) => Number.isInteger(n)) : []
    if (!ids.length) return c.json({ error: '没有可排序的采集站' }, 400)
    if (ids.length > 100) return c.json({ error: '一次最多排 100 个' }, 400)

    await c.env.DB.batch(
      ids.map((id, i) => c.env.DB.prepare('UPDATE video_sites SET sort_order = ? WHERE id = ? AND sort_order IS NOT ?').bind(i, id, i)),
    )
    return c.json({ ok: true })
  })

  /** 批量启用 / 停用 / 删除 */
  admin.post('/sites/batch', async (c) => {
    let body: { ids?: unknown; action?: unknown }
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: '请求格式错误' }, 400)
    }
    const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter((n) => Number.isInteger(n)) : []
    const action = String(body.action ?? '')
    if (!ids.length) return c.json({ error: '没有选中任何采集站' }, 400)
    if (ids.length > 100) return c.json({ error: '一次最多操作 100 个' }, 400)
    if (!['enable', 'disable', 'delete'].includes(action)) return c.json({ error: '操作不支持' }, 400)

    const stmts = ids.map((id) =>
      action === 'delete'
        ? c.env.DB.prepare('DELETE FROM video_sites WHERE id = ?').bind(id)
        : c.env.DB.prepare('UPDATE video_sites SET enabled = ? WHERE id = ?').bind(action === 'enable' ? 1 : 0, id),
    )
    await c.env.DB.batch(stmts)
    return c.json({ ok: true, count: ids.length })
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

  /**
   * 从 TVBox 风格的配置订阅里批量导入采集站。
   * 订阅里 api_site 字段是「标识 → { name, api }」的映射，api 就是苹果 CMS 接口地址。
   */
  admin.post('/sites/import', async (c) => {
    let body: { url?: unknown }
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: '请求格式错误' }, 400)
    }

    const url = subscriptionUrl(body?.url)
    if (!url) return c.json({ error: '订阅地址必须是公开的 http/https 完整地址' }, 400)
    let list
    try {
      list = videoFeed((await downloadIndex(url)).data)
    } catch (e) {
      return c.json({ error: message(e) }, 502)
    }
    if (!list.length) return c.json({ error: '订阅应包含 api_site 或 sites 采集站列表' }, 400)

    const db = c.env.DB
    const existing = await db.prepare('SELECT api_url FROM video_sites').all<{ api_url: string }>()
    const seen = new Set(existing.results.map(row => subscriptionUrl(row.api_url)))
    const additions = []
    for (const { name, api, protocol, reason } of list) {
      if (reason || seen.has(api)) continue
      additions.push([name || new URL(api).host.slice(0, 40), api, protocol || 'json'])
      seen.add(api)
    }
    const added = additions.length
    const skipped = list.length - added
    if (added) {
      const now = Math.floor(Date.now() / 1000)
      const statements = []
      for (let i = 0; i < added; i += 50) {
        statements.push(db.prepare(
          `INSERT INTO video_sites (name, api_url, protocol, enabled, timeout_ms, created_at)
           SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), 1, 6000, ?
           FROM json_each(?)`,
        ).bind(now, JSON.stringify(additions.slice(i, i + 50))))
      }
      await db.batch(statements)
      await clearVideoSites(c.env)
    }
    return c.json({ ok: true, added, skipped, total: list.length })
  })

  admin.put('/sites/:id/special', async c => {
    const body = await c.req.json<{ special?: unknown }>().catch(() => null)
    const result = await setSourceSpecial(c.env.DB, 'video_sites', Number(c.req.param('id')), body?.special)
    if (result === 'invalid') return c.json({ error: '源 ID 或特殊标识无效' }, 400)
    if (result === 'missing') return c.json({ error: '采集站不存在' }, 404)
    return c.json({ ok: true })
  })

  admin.put('/sites/:id/timeout', async c => {
    const id = Number(c.req.param('id'))
    const body = await c.req.json<{ timeoutMs?: number }>().catch(() => null)
    const ms = body?.timeoutMs
    if (!Number.isSafeInteger(id) || id < 1) return c.json({ error: 'ID 无效' }, 400)
    if (typeof ms !== 'number' || !Number.isInteger(ms) || ms < 1000 || ms > 10000)
      return c.json({ error: '超时时间须为 1000 至 10000 毫秒' }, 400)
    const result = await c.env.DB.prepare('UPDATE video_sites SET timeout_ms = ? WHERE id = ?').bind(ms, id).run()
    if (!result.meta.changes) return c.json({ error: '采集站不存在' }, 404)
    return c.json({ ok: true })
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
