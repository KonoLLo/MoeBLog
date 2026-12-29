import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { cachedBlog } from '../../lib/cache'
import { getPublicSiteConfig, normalizeSiteUrl } from '../../lib/site'
import { escapeXml } from './rss'

const seo = new Hono<{ Bindings: Bindings }>()

function siteBase(siteUrl: string | undefined, requestUrl: string): string {
  const configured = normalizeSiteUrl(siteUrl)
  if (configured) return configured
  return new URL(requestUrl).origin.replace(/\/+$/, '')
}

seo.get('/robots.txt', async (c) => {
  const cfg = c.get('publicConfig') ?? (await getPublicSiteConfig(c.env))
  const base = siteBase(cfg.site_url, c.req.url)
  const body = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin/',
    '',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n')
  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600',
    },
  })
})

seo.get('/sitemap.xml', async (c) => {
  const cfg = c.get('publicConfig') ?? (await getPublicSiteConfig(c.env))
  const base = siteBase(cfg.site_url, c.req.url)
  const xml = await cachedBlog<string>(c.env, c.executionCtx, `blog-posts:sitemap:${encodeURIComponent(base)}`, 600, async () => {
    const { results } = await c.env.DB.prepare(
      `SELECT slug, updated_at, created_at FROM posts WHERE status = 'published' ORDER BY created_at DESC LIMIT 2000`,
    ).all<{ slug: string; updated_at: number; created_at: number }>()

    const entries: string[] = [
      `  <url><loc>${escapeXml(base + '/')}</loc></url>`,
      `  <url><loc>${escapeXml(base + '/blog/')}</loc></url>`,
      `  <url><loc>${escapeXml(base + '/links/')}</loc></url>`,
      `  <url><loc>${escapeXml(base + '/about/')}</loc></url>`,
    ]
    for (const p of results ?? []) {
      const ts = p.updated_at || p.created_at
      const lastmod =
        Number.isFinite(ts) && ts > 0 ? `\n    <lastmod>${new Date(ts * 1000).toISOString()}</lastmod>` : ''
      const loc = `${base}/blog/post?slug=${encodeURIComponent(p.slug)}`
      entries.push(`  <url>\n    <loc>${escapeXml(loc)}</loc>${lastmod}\n  </url>`)
    }

    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...entries,
      '</urlset>',
      '',
    ].join('\n')
  })

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
})

export default seo
