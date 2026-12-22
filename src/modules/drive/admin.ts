import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { requireAdmin } from '../../lib/auth'
import { invalidate } from '../../lib/cache'
import { listDir, normalizePath, resolveConfig } from './openlist'

const CFG_KEYS = ['openlist_url', 'openlist_token', 'openlist_user', 'openlist_pass', 'openlist_public_root']

export function adminRoutes() {
  const admin = new Hono<{ Bindings: Bindings }>()
  admin.use('*', requireAdmin())

  /**
   * 读取配置。地址和用户名可以回显，令牌和密码只回「配没配」——
   * 后台页面本身就在公网上，别把凭据原文塞进响应。
   */
  admin.get('/config', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT key, value FROM site_config WHERE key IN (${CFG_KEYS.map(() => '?').join(',')})`,
    )
      .bind(...CFG_KEYS)
      .all<{ key: string; value: string }>()
    const m = new Map((results ?? []).map((r) => [r.key, (r.value ?? '').trim()]))

    const dbUrl = m.get('openlist_url') || ''
    const dbToken = m.get('openlist_token') || ''
    const envUrl = (c.env.OPENLIST_URL ?? '').trim()
    const envToken = (c.env.OPENLIST_TOKEN ?? '').trim()

    return c.json({
      url: dbUrl || envUrl,
      publicRoot: m.get('openlist_public_root') || '/',
      user: m.get('openlist_user') || '',
      tokenConfigured: !!(dbToken || envToken),
      passConfigured: !!m.get('openlist_pass'),
      urlFromEnv: !dbUrl && !!envUrl,
      tokenFromEnv: !dbToken && !!envToken,
    })
  })

  /** 保存配置。密码和令牌留空表示不改，避免误清空后连不上 */
  admin.put('/config', async (c) => {
    let body: { url?: unknown; user?: unknown; pass?: unknown; token?: unknown; publicRoot?: unknown }
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: '请求格式错误' }, 400)
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: '请求格式错误' }, 400)
    const url = String(body.url ?? '').trim().replace(/\/+$/, '')
    if (url) {
      try {
        const u = new URL(url)
        if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('协议不对')
      } catch {
        return c.json({ error: '地址必须是 http/https 完整地址' }, 400)
      }
    }

    const items: [string, string][] = []
    if (body.publicRoot !== undefined) {
      const root = normalizePath(String(body.publicRoot))
      if (!root) return c.json({ error: '公开目录路径无效' }, 400)
      items.push(['openlist_public_root', root])
    }
    if (body.url !== undefined) items.push(['openlist_url', url])
    if (body.user !== undefined) items.push(['openlist_user', String(body.user).trim().slice(0, 80)])
    if (body.pass) items.push(['openlist_pass', String(body.pass).slice(0, 200)])
    if (body.token) items.push(['openlist_token', String(body.token).trim().slice(0, 400)])

    const now = Math.floor(Date.now() / 1000)
    for (const [k, v] of items) {
      await c.env.DB.prepare(
        `INSERT INTO site_config (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
        .bind(k, v, now)
        .run()
    }

    // 兼容滚动升级中的旧版本：清理固定旧键。新版登录缓存随地址/账号/密码自动隔离。
    if (items.length) await invalidate(c.env, 'openlist-token')

    return c.json({ ok: true })
  })

  admin.post('/test', async (c) => {
    const { cfg, error } = await resolveConfig(c.env, c.env.DB)
    if (!cfg) return c.json({ ok: false, error: error || '地址或账号还没配' })

    const started = Date.now()
    try {
      const r = await listDir(cfg, cfg.root)
      return c.json({ ok: true, count: r.files.length, latency: Date.now() - started, provider: r.provider })
    } catch (e) {
      const msg = e instanceof Error ? e.message : '连不上'
      return c.json({ ok: false, error: msg.slice(0, 120) })
    }
  })

  return admin
}
