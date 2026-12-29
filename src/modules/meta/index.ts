import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { cached } from '../../lib/cache'
import { getPublicSiteConfig, sanitizeSiteConfig, readSiteConfig, sanitizeCoverAlbumName } from '../../lib/site'
import { publicImageUrl } from '../../../shared/image/imageVariants'

const meta = new Hono<{ Bindings: Bindings }>()

/**
 * 素材地址：完整 http(s) 或站内根相对路径都算有效。
 * 放行相对路径，图才能打进 dist 静态资源、跟站点一起换域名而不用回去改配置。
 * ⚠ 必须排掉 `//host` 这种协议相对写法——浏览器会解析成外部站点。
 * 和前端 lib/siteConfig.ts 的 assetUrl 是同一套口径，改一边要同步另一边。
 */
function isAsset(u: unknown): u is string {
  if (typeof u !== 'string') return false
  const s = u.trim()
  if (/^https?:\/\//i.test(s)) return true
  return s.startsWith('/') && !s.startsWith('//')
}

async function loadCoverUrls(env: Bindings): Promise<string[]> {
  return cached<string[]>(env, 'cover-urls', 600, async () => {
    const config=await readSiteConfig(env.DB,['cover_album','cover_urls'])
    const album=sanitizeCoverAlbumName(config.cover_album??'')
    if(album){
      const {results}=await env.DB.prepare(`SELECT i.url FROM albums a JOIN images i ON i.id=a.image_id
        WHERE a.name=? GROUP BY i.url ORDER BY MAX(a.id) DESC LIMIT 2000`).bind(album).all<{url:string}>()
      const urls=[...new Set(results.map(row=>publicImageUrl(row.url)).filter(Boolean))]
      if(urls.length)return urls
    }
    // Empty or deleted albums gracefully fall back to the existing manual list.
    if(config.cover_urls)try{
      const v=JSON.parse(config.cover_urls)
      if(Array.isArray(v))return v.filter(isAsset)
    }catch{/* no manual fallback */}
    return []
  })
}

/**
 * 随机图：优先从配置的站内相册里随机挑一个，302 跳过去。
 * 本站不存图片，只做一次跳转。
 */
meta.get('/random-cover', async (c) => {
  const urls = await loadCoverUrls(c.env)
  if (!urls.length) return c.json({ error: '还没有配置图源' }, 404)

  const pick = urls[Math.floor(Math.random() * urls.length)]
  c.header('Cache-Control','no-store')
  return c.redirect(pick, 302)
})

/** 轮播用的图片清单。前端自己控制淡入切换，不占用请求额度。 */
meta.get('/cover-list', async (c) => {
  const urls = await loadCoverUrls(c.env)

  /** 图源清单改得很少，给浏览器 5 分钟缓存，轮播和随机图不必每次进页都重跑一趟 */
  c.header('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600')
  return c.json({ urls: urls.slice(0, 24) })
})

/**
 * 前台要用的公开配置：站点信息、个人资料、音乐、看板娘。不含任何密钥。走 KV 缓存 10 分钟。
 * `ad_filter_code` 也在这里：那段 JS 本来就要在访客浏览器里执行，藏不住，
 * 但它会随每个页面下发，后台填写时得控制在几 KB 内。
 */
meta.get('/site-config', async (c) => {
  const cfg = await getPublicSiteConfig(c.env)
  const safe = sanitizeSiteConfig(cfg)
  /** 每个页面都要这份配置，给 60 秒浏览器缓存；后台改了最迟一分钟生效，不至于卡在导航上 */
  c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=600')
  return c.json(safe)
})

export default meta
