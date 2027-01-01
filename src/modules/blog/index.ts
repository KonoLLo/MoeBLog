import { Hono, type Context } from 'hono'
import type { Bindings } from '../../lib/types'
import { POST_COVER_FALLBACK, POST_PUBLIC_COLUMNS, shapePost, parseTags, toMatchQuery, type PostRow } from './post'
import { moderateComment } from '../ai/moderate'
import { adminRoutes } from './admin'
import { publicLinks } from './links'
import { cachedBlog, cached, invalidatePrefix, type CacheOptions } from '../../lib/cache'
import { SITE_DEFAULTS, getPublicSiteConfig, siteEnabled, siteInt } from '../../lib/site'

const blog = new Hono<{ Bindings: Bindings }>()
const viewBumps = new Map<string, number>()

// 列表、正文、评论与搜索共用 D1 版本，只把已发布的结果缓存在边缘。
function cachedPost<T>(
  c: Context<{ Bindings: Bindings }>,
  key: string,
  ttl: number,
  load: () => Promise<T>,
  options?: CacheOptions<T>,
): Promise<T> {
  return cachedBlog(c.env, c.executionCtx, key, ttl, load, options)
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
  // 保留筛选条件的边界，避免把名为「-」的分类当作未筛选。
  const cacheKey = 'blog-posts:v2:' + JSON.stringify([page, size, category || '', tag || ''])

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
      // 仅缺少自定义封面的文章需要从正文提取第一张图。
      const listSql = `SELECT ${POST_PUBLIC_COLUMNS},
           ${POST_COVER_FALLBACK},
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
    // 新站尚无文章时也缓存默认首页。发布时版本号会变，任意筛选产生的空页不入缓存。
    { shouldCache: (data) => data.posts.length > 0 || (page === 1 && size === perPage && !category && !tag) },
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
    `blog-posts:search:${JSON.stringify(q)}`,
    300,
    async () => {
      const { results } = await c.env.DB.prepare(
        `SELECT p.${POST_PUBLIC_COLUMNS.split(', ').join(', p.')},
                CASE WHEN COALESCE(p.cover, '') = '' THEN substr(p.content, 1, 4000) END AS content_head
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
    // 复用标签统计必读的行，分类和站点统计无需再扫描两遍文章。正文只在 D1 中计字。
    const [rows, popular] = await c.env.DB.batch([
      c.env.DB.prepare(
        `SELECT category, tags, length(content) AS chars, created_at
         FROM posts WHERE status = 'published'`,
      ),
      c.env.DB.prepare(
        `SELECT slug, title, views FROM (
           SELECT slug, title, views, pinned, created_at FROM posts WHERE status = 'published'
           ORDER BY pinned DESC, created_at DESC LIMIT 20
         ) ORDER BY views DESC, pinned DESC, created_at DESC LIMIT 5`,
      ),
    ])
    const categories = new Map<string, number>()
    const counts = new Map<string, number>()
    let chars = 0
    let since: number | null = null
    let lastActive: number | null = null
    type StatRow = Pick<PostRow, 'category' | 'tags' | 'created_at'> & { chars: number }
    for (const r of rows.results as StatRow[]) {
      if (r.category !== null) categories.set(r.category, (categories.get(r.category) ?? 0) + 1)
      for (const t of parseTags(r.tags)) counts.set(t, (counts.get(t) ?? 0) + 1)
      chars += r.chars
      if (since === null || r.created_at < since) since = r.created_at
      if (lastActive === null || r.created_at > lastActive) lastActive = r.created_at
    }
    return {
      categories: [...categories].map(([category, n]) => ({ category, n })).sort((a, b) => b.n - a.n),
      tags: [...counts.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n),
      hot: popular.results,
      stats: { posts: rows.results.length, chars, lastActive, since },
    }
  })
  c.header('Cache-Control', 'public, max-age=60')
  return c.json(data)
})

/** 评论列表：只返回已通过审核的 */
blog.get('/posts/:slug/comments', async (c) => {
  const slug = c.req.param('slug')
  const cfg = c.get('publicConfig') ?? (await getPublicSiteConfig(c.env))
  if (!siteEnabled(cfg.comments_enabled, true)) {
    // 仍要区分未发布文章和已关闭评论的文章，无需读取评论和缓存版本。
    const post = await c.env.DB.prepare("SELECT 1 FROM posts WHERE slug = ? AND status = 'published'").bind(slug).first()
    return post ? c.json({ comments: [] }) : c.json({ error: '文章不存在' }, 404)
  }
  type Comment = { id: number; author: string; content: string; created_at: number }
  type CommentData =
    | { missing: true }
    | { missing: false; comments: Comment[] }
  // 前缀沿用 blog-posts:，后台改文章/审核评论时现有 invalidatePrefix 会顺带清掉评论缓存
  const data = await cachedPost<CommentData>(c, `blog-posts:comments:${slug}`, 300, async () => {
    // LEFT JOIN 保留没有已审核评论的文章，此时只有一行且评论字段全为 NULL。
    const { results } = await c.env.DB.prepare(
      `SELECT cm.id, cm.author, cm.content, cm.created_at
       FROM posts p LEFT JOIN comments cm ON cm.post_id = p.id AND cm.approved = 1
       WHERE p.slug = ? AND p.status = 'published' ORDER BY cm.created_at DESC LIMIT 50`,
    )
      .bind(slug)
      .all<Comment | { id: null }>()
    if (!results.length) return { missing: true }
    return { missing: false, comments: results.filter((row): row is Comment => row.id !== null) }
  }, { shouldCache: (value) => !value.missing })
  if (data.missing) return c.json({ error: '文章不存在' }, 404)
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

blog.route('/links', publicLinks)
blog.route('/admin', adminRoutes())

export default blog
