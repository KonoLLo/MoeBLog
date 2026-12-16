import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { cached } from '../../lib/cache'
import { SITE_DEFAULTS, getPublicSiteConfig, normalizeSiteUrl, siteEnabled, siteInt } from '../../lib/site'
import { makeExcerpt, parseTags } from './post'

export interface RssPostRow {
  slug: string
  title: string
  excerpt: string | null
  content: string
  category: string | null
  tags: string | null
  created_at: number
  updated_at: number
}

export interface RssChannel {
  origin: string
  siteName: string
  siteSlogan: string
  posts: RssPostRow[]
  generatedAt?: number
}

/** XML 转义并去掉 XML 1.0 不允许的控制字符，防止脏标题把整个 feed 变成非法 XML */
export function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function rfc822(seconds: number): string {
  const ms = Number.isFinite(seconds) ? seconds * 1000 : 0
  return new Date(ms).toUTCString()
}

export function buildRssXml(channel: RssChannel): string {
  const base = channel.origin.replace(/\/+$/, '')
  const siteUrl = `${base}/`
  const feedUrl = `${base}/rss.xml`
  const lastUpdated = channel.posts.reduce(
    (max, p) => Math.max(max, p.updated_at || 0, p.created_at || 0),
    0,
  )
  const items = channel.posts
    .map((post) => {
      const link = `${base}/blog/post?slug=${encodeURIComponent(post.slug)}`
      const desc = (post.excerpt || '').trim() || makeExcerpt(post.content || '', 180)
      const categories = [post.category, ...parseTags(post.tags)]
        .map((c) => (c || '').trim())
        .filter((c, i, arr) => c && arr.indexOf(c) === i)
        .map((c) => `      <category>${escapeXml(c)}</category>`)
        .join('\n')
      return [
        '    <item>',
        `      <title>${escapeXml(post.title || '')}</title>`,
        `      <link>${escapeXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
        `      <pubDate>${rfc822(post.created_at)}</pubDate>`,
        `      <description>${escapeXml(desc)}</description>`,
        ...(categories ? [categories] : []),
        '    </item>',
      ].join('\n')
    })
    .join('\n')

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${escapeXml(channel.siteName || 'MoeBLog')}</title>`,
    `    <link>${escapeXml(siteUrl)}</link>`,
    `    <description>${escapeXml(channel.siteSlogan || '一个人的二次元小站')}</description>`,
    '    <language>zh-CN</language>',
    `    <lastBuildDate>${rfc822(lastUpdated || channel.generatedAt || 0)}</lastBuildDate>`,
    `    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />`,
    ...(items ? [items] : []),
    '  </channel>',
    '</rss>',
    '',
  ].join('\n')
}

const rss = new Hono<{ Bindings: Bindings }>()

rss.get('/rss.xml', async (c) => {
  const cfg = await getPublicSiteConfig(c.env)
  if (!siteEnabled(cfg.rss_enabled, true)) {
    return new Response('RSS 已关闭', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }
  const limit = siteInt(cfg.rss_limit, SITE_DEFAULTS.rss_limit, 0, 200)
  if (limit <= 0) {
    return new Response('RSS 已关闭', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }

  const origin = normalizeSiteUrl(cfg.site_url) || new URL(c.req.url).origin
  const xml = await cached<string>(c.env, `blog-posts:rss:${limit}:${encodeURIComponent(origin)}`, 300, async () => {
    const { results } = await c.env.DB.prepare(
      `SELECT slug, title, excerpt, substr(content, 1, 4000) AS content, category, tags,
              created_at, updated_at
       FROM posts WHERE status = 'published' ORDER BY created_at DESC LIMIT ?`,
    )
      .bind(limit)
      .all<RssPostRow>()

    return buildRssXml({
      origin,
      siteName: cfg.site_name || 'MoeBLog',
      siteSlogan: cfg.site_slogan || '一个人的二次元小站',
      posts: results ?? [],
      generatedAt: Math.floor(Date.now() / 1000),
    })
  })

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600',
    },
  })
})

export default rss
