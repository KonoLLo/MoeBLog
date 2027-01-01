import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { requireAdmin } from '../../lib/auth'
import { makeExcerpt, makeSlug, normalizeTags, POST_COVER_FALLBACK, randomSlugSuffix, segment, shapePost, type PostRow } from './post'
import { autoGenerate } from '../ai/content'
import { invalidateAiConfig } from '../ai/gemini'
import { blogRevisionUpdate, clearCaches, invalidate, invalidatePrefix } from '../../lib/cache'
import { homeCardStyle, siteFont } from '../../../shared/appearance'
import { PUBLIC_SITE_CONFIG_KEYS, RETIRED_SITE_CONFIG_KEYS, readSiteConfig, sanitizeLive2dModelValue, sanitizeCoverAlbumName } from '../../lib/site'
import { isMetingConfigKey, sanitizeMetingValue } from '../../../shared/media/metingConfig'

const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,63}$/

const REDACTED_CONFIG_KEYS = new Set([
  'admin_password_hash',
  'session_epoch',
  '_schema_version',
  '_blog_revision',
  '_video_tmdb',
  'session_secret',
  'stream_secret',
  'gemini_key',
  'img_webdav_pass',
  'img_tg_token',
  'openlist_token',
  'openlist_pass',
])

const BLOCKED_CONFIG_KEYS = new Set(
  [...REDACTED_CONFIG_KEYS].filter((key) => key !== 'gemini_key').concat(RETIRED_SITE_CONFIG_KEYS),
)

const PUBLIC_CONFIG_KEYS = new Set<string>(PUBLIC_SITE_CONFIG_KEYS as readonly string[])

async function invalidateForConfigKeys(env: Bindings, keys: string[]): Promise<void> {
  let site = false
  let cover = false
  let extra = false
  let img = false
  let ai = false
  let postsList = false
  let rss = false

  for (const key of keys) {
    if (PUBLIC_CONFIG_KEYS.has(key)) site = true
    if (key === 'cover_urls' || key === 'cover_album') {
      site = true
      cover = true
    }
    if (key === 'image_proxy' || key === 'bangumi_api') extra = true
    if (key.startsWith('img_')) img = true
    if (key === 'gemini_key' || key === 'gemini_base' || key === 'ai_model' || key === 'ai_daily_limit' || key.startsWith('ai_limit_')) {
      ai = true
    }
    if (key === 'posts_per_page') postsList = true
    if (['site_name', 'site_slogan', 'site_url', 'rss_enabled', 'rss_limit'].includes(key)) rss = true
  }

  if (ai) invalidateAiConfig()
  const tasks: Promise<unknown>[] = []
  if (site) tasks.push(invalidate(env, 'site-config'))
  if (cover) tasks.push(invalidate(env, 'cover-urls'))
  if (extra) {
    tasks.push(invalidatePrefix(env, 'anime-schedule-'))
  }
  if (img) tasks.push(invalidate(env, 'img-config'))
  // 列表和 RSS 共用一个 D1 版本号，一次配置保存只更新一次。
  if (postsList || rss) tasks.push(invalidatePrefix(env, 'blog-posts:'))
  await Promise.all(tasks)
}

interface PostInput {
  title?: unknown
  content?: unknown
  category?: unknown
  tags?: unknown
  status?: unknown
  pinned?: unknown
  slug?: unknown
  excerpt?: unknown
  cover?: unknown
}

/** 封面只接受站内路径或 http(s) 地址，其他一律当没填 */
function readCover(raw: unknown): string | null {
  const s = String(raw ?? '').trim().slice(0, 500)
  return /^(https?:\/\/|\/)/i.test(s) ? s : null
}

function readInput(body: PostInput) {
  const title = String(body.title ?? '').trim().slice(0, 160)
  const content = String(body.content ?? '').slice(0, 200_000)
  const category = String(body.category ?? '').trim().slice(0, 24) || null
  const tags = normalizeTags(body.tags)
  const status = body.status === 'published' ? 'published' : 'draft'
  const pinned = body.pinned === true || body.pinned === 1 ? 1 : 0
  const excerpt = String(body.excerpt ?? '').trim().slice(0, 300) || makeExcerpt(content)
  const slug = String(body.slug ?? '').trim().toLowerCase()
  const cover = readCover(body.cover)
  return { title, content, category, tags, status, pinned, excerpt, slug, cover }
}

export function adminRoutes() {
  const admin = new Hono<{ Bindings: Bindings }>()
  admin.use('*', requireAdmin())

  admin.get('/posts', async (c) => {
    const status = c.req.query('status')
    const where = status === 'draft' || status === 'published' ? 'WHERE status = ?' : ''
    const binds = where ? [status] : []

    const size = Math.max(1, Math.min(100, Number(c.req.query('size')) || 100)) | 0
    const page = Math.max(1, Math.min(100000, Number(c.req.query('page')) || 1)) | 0
    // 首次打开后台时顺带取待审数，翻页时不需要再查。
    const pendingSql = c.req.query('includePending') === '1'
      ? ', (SELECT COUNT(*) FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.approved = 0) AS pendingTotal'
      : ''
    // 工作台与文章管理共用未筛选的第一页，其他页不需要预览图。
    const preview = page === 1 && !where ? `, ${POST_COVER_FALLBACK}` : ''
    const [list, count] = await c.env.DB.batch([
      c.env.DB.prepare(
      `SELECT id, slug, title, excerpt, category, tags, status, pinned, views, cover, created_at, updated_at${preview}
       FROM posts ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      ).bind(...binds, size, (page - 1) * size),
      // 单独的标量子查询可保留 SQLite 对无筛选 COUNT(*) 的快速计数。
      c.env.DB.prepare(`SELECT (SELECT COUNT(*) FROM posts ${where}) AS total${pendingSql}`).bind(...binds),
    ])

    const { total, pendingTotal } = count.results[0] as { total: number; pendingTotal?: number }
    return c.json({
      posts: ((list.results ?? []) as unknown as PostRow[]).map((r) => ({ ...shapePost(r), status: r.status, updatedAt: r.updated_at })),
      page, size, total, pendingTotal,
    })
  })

  admin.get('/posts/:id', async (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)

    const row = await c.env.DB.prepare('SELECT * FROM posts WHERE id = ?').bind(id).first<PostRow>()
    if (!row) return c.json({ error: '文章不存在' }, 404)

    return c.json({ post: { ...shapePost(row), content: row.content, status: row.status, updatedAt: row.updated_at } })
  })

  admin.post('/posts', async (c) => {
    let body: PostInput
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: '请求格式错误' }, 400)
    }

    const v = readInput(body)
    if (!v.title) return c.json({ error: '标题不能为空' }, 400)
    if (!v.content.trim()) return c.json({ error: '正文不能为空' }, 400)
    if (v.slug && !SLUG_RE.test(v.slug)) {
      return c.json({ error: '自定义链接只能用小写字母、数字和连字符，3–64 位' }, 400)
    }

    const now = Math.floor(Date.now() / 1000)
    const slug = v.slug || makeSlug(new Date(), randomSlugSuffix())

    let created: { id: number } | undefined
    try {
      const [, , rows] = await c.env.DB.batch([c.env.DB.prepare(
        `INSERT INTO posts (slug, title, content, excerpt, category, tags, status, pinned, cover, views, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
        .bind(slug, v.title, v.content, v.excerpt, v.category, JSON.stringify(v.tags), v.status, v.pinned, v.cover, now, now),
        c.env.DB.prepare('INSERT INTO posts_fts (post_id, title_seg, content_seg) SELECT id, ?, ? FROM posts WHERE slug = ?').bind(segment(v.title), segment(v.content), slug),
        c.env.DB.prepare('SELECT id FROM posts WHERE slug = ?').bind(slug),
        blogRevisionUpdate(c.env),
      ])
      created = rows.results[0] as { id: number } | undefined
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      if (msg.includes('UNIQUE')) return c.json({ error: '这个链接已被占用' }, 409)
      throw e
    }

    if (created) {
      await invalidate(c.env, 'blog-meta:v2')
      // 发布时自动生成摘要，不阻塞响应；只在该文章还没有摘要时写
      if (v.status === 'published') {
        c.executionCtx.waitUntil(autoGenerate(c.env, created.id, v.title, v.content))
      }
    }

    return c.json({ ok: true, id: created?.id, slug }, 201)
  })

  admin.put('/posts/:id', async (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)

    let body: PostInput
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: '请求格式错误' }, 400)
    }

    const v = readInput(body)
    if (!v.title) return c.json({ error: '标题不能为空' }, 400)
    if (!v.content.trim()) return c.json({ error: '正文不能为空' }, 400)
    if (v.slug && !SLUG_RE.test(v.slug)) {
      return c.json({ error: '自定义链接只能用小写字母、数字和连字符，3–64 位' }, 400)
    }

    const now = Math.floor(Date.now() / 1000)
    const resetAi = ['ai_summary', 'ai_seo', 'ai_generated_at']
      .map(key => `${key} = CASE WHEN title <> ? OR content <> ? THEN NULL ELSE ${key} END`).join(', ')
    const sql = v.slug
      ? `UPDATE posts SET ${resetAi}, slug = ?, title = ?, content = ?, excerpt = ?, category = ?, tags = ?, status = ?, pinned = ?, cover = ?, updated_at = ? WHERE id = ?`
      : `UPDATE posts SET ${resetAi}, title = ?, content = ?, excerpt = ?, category = ?, tags = ?, status = ?, pinned = ?, cover = ?, updated_at = ? WHERE id = ?`
    const binds = v.slug
      ? [v.slug, v.title, v.content, v.excerpt, v.category, JSON.stringify(v.tags), v.status, v.pinned, v.cover, now, id]
      : [v.title, v.content, v.excerpt, v.category, JSON.stringify(v.tags), v.status, v.pinned, v.cover, now, id]

    try {
      const [res] = await c.env.DB.batch([
        c.env.DB.prepare(sql).bind(v.title, v.content, v.title, v.content, v.title, v.content, ...binds),
        c.env.DB.prepare('DELETE FROM posts_fts WHERE post_id = ?').bind(id),
        c.env.DB.prepare('INSERT INTO posts_fts (post_id, title_seg, content_seg) SELECT id, ?, ? FROM posts WHERE id = ?').bind(segment(v.title), segment(v.content), id),
        blogRevisionUpdate(c.env),
      ])
      if (!res.meta.changes) return c.json({ error: '文章不存在' }, 404)
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      if (msg.includes('UNIQUE')) return c.json({ error: '这个链接已被占用' }, 409)
      throw e
    }

    await invalidate(c.env, 'blog-meta:v2')
    if (v.status === 'published') {
      c.executionCtx.waitUntil(autoGenerate(c.env, id, v.title, v.content))
    }
    return c.json({ ok: true })
  })

  admin.delete('/posts/:id', async (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)

    // 评论表和全文索引都没有外键级联，手动清一次
    const [, , res] = await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM comments WHERE post_id = ?').bind(id),
      c.env.DB.prepare('DELETE FROM posts_fts WHERE post_id = ?').bind(id),
      c.env.DB.prepare('DELETE FROM posts WHERE id = ?').bind(id),
      blogRevisionUpdate(c.env),
    ])
    await invalidate(c.env, 'blog-meta:v2')
    if (!res.meta.changes) return c.json({ error: '文章不存在' }, 404)
    return c.json({ ok: true })
  })

  admin.get('/comments', async (c) => {
    const onlyPending = c.req.query('pending') === '1'
    const where = onlyPending ? 'WHERE c.approved = 0' : ''
    const size = Math.max(1, Math.min(100, Number(c.req.query('size')) || 100)) | 0
    const page = Math.max(1, Math.min(100000, Number(c.req.query('page')) || 1)) | 0
    const [list, count] = await c.env.DB.batch([
      c.env.DB.prepare(
      `SELECT c.id, c.author, c.content, c.ai_verdict, c.approved, c.created_at, p.title AS post_title, p.slug AS post_slug
       FROM comments c JOIN posts p ON p.id = c.post_id
       ${where} ORDER BY c.created_at DESC, c.id DESC LIMIT ? OFFSET ?`,
      ).bind(size, (page - 1) * size),
      c.env.DB.prepare(`SELECT COUNT(*) AS total${onlyPending ? '' : ', COUNT(*) FILTER (WHERE c.approved = 0) AS pendingTotal'}
        FROM comments c JOIN posts p ON p.id = c.post_id ${where}`),
    ])
    const { total, pendingTotal = total } = count.results[0] as { total: number; pendingTotal?: number }
    return c.json({ comments: list.results ?? [], page, size, total, pendingTotal })
  })

  admin.put('/comments/:id', async (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
    const [res] = await c.env.DB.batch([c.env.DB.prepare('UPDATE comments SET approved = 1 WHERE id = ?').bind(id), blogRevisionUpdate(c.env)])
    if (!res.meta.changes) return c.json({ error: '评论不存在' }, 404)
    return c.json({ ok: true })
  })

  admin.delete('/comments/:id', async (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id)) return c.json({ error: 'ID 无效' }, 400)
    const [res] = await c.env.DB.batch([c.env.DB.prepare('DELETE FROM comments WHERE id = ?').bind(id), blogRevisionUpdate(c.env)])
    if (!res.meta.changes) return c.json({ error: '评论不存在' }, 404)
    return c.json({ ok: true })
  })

  /** 后台音乐设置读取主库，避免公开 KV 的旧配置覆盖刚保存的表单。 */
  admin.get('/config/music', async (c) => {
    const keys = ['music_autoplay', 'music_play_mode', 'music_volume',
      'music_api', 'music_server', 'music_type', 'music_id']
    const stored = await readSiteConfig(c.env.DB, keys)
    const config: Record<string, string> = {}
    for (const key of keys) {
      if (!Object.hasOwn(stored, key)) continue
      config[key] = isMetingConfigKey(key) ? sanitizeMetingValue(key, stored[key]) ?? '' : stored[key]
    }
    c.header('Cache-Control', 'no-store')
    return c.json(config)
  })

  /** 站点配置读写：音乐、看板娘、随机图源、AI 上限都走这里 */
  admin.get('/config', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT key, value FROM site_config WHERE key <> 'live2d_base' AND key <> '_video_tmdb'
       AND key NOT IN (${RETIRED_SITE_CONFIG_KEYS.map(() => '?').join(',')}) ORDER BY key`,
    ).bind(...RETIRED_SITE_CONFIG_KEYS).all<{ key: string; value: string }>()
    const config = (results ?? []).map((row) =>
      REDACTED_CONFIG_KEYS.has(row.key)
        ? { ...row, value: row.value ? '********' : '' }
        : isMetingConfigKey(row.key)
          ? { ...row, value: sanitizeMetingValue(row.key, row.value) ?? '' }
          : row,
    )
    return c.json({ config })
  })

  /**
   * 批量写配置。前端逐键 PUT 时，22 个键就是 22 次串行往返、每次都带一次 KV invalidate，
   * 中国大陆到 Cloudflare 单往返几百毫秒，点一次保存要等十几秒——这里一次 D1 batch 解决。
   */
  admin.put('/config', async (c) => {
    let body: { values?: Record<string, unknown> }
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: '请求格式错误' }, 400)
    }

    const entries = Object.entries(body.values ?? {}).filter(([k]) => k !== 'live2d_base')
    if (!entries.length) return c.json({ ok: true, count: 0 })
    if (entries.length > 120) return c.json({ error: '单次最多 120 项' }, 400)

    const bad = entries.find(([k]) => !/^[a-z0-9_]{2,40}$/.test(k))
    if (bad) return c.json({ error: '键名不合法：' + bad[0] }, 400)
    const blocked = entries.find(([k]) => BLOCKED_CONFIG_KEYS.has(k))
    if (blocked) return c.json({ error: '不允许通过此接口修改配置项：' + blocked[0] }, 400)
    if (entries.some(([key, value]) => key === 'home_card_style' && value !== homeCardStyle(value)))
      return c.json({ error: '请选择有效的首页卡片风格' }, 400)
    if (entries.some(([key, value]) => key === 'site_font' && value !== siteFont(value)))
      return c.json({ error: '请选择有效的站点字体' }, 400)
    if (entries.some(([key, value]) => isMetingConfigKey(key) && sanitizeMetingValue(key, value) === null))
      return c.json({ error: 'Meting 配置无效，仅支持已授权公开 HTTPS 地址及标准参数' }, 400)

    if(entries.some(([key,value])=>key==='cover_album'&&sanitizeCoverAlbumName(value)===null))return c.json({error:'相册名称不合法'},400)
    const now = Math.floor(Date.now() / 1000)
    const stmts = entries.map(([k, v]) => {
      let value = typeof v === 'string' ? v.slice(0, 20_000) : JSON.stringify(v ?? '')
      if (k === 'live2d_model') value = sanitizeLive2dModelValue(value)
      if (k === 'cover_album') value = sanitizeCoverAlbumName(v)!
      if (isMetingConfigKey(k)) value = sanitizeMetingValue(k, v)!
      return c.env.DB.prepare(
        `INSERT INTO site_config (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ).bind(k, value, now)
    })

    await c.env.DB.batch(stmts)
    await invalidateForConfigKeys(c.env, entries.map(([k]) => k))
    return c.json({ ok: true, count: entries.length })
  })

  admin.post('/cache/clear', async (c) => {
    const cleared = await clearCaches(c.env)
    return c.json({ ok: true, cleared })
  })

  admin.put('/config/:key', async (c) => {
    const key = c.req.param('key')
    if (key === 'live2d_base') return c.json({ ok: true })
    if (!/^[a-z0-9_]{2,40}$/.test(key)) return c.json({ error: '键名不合法' }, 400)
    if (BLOCKED_CONFIG_KEYS.has(key)) return c.json({ error: '不允许修改该配置项' }, 400)

    let body: { value?: unknown }
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: '请求格式错误' }, 400)
    }

    let value =
      typeof body.value === 'string' ? body.value.slice(0, 20_000) : JSON.stringify(body.value ?? '')
    if (key === 'live2d_model') value = sanitizeLive2dModelValue(value)
    if(key==='cover_album'){const safe=sanitizeCoverAlbumName(body.value);if(safe===null)return c.json({error:'相册名称不合法'},400);value=safe}
    if (isMetingConfigKey(key)) {
      const safe = sanitizeMetingValue(key, body.value)
      if (safe === null) return c.json({ error: 'Meting 配置无效，仅支持已授权公开 HTTPS 地址及标准参数' }, 400)
      value = safe
    }

    await c.env.DB.prepare(
      `INSERT INTO site_config (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
      .bind(key, value, Math.floor(Date.now() / 1000))
      .run()

    await invalidateForConfigKeys(c.env, [key])
    return c.json({ ok: true })
  })

  return admin
}
