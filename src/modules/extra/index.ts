import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { requireAdmin } from '../../lib/auth'
import { cached, invalidatePrefix } from '../../lib/cache'
import {
  DEFAULT_BANGUMI_PROXY,
  fetchAniList,
  fetchBangumi,
  proxyBangumiCover,
  SCHEDULE_SOURCES,
} from './schedule'

const extra = new Hono<{ Bindings: Bindings }>()

/* ---------- 番剧时刻表 ---------- */
// 番剧数据变化慢，KV 缓存 6 小时，一个数据源一天只回源几次
extra.get('/schedule', async (c) => {
  const source = c.req.query('source') === 'anilist' ? 'anilist' : 'bangumi'

  // 封面和数据默认都走自建代理，Bangumi 在部分网络下直连不通；
  // 留空用默认代理，也可用 site_config 的 image_proxy / bangumi_api 覆盖。
  const cfg = await cached(c.env, 'extra-config-v2', 600, async () => {
    const cfgRows = await c.env.DB.prepare(
      "SELECT key, value FROM site_config WHERE key IN ('image_proxy', 'bangumi_api')",
    ).all<{ key: string; value: string }>()
    const m = new Map((cfgRows.results ?? []).map((r) => [r.key, r.value]))
    const pick = (key: string) => (m.get(key) ?? '').trim() || DEFAULT_BANGUMI_PROXY
    return {
      image_proxy: pick('image_proxy'),
      bangumi_api: pick('bangumi_api'),
    }
  })

  const proxy = cfg.image_proxy.trim().replace(/\/+$/, '') || DEFAULT_BANGUMI_PROXY
  const apiBase = cfg.bangumi_api.trim().replace(/\/+$/, '') || DEFAULT_BANGUMI_PROXY

  try {
    const days = await cached(c.env, `anime-schedule-${source}-${apiBase}`, 6 * 3600, () =>
      source === 'anilist' ? fetchAniList() : fetchBangumi(apiBase),
    )

    // 缓存里存的是原始地址，代理地址每次按当前配置拼
    const out = days.map((d) => ({
      ...d,
      items: d.items.map((it) => ({
        ...it,
        cover: proxyBangumiCover(it.cover, proxy),
      })),
    }))

    return c.json({ source, days: out, sources: SCHEDULE_SOURCES })
  } catch (e) {
    const msg = e instanceof Error ? e.message : '拉取失败'
    return c.json({ error: msg.slice(0, 120), sources: SCHEDULE_SOURCES }, 502)
  }
})

/* ---------- 相册 ---------- */
extra.get('/albums', async (c) => {
  const name = (c.req.query('name') ?? '').trim().slice(0, 24)
  const cacheKey = `albums:${name ? 'n:' + encodeURIComponent(name) : '*'}`
  const data = await cached(
    c.env,
    cacheKey,
    300,
    async () => {
      const where = name ? 'WHERE a.name = ?' : ''
      const binds = name ? [name] : []

      const { results } = await c.env.DB.prepare(
        `SELECT a.id, a.name, i.url, i.mime, i.size, a.created_at
       FROM albums a JOIN images i ON i.id = a.image_id
       ${where} ORDER BY a.created_at DESC LIMIT 120`,
      )
        .bind(...binds)
        .all()

      const names = await c.env.DB.prepare('SELECT name, COUNT(*) AS n FROM albums GROUP BY name ORDER BY n DESC').all()
      return { images: results ?? [], folders: names.results ?? [] }
    },
    { shouldCache: (value) => !name || value.images.length > 0 },
  )

  /** 相册只在后台增删，前台给 5 分钟缓存；后台读的是 /admin/albums，不受影响 */
  c.header('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600')
  return c.json(data)
})

const admin = new Hono<{ Bindings: Bindings }>()
admin.use('*', requireAdmin())
admin.use('*', async (c, next) => {
  await next()
  if (c.req.method !== 'GET' && c.res.status < 400) await invalidatePrefix(c.env, 'albums:')
})

/** 把图床里的图片加进相册 */
admin.post('/albums', async (c) => {
  let body: { name?: unknown; imageId?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const name = String(body.name ?? '').trim().slice(0, 24)
  const imageId = Number(body.imageId)
  if (!name || !Number.isInteger(imageId)) return c.json({ error: '参数不完整' }, 400)

  await c.env.DB.prepare('INSERT INTO albums (name, image_id, created_at) VALUES (?, ?, ?)').bind(name, imageId, Math.floor(Date.now() / 1000)).run()
  return c.json({ ok: true }, 201)
})

/** 后台列相册：要带条目 id，否则没法单独移除某张 */
admin.get('/albums', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.name, a.image_id, i.url, i.mime, a.created_at
     FROM albums a LEFT JOIN images i ON i.id = a.image_id
     ORDER BY a.name, a.id DESC`,
  ).all<{ id: number; name: string; image_id: number; url: string | null; mime: string | null; created_at: number }>()

  return c.json({ items: results ?? [] })
})

/** 整个相册删掉。删单条走 DELETE /albums/:id */
admin.delete('/albums', async (c) => {
  const name = (c.req.query('name') ?? '').trim().slice(0, 24)
  if (!name) return c.json({ error: '相册名不能为空' }, 400)

  const res = await c.env.DB.prepare('DELETE FROM albums WHERE name = ?').bind(name).run()
  return c.json({ ok: true, removed: res.meta?.changes ?? 0 })
})

admin.delete('/albums/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
  await c.env.DB.prepare('DELETE FROM albums WHERE id = ?').bind(id).run()
  return c.json({ ok: true })
})

extra.route('/admin', admin)

export default extra
