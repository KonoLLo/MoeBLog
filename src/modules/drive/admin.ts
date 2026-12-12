import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { requireAdmin } from '../../lib/auth'
import { listDir, resolveConfig } from './openlist'

export function adminRoutes() {
  const admin = new Hono<{ Bindings: Bindings }>()
  admin.use('*', requireAdmin())

  /**
   * 读取配置。只回显地址和「令牌是否已配置」，不回显令牌本身。
   * 令牌走 wrangler secret，不进数据库。
   */
  admin.get('/config', async (c) => {
    const row = await c.env.DB.prepare("SELECT value FROM site_config WHERE key = 'openlist_url'").first<{ value: string }>()
    return c.json({
      url: c.env.OPENLIST_URL ?? row?.value ?? '',
      tokenConfigured: !!c.env.OPENLIST_TOKEN,
      urlFromEnv: !!c.env.OPENLIST_URL,
    })
  })

  admin.put('/config', async (c) => {
    let body: { url?: unknown }
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: '请求格式错误' }, 400)
    }

    const url = String(body.url ?? '').trim().replace(/\/+$/, '')
    if (url) {
      try {
        const u = new URL(url)
        if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('协议不对')
      } catch {
        return c.json({ error: '地址必须是 http/https 完整地址' }, 400)
      }
    }

    await c.env.DB.prepare(
      `INSERT INTO site_config (key, value, updated_at) VALUES ('openlist_url', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
      .bind(url, Math.floor(Date.now() / 1000))
      .run()

    return c.json({ ok: true, note: '地址已保存。令牌请用 wrangler secret put OPENLIST_TOKEN 设置，不在后台填。' })
  })

  admin.post('/test', async (c) => {
    const cfg = await resolveConfig(c.env, c.env.DB)
    if (!cfg) return c.json({ ok: false, error: '地址或令牌还没配' })

    const started = Date.now()
    try {
      const r = await listDir(cfg, '/')
      return c.json({ ok: true, count: r.files.length, latency: Date.now() - started, provider: r.provider })
    } catch (e) {
      const msg = e instanceof Error ? e.message : '连不上'
      return c.json({ ok: false, error: msg.slice(0, 120) })
    }
  })

  return admin
}
