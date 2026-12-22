import { Hono, type Context } from 'hono'
import type { Bindings } from '../../lib/types'
import { POST_PUBLIC_COLUMNS, shapePost, parseTags, toMatchQuery, type PostRow } from './post'
import { moderateComment } from '../ai/moderate'
import { adminRoutes } from './admin'
import { cacheJson, cached, invalidatePrefix, type CacheOptions } from '../../lib/cache'
import { SITE_DEFAULTS, getPublicSiteConfig, siteEnabled, siteInt } from '../../lib/site'

const blog = new Hono<{ Bindings: Bindings }>()
const viewBumps = new Map<string, number>()

// 分页、正文、评论和搜索共用一个 KV 版本号，数据存边缘 Cache API。
// 原有的 blog-posts: 前缀失效会同时清掉本地条目和共享版本号。
// 先查内存再查版本，避免每次访问都消耗一次 KV 读取。
function cachedPost<T>(
  c: Context<{ Bindings: Bindings }>,
  key: string,
  ttl: number,
  load: () => Promise<T>,
  options?: CacheOptions<T>,
): Promise<T> {
  return cached(c.env, key, ttl, async () => {
    const rev = await cached(c.env, 'blog-posts:revision', 86400, async () => crypto.randomUUID())
    return cacheJson(c.executionCtx, rev + ':' + key, ttl, load, options)
  }, { ...options, memoryOnly: true })
}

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
  const cfg = c.get('publicConfig') ?? (await getPublicSiteConfig(c.env))
  const perPage = siteInt(cfg.posts_per_page, SITE_DEFAULTS.posts_per_page, 1, 50)
  // 兼容原有 size=20 调用，并允许配置更大的页面
  const maxSize = Math.max(perPage, 20)
  const size = clampInt(rawSize || undefined, perPage, 1, maxSize)
  const tag = c.req.query('tag')?.trim().slice(0, 100)
  const categoryKey = category ? encodeURIComponent(category) : '-'
  const cacheKey = `blog-posts:v1:${page}:${size}:${categoryKey}:${encodeURIComponent(tag || '')}`

  const data = await cachedPost(
    c,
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

      if (tag) {
        where += " AND EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(posts.tags) THEN posts.tags ELSE '[]' END) WHERE value = ?)"
        binds.push(tag)
      }
      const countSql = `SELECT COUNT(*) AS n FROM posts WHERE ${where}`
      // content_head 只截正文开头：列表页要拿它找封面图，整篇正文没必要传
      const listSql = `SELECT ${POST_PUBLIC_COLUMNS}, substr(content, 1, 4000) AS content_head,
           (SELECT COUNT(*) FROM comments cm WHERE cm.post_id = posts.id AND cm.approved = 1) AS comment_count
     FROM posts WHERE ${where} ORDER BY pinned DESC, created_at DESC, id DESC LIMIT ? OFFSET ?`

      const [count, list] = await c.env.DB.batch([
        c.env.DB.prepare(countSql).bind(...binds),
        c.env.DB.prepare(listSql).bind(...binds, size, offset),
      ])

      return {
        posts: (list.results as PostRow[]).map(shapePost),
        total: (count.results[0] as { n: number }).n,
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
  const data = await cachedPost<DetailData>(
    c,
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

  const data = await cachedPost(
    c,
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
  const data = await cached(c.env, 'blog-meta:v2', 300, async () => {
    // 一次 D1 往返。侧栏沿用最近 20 篇（置顶优先）的口径，无需下载 20 篇摘要和封面。
    const [cats, tagRows, totals, popular] = await c.env.DB.batch<Record<string, string | number | null>>([
      c.env.DB.prepare(
        "SELECT category, COUNT(*) AS n FROM posts WHERE status = 'published' AND category IS NOT NULL GROUP BY category ORDER BY n DESC",
      ),
      c.env.DB.prepare("SELECT tags FROM posts WHERE status = 'published' AND tags IS NOT NULL"),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS posts, COALESCE(SUM(length(content)), 0) AS chars,
                MAX(created_at) AS last, MIN(created_at) AS first
         FROM posts WHERE status = 'published'`,
      ),
      c.env.DB.prepare(
        `SELECT slug, title, views FROM (
           SELECT slug, title, views, pinned, created_at FROM posts WHERE status = 'published'
           ORDER BY pinned DESC, created_at DESC LIMIT 20
         ) ORDER BY views DESC, pinned DESC, created_at DESC LIMIT 5`,
      ),
    ])
    const stats = totals.results[0]
    const counts = new Map<string, number>()
    for (const r of tagRows.results) {
      for (const t of parseTags(String(r.tags))) counts.set(t, (counts.get(t) ?? 0) + 1)
    }
    return {
      categories: cats.results,
      tags: [...counts.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n),
      hot: popular.results,
      stats: {
        posts: stats?.posts ?? 0,
        chars: stats?.chars ?? 0,
        lastActive: stats?.last ?? null,
        since: stats?.first ?? null,
      },
    }
  })
  c.header('Cache-Control', 'public, max-age=60')
  return c.json(data)
})

/** 评论列表：只返回已通过审核的 */
blog.get('/posts/:slug/comments', async (c) => {
  const slug = c.req.param('slug')
  type CommentData =
    | { missing: true }
    | { missing: false; comments: { id: number; author: string; content: string; created_at: number }[] }
  // 前缀沿用 blog-posts:，后台改文章/审核评论时现有 invalidatePrefix 会顺带清掉评论缓存
  const data = await cachedPost<CommentData>(c, `blog-posts:comments:${slug}`, 300, async () => {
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
  const cfg = c.get('publicConfig') ?? (await getPublicSiteConfig(c.env))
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

  const cfg = c.get('publicConfig') ?? (await getPublicSiteConfig(c.env))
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
