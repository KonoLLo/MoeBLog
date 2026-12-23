import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { getPublicSiteConfig } from '../../lib/site'
import { requireAdmin } from '../../lib/auth'
import { cached, invalidatePrefix } from '../../lib/cache'
import { fetchAniList, fetchBangumi, proxyBangumiCover, SCHEDULE_SOURCES } from './schedule'

const extra = new Hono<{ Bindings: Bindings }>()

/* ---------- 番剧时刻表 ---------- */
// 番剧数据变化慢，KV 缓存 6 小时，一个数据源一天只回源几次
extra.get('/schedule', async (c) => {
  const source = c.req.query('source') === 'anilist' ? 'anilist' : 'bangumi'

  // 图片代理和 Bangumi 接口都来自后台站点设置，默认留空：
  // 图片直连原地址，接口直连官方 api.bgm.tv。
  const cfg = c.get('publicConfig') ?? (await getPublicSiteConfig(c.env))
  const proxy = (cfg.image_proxy ?? '').trim().replace(/\/+$/, '')
  const apiBase = (cfg.bangumi_api ?? '').trim().replace(/\/+$/, '')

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

    c.header('Cache-Control', 'public, max-age=300')
    return c.json({ source, days: out, sources: SCHEDULE_SOURCES })
  } catch (e) {
    const msg = e instanceof Error ? e.message : '拉取失败'
    return c.json({ error: msg.slice(0, 120), sources: SCHEDULE_SOURCES }, 502)
  }
})

/* ---------- 相册 ---------- */
extra.get('/albums', async (c) => {
  const name = (c.req.query('name') ?? '').trim().slice(0, 24)
  const before = Math.max(0, Math.trunc(Number(c.req.query('before'))) || 0)
  const cacheKey = `albums:v3:${before}:${name ? 'n:' + encodeURIComponent(name) : '*'}`
  const data = await cached(
    c.env,
    cacheKey,
    300,
    async () => {
      const where = 'WHERE 1=1' + (name ? ' AND a.name = ?' : '') + (before ? ' AND a.id < ?' : '')
      const binds = [...(name ? [name] : []), ...(before ? [before] : [])]

      const [images, names] = await c.env.DB.batch([
        c.env.DB.prepare(
          `SELECT a.id, a.name, i.url, i.thumb_url, i.mime, i.size, a.created_at
           FROM albums a JOIN images i ON i.id = a.image_id
           ${where} ORDER BY a.id DESC LIMIT 121`,
        ).bind(...binds),
        c.env.DB.prepare('SELECT a.name, COUNT(*) AS n FROM albums a JOIN images i ON i.id=a.image_id GROUP BY a.name ORDER BY n DESC'),
      ])
      return { images: images.results.slice(0,120), more: images.results.length > 120, folders: names.results ?? [] }
    },
    { shouldCache: (value) => !before && (!name || value.images.length > 0) },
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

/** 后台相册摘要，默认不加载所有图片；指定相册后按稳定条目 ID 翻页。 */
admin.get('/albums', async (c) => {
  const name=(c.req.query('name')??'').trim().slice(0,24)
  const before=Number(c.req.query('before')??0)
  if(!Number.isSafeInteger(before)||before<0||(!name&&before))return c.json({error:'分页游标无效'},400)
  if(name){
    const page=c.env.DB.prepare(`SELECT a.id,a.name,a.image_id,i.url,i.thumb_url,i.mime,i.backend,a.created_at
      FROM albums a LEFT JOIN images i ON i.id=a.image_id
      WHERE a.name=? ${before?'AND a.id < ?':''} ORDER BY a.id DESC LIMIT 25`)
    const {results}=await (before?page.bind(name,before):page.bind(name)).all<{id:number}>()
    const items=results.slice(0,24)
    return c.json({items,next:results.length>24?items.at(-1)!.id:null})
  }
  const {results}=await c.env.DB.prepare(`WITH groups AS (
      SELECT a.name,COUNT(*) AS n,MAX(CASE WHEN i.id IS NOT NULL THEN a.id END) AS cover_id
      FROM albums a LEFT JOIN images i ON i.id=a.image_id GROUP BY a.name
    ) SELECT g.name,g.n,i.url AS cover,i.thumb_url AS thumb_url FROM groups g
      LEFT JOIN albums a ON a.id=g.cover_id LEFT JOIN images i ON i.id=a.image_id ORDER BY g.name`).all()
  return c.json({folders:results??[]})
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
