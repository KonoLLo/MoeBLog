import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { POST_PUBLIC_COLUMNS, shapePost, parseTags, toMatchQuery, type PostRow } from './post'
import { moderateComment } from '../ai/moderate'
import { adminRoutes } from './admin'
import { cacheJson, cached, invalidatePrefix } from '../../lib/cache'
import { SITE_DEFAULTS, getPublicSiteConfig, siteEnabled, siteInt } from '../../lib/site'

const blog = new Hono<{ Bindings: Bindings }>()
const viewBumps = new Map<string, number>()

function clampInt(raw: string | undefined, def: number, min: number, max: number): number {
  const n = Number(raw)
  if (!Number.isFinite(n)) return def
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

/** 文章列表：只返回已发布，置顶优先 */
blog.get('/posts', async (c) => {
  const page = clampInt(c.req.query('page'), 1, 1, 1000)
  const rawSize = (c.req.query('size') ?? '').trim().slice(0, 12)
  const category = c.req.query('category')?.trim().slice(0, 60)
  const cfg = await getPublicSiteConfig(c.env)
  const perPage = siteInt(cfg.posts_per_page, SITE_DEFAULTS.posts_per_page, 1, 50)
  // 现有调用方会用 size=6 / size=20 取相关文章或热门候选，兼容它们并允许配置更大的页面
  const maxSize = Math.max(perPage, 20)
  const size = clampInt(rawSize || undefined, perPage, 1, maxSize)
  const categoryKey = category ? encodeURIComponent(category) : '-'
  const cacheKey = `blog-posts:v1:${page}:${size}:${categoryKey}`

  const data = await cached(
    c.env,
    cacheKey,
    300,
    async () => {
      const offset = (page - 1) * size

      let where = "status = 'published'"
      const binds: unknown[] = []
      if (category) {
        where += ' AND category = ?'
        binds.push(category)
      }

      const countSql = `SELECT COUNT(*) AS n FROM posts WHERE ${where}`
      // content_head 只截正文开头：列表页要拿它找封面图，整篇正文没必要传
      const listSql = `SELECT ${POST_PUBLIC_COLUMNS}, substr(content, 1, 4000) AS content_head,
           (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = posts.id AND cm.approved = 1) AS comment_count
     FROM posts WHERE ${where} ORDER BY pinned DESC, created_at DESC LIMIT ? OFFSET ?`

      const [countRow, list] = await Promise.all([
        c.env.DB.prepare(countSql).bind(...binds).first<{ n: number }>(),
        c.env.DB.prepare(listSql).bind(...binds, size, offset).all<PostRow>(),
      ])

      return {
        posts: (list.results ?? []).map(shapePost),
        total: countRow?.n ?? 0,
        page,
        size,
      }
    },
    { shouldCache: (data) => data.posts.length > 0 },
  )

  c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
  return c.json(data)
})

/** 文章详情：按 slug 取，同时给浏览数 +1 */
blog.get('/posts/:slug', async (c) => {
  const rawSlug = c.req.param('slug')
  if (!rawSlug || rawSlug.length > 120) return c.json({ error: '文章不存在' }, 404)
  const slug = rawSlug
  type DetailData =
    | { missing: true }
    | {
        missing: false
        post: ReturnType<typeof shapePost> & { content: string; updatedAt: number }
      }
  const data = await cached<DetailData>(
    c.env,
    `blog-posts:detail:${slug}`,
    300,
    async () => {
      const row = await c.env.DB.prepare(
        `SELECT ${POST_PUBLIC_COLUMNS}, content, updated_at FROM posts WHERE slug = ? AND status = 'published'`,
      )
        .bind(slug)
        .first<PostRow>()
      if (!row) return { missing: true }
      return {
        missing: false,
        post: { ...shapePost(row), content: row.content, updatedAt: row.updated_at },
      }
    },
    { shouldCache: (value) => !value.missing },
  )
  if (data.missing) return c.json({ error: '文章不存在' }, 404)

  // 浏览计数按 slug 做 isolate 内节流，不阻塞响应
  const now = Date.now()
  if (now - (viewBumps.get(slug) ?? 0) >= 60_000) {
    if (viewBumps.size >= 2000) viewBumps.clear()
    viewBumps.set(slug, now)
    c.executionCtx.waitUntil(
      c.env.DB.prepare('UPDATE posts SET views = views + 1 WHERE id = ?').bind(data.post.id).run(),
    )
  }

  return c.json({ post: data.post })
})

/** 全文搜索（FTS5）。查询串逐字分词后 AND 匹配 */
blog.get('/search', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 60)
  if (!q) return c.json({ posts: [], query: '' })

  const match = toMatchQuery(q)
  if (!match) return c.json({ posts: [], query: q })

  const data = await cacheJson(
    c.executionCtx,
    `blog-posts:search:${encodeURIComponent(q)}`,
    300,
    async () => {
      const { results } = await c.env.DB.prepare(
        `SELECT p.${POST_PUBLIC_COLUMNS.split(', ').join(', p.')}, substr(p.content, 1, 4000) AS content_head
         FROM posts_fts f
         JOIN posts p ON p.id = f.post_id
         WHERE posts_fts MATCH ? AND p.status = 'published'
         ORDER BY rank
         LIMIT 20`,
      )
        .bind(match)
        .all<PostRow>()

      return { posts: (results ?? []).map(shapePost), query: q }
    },
    { shouldCache: (value) => value.posts.length > 0 },
  )

  return c.json(data)
})

/** 分类、标签和站点统计。走 KV 缓存 5 分钟，文章变更时由后台清掉 */
blog.get('/meta', async (c) => {
  const data = await cached(c.env, 'blog-meta', 300, async () => {
  const [cats, tagRows, stats] = await Promise.all([
    c.env.DB.prepare(
      "SELECT category, COUNT(*) AS n FROM posts WHERE status = 'published' AND category IS NOT NULL GROUP BY category ORDER BY n DESC",
    ).all<{ category: string; n: number }>(),
    c.env.DB.prepare("SELECT tags FROM posts WHERE status = 'published' AND tags IS NOT NULL").all<{ tags: string }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS posts, COALESCE(SUM(length(content)), 0) AS chars,
              MAX(created_at) AS last, MIN(created_at) AS first
       FROM posts WHERE status = 'published'`,
    ).first<{ posts: number; chars: number; last: number | null; first: number | null }>(),
  ])

  const counts = new Map<string, number>()
  for (const r of tagRows.results ?? []) {
    for (const t of parseTags(r.tags)) counts.set(t, (counts.get(t) ?? 0) + 1)
  }

  return {
    categories: cats.results ?? [],
    tags: [...counts.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n),
    stats: {
      posts: stats?.posts ?? 0,
      chars: stats?.chars ?? 0,
      lastActive: stats?.last ?? null,
      since: stats?.first ?? null,
    },
  }
  })
  return c.json(data)
})

/** 评论列表：只返回已通过审核的 */
blog.get('/posts/:slug/comments', async (c) => {
  const slug = c.req.param('slug')
  type CommentData =
    | { missing: true }
    | { missing: false; comments: { id: number; author: string; content: string; created_at: number }[] }
  // 前缀沿用 blog-posts:，后台改文章/审核评论时现有 invalidatePrefix 会顺带清掉评论缓存
  const data = await cached<CommentData>(c.env, `blog-posts:comments:${slug}`, 300, async () => {
    const post = await c.env.DB.prepare('SELECT id FROM posts WHERE slug = ? AND status = ?')
      .bind(slug, 'published')
      .first<{ id: number }>()
    if (!post) return { missing: true }
    const { results } = await c.env.DB.prepare(
      'SELECT id, author, content, created_at FROM comments WHERE post_id = ? AND approved = 1 ORDER BY created_at DESC LIMIT 50',
    )
      .bind(post.id)
      .all<{ id: number; author: string; content: string; created_at: number }>()
    return { missing: false, comments: results ?? [] }
  }, { shouldCache: (value) => !value.missing })
  if (data.missing) return c.json({ error: '文章不存在' }, 404)
  const cfg = await getPublicSiteConfig(c.env)
  if (!siteEnabled(cfg.comments_enabled, true)) return c.json({ comments: [] })

  return c.json({ comments: data.comments })
})

/** 发表评论：由 AI 预判，疑似垃圾进待审队列 */
blog.post('/posts/:slug/comments', async (c) => {
  const slug = c.req.param('slug')
  const post = await c.env.DB.prepare('SELECT id FROM posts WHERE slug = ? AND status = ?')
    .bind(slug, 'published')
    .first<{ id: number }>()
  if (!post) return c.json({ error: '文章不存在' }, 404)

  const cfg = await getPublicSiteConfig(c.env)
  if (!siteEnabled(cfg.comments_enabled, true)) return c.json({ error: '评论已关闭' }, 403)
  const maxAuthor = siteInt(cfg.comment_author_max_length, SITE_DEFAULTS.comment_author_max_length, 1, 50)
  const maxContent = siteInt(cfg.comment_max_length, SITE_DEFAULTS.comment_max_length, 1, 5000)

  let body: { author?: unknown; content?: unknown }
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  const rawAuthor = String(body.author ?? '').trim()
  const content = String(body.content ?? '').trim()
  if (!content) return c.json({ error: '评论内容不能为空' }, 400)
  if (rawAuthor.length > maxAuthor) return c.json({ error: `昵称最多 ${maxAuthor} 个字` }, 400)
  if (content.length > maxContent) return c.json({ error: `评论最多 ${maxContent} 个字` }, 400)
  const author = rawAuthor || '匿名'

  const mod = await moderateComment(c.env, author, content)

  await c.env.DB.prepare(
    'INSERT INTO comments (post_id, author, content, ai_verdict, approved, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(post.id, author, content, mod.verdict, mod.suspicious ? 0 : 1, Math.floor(Date.now() / 1000))
    .run()
  if (!mod.suspicious) await invalidatePrefix(c.env, 'blog-posts:')

  return c.json(
    { ok: true, pending: mod.suspicious, message: mod.suspicious ? '已提交，等待审核' : '评论已发布' },
    201,
  )
})

blog.route('/admin', adminRoutes())

export default blog
