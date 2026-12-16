export interface PostRow {
  id: number
  slug: string
  title: string
  content: string
  /** 列表查询只截正文开头，用来取封面图 */
  content_head?: string | null
  /** 列表查询带的已通过审核评论数 */
  comment_count?: number
  excerpt: string | null
  category: string | null
  tags: string | null
  status: string
  pinned: number
  views: number
  ai_summary: string | null
  /** 后台设置的封面；留空时列表页回退到正文第一张图 */
  cover: string | null
  created_at: number
  updated_at: number
}

export const POST_PUBLIC_COLUMNS =
  'id, slug, title, excerpt, category, tags, pinned, views, ai_summary, cover, created_at'

/** 正文里的第一张图当封面。文章没单独存封面字段，列表页就靠它 */
export function firstImage(markdown: string | null | undefined): string | null {
  if (!markdown) return null
  const m = markdown.match(/!\[[^\]]*\]\(([^)\s]+)\)/)
  return m ? m[1] : null
}

export function parseTags(raw: string | null): string[] {
  if (!raw) return []
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? v.map(String) : []
  } catch {
    return []
  }
}

export function shapePost(row: PostRow) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    excerpt: row.excerpt,
    category: row.category,
    tags: parseTags(row.tags),
    pinned: row.pinned === 1,
    views: row.views,
    comments: row.comment_count ?? 0,
    aiSummary: row.ai_summary,
    cover: row.cover || firstImage(row.content_head),
    createdAt: row.created_at,
  }
}

export function makeExcerpt(markdown: string, max = 140): string {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`]*`/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/[*_~-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > max ? plain.slice(0, max) + '…' : plain
}

export function makeSlug(date: Date, rand: string): string {
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}${m}${d}-${rand}`
}

export function randomSlugSuffix(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 6)
}

/** 标签白名单校验：只允许非空短字符串，最多 8 个 */
export function normalizeTags(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const out: string[] = []
  for (const t of input) {
    const s = String(t ?? '').trim().slice(0, 24)
    if (s && !out.includes(s)) out.push(s)
    if (out.length >= 8) break
  }
  return out
}

/**
 * 中文分词：CJK 字符逐字拆开。
 * SQLite 的 unicode61 分词器会把连续的汉字当成一个词，
 * 不拆的话「边缘函数」是一个 token，搜「边缘」就命中不到。
 */
const CJK = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g

export function segment(text: string): string {
  return text.replace(CJK, (ch) => ch + ' ')
}

/** 把查询串拆成 FTS5 的 AND 表达式 */
export function toMatchQuery(raw: string): string {
  const tokens = segment(raw)
    .split(/\s+/)
    .map((t) => t.replace(/["'*^()]/g, ''))
    .filter(Boolean)
    .slice(0, 12)
  if (!tokens.length) return ''
  return tokens.map((t) => `"${t}"`).join(' AND ')
}

/** 同步全文索引：同一批原子替换，避免先删后插失败时丢索引 */
export async function syncFts(db: D1Database, postId: number, title: string, content: string): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM posts_fts WHERE post_id = ?').bind(postId),
    db
      .prepare('INSERT INTO posts_fts (post_id, title_seg, content_seg) VALUES (?, ?, ?)')
      .bind(postId, segment(title), segment(content)),
  ])
}

export async function removeFts(db: D1Database, postId: number): Promise<void> {
  await db.prepare('DELETE FROM posts_fts WHERE post_id = ?').bind(postId).run()
}
