import { matchesVideoTitle, searchKey } from '../../../shared/media/videoTitle'
import { Hono } from 'hono'
import { stream } from 'hono/streaming'
import type { Bindings } from '../../lib/types'
import { detailSite, latestSite, resolvePlayUrl, searchSite, siteCategories, type SiteRow, type VideoItem } from './sites'
import { makeStreamKey } from './proxy'
import { adminRoutes } from './admin'
import { cacheJson, cached } from '../../lib/cache'
import { parsePublicHttpUrl } from '../../lib/net'
import { doubanStill, doubanTags } from './douban'
import { videoTrending } from './trending'
import { tmdbStatus } from './tmdb'

const video = new Hono<{ Bindings: Bindings }>()

video.get('/trending', videoTrending)

const SITE_COLUMNS = 'id, name, api_url, protocol, enabled, timeout_ms, is_special'
// 边缘搜索结果与浏览器会话共用版本，避免继续命中旧的无封面列表。
const SEARCH_VERSION = 'v5'
const MAX_EPISODES = 60
// 首页和浏览列表限制参与聚合的采集站数量，站点清单仍返回所有启用项。
const SITE_LIMIT = 30
async function siteVersion(sites: SiteRow[]) {
  const bytes = new TextEncoder().encode(JSON.stringify(sites))
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash).slice(0, 12), n => n.toString(16).padStart(2, '0')).join('')
}

/** 启用的采集站列表进 KV，后台站点增删改后清键。 */
async function loadPublicSites(env: Bindings): Promise<SiteRow[]> {
  return cached<SiteRow[]>(env, 'video-sites-v2', 3600, async () => {
    const { results } = await env.DB.prepare(
      `SELECT ${SITE_COLUMNS} FROM video_sites WHERE enabled = 1 ORDER BY COALESCE(sort_order, id), id`,
    ).all<SiteRow>()
    return results ?? []
  })
}

/**
 * 首页分区：拉一次采集站的最新列表，按类型分组。
 * 采集站普遍慢，所以和搜索一样分批并发（免费档同时外部连接上限 6），
 * 结果缓存 10 分钟，避免每次开首页都把全部源打一遍。
 */
video.get('/home', async (c) => {
  const payload = await cached(c.env, 'video-home', 600, async () => {
    const sites = (await loadPublicSites(c.env)).slice(0, SITE_LIMIT)
    if (!sites.length) return { sections: [], sites: [] }

    const settled: PromiseSettledResult<VideoItem[]>[] = []
    for (let i = 0; i < sites.length; i += 6) {
      settled.push(...(await Promise.allSettled(sites.slice(i, i + 6).map((s) => latestSite(s)))))
    }

    const items: VideoItem[] = []
    const status = settled.map((r, i) => {
      const name = sites[i].name
      if (r.status === 'fulfilled') {
        items.push(...r.value)
        return { site: name, ok: true, count: r.value.length }
      }
      const reason = r.reason instanceof Error ? r.reason.message : String(r.reason)
      return { site: name, ok: false, count: 0, error: reason.slice(0, 80) }
    })

    // 按类型分组，取数量最多的几个
    const groups = new Map<string, VideoItem[]>()
    for (const it of items) {
      const key = it.category || '其他'
      const arr = groups.get(key)
      if (arr) arr.push(it)
      else groups.set(key, [it])
    }

    const sections = [{ title: '最近更新', items: items.slice(0, 20) }]
    for (const [title, list] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 5)) {
      if (list.length >= 3) sections.push({ title, items: list.slice(0, 20) })
    }

    return { sections, sites: status }
  })

  return c.json(payload)
})

/** 豆瓣榜单。首页的热门分区用，结果缓存 1 小时 */
video.get('/douban', async (c) => {
  const type = c.req.query('type') === 'tv' ? 'tv' : 'movie'
  const tag = (c.req.query('tag') ?? '').trim().slice(0, 30) || '热门'
  const rawLimit = Number(c.req.query('limit') || 20)
  const limit = Number.isFinite(rawLimit) ? Math.min(40, Math.max(1, Math.trunc(rawLimit))) : 20
  const rawStart = Number(c.req.query('start') || 0)
  const start = Number.isFinite(rawStart) ? Math.min(10000, Math.max(0, Math.trunc(rawStart))) : 0

  try {
    const list = await cacheJson(
      c.executionCtx,
      `douban:${type}:${encodeURIComponent(tag)}:${start}:${limit}`,
      3600,
      () => doubanTags(type, tag, limit, start),
      { shouldCache: (list) => Array.isArray(list) && list.length > 0 },
    )
    if (list.length) c.header('Cache-Control', 'public, max-age=300')
    return c.json({ list })
  } catch (e) {
    const msg = e instanceof Error ? e.message : '获取失败'
    return c.json({ error: msg.slice(0, 120) }, 502)
  }
})

/**
 * 豆瓣图片代理。豆瓣图床会校验 Referer：不带返回 418，带别的站点返回 403，
 * 只有带 https://movie.douban.com/ 才是 200。浏览器里没法伪造 Referer，只能服务端转发。
 * 返回头带长期缓存，同一张图只有第一次消耗请求额度。
 */
video.get('/douban/img', async (c) => {
  let url = c.req.query('url') ?? ''
  const id = c.req.query('still')
  if (id) {
    const type = c.req.query('type')
    if (!/^\d{1,12}$/.test(id) || (type !== 'movie' && type !== 'tv')) return c.notFound()
    try {
      url = await cacheJson(c.executionCtx, 'douban-still:' + type + ':' + id, 86400, () => doubanStill(type, id))
    } catch { return c.notFound() }
    if (!url) return c.notFound()
  }
  // 只转发豆瓣图床，防止变成开放代理
  if (!/^https:\/\/img\d*\.doubanio\.com\//.test(url)) return c.json({ error: '地址不合法' }, 400)

  try {
    const res = await fetch(url, {
      headers: {
        Referer: 'https://movie.douban.com/',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) return c.json({ error: `豆瓣图床返回 ${res.status}` }, 502)

    return new Response(res.body, {
      headers: {
        'Content-Type': res.headers.get('Content-Type') ?? 'image/jpeg',
        'Cache-Control': id ? 'public, max-age=86400' : 'public, max-age=31536000, immutable',
      },
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : '取图失败'
    return c.json({ error: msg.slice(0, 120) }, 502)
  }
})

/**
 * 聚合搜索的一批。免费档「同时 6 个外部连接」的上限是**按单次请求**算的，
 * 所以分批串行等于把额度用亏：浏览器并发发 N 个请求，每个请求各占 6 条连接，
 * 17 个站能在 ~1 秒内全部开跑，而不是等三个批次串完 6 秒。
 *
 * 因此这里只查 ids 点名的那几个站，跨批的合并与同名分组交给前端。
 */
video.get('/search', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 40)
  const ids = [...new Set((c.req.query('ids') ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    .slice(0, 6)

  if (!q) return c.json({ items: [], sites: [], query: '' })
  if (!ids.length) return c.json({ error: '要指定查哪几个采集站（一次最多 6 个）' }, 400)

  // 采集站普遍要几秒才响应，结果缓存 5 分钟，重复搜同一个词不用再等一遍
  // 分类必须以本次请求的 D1 状态为准，旧浏览器源列表/KV 和旧 opt-in 参数都不能绕过搜索范围。
  const { results } = await c.env.DB.prepare(
    `SELECT ${SITE_COLUMNS} FROM video_sites WHERE enabled = 1 AND id IN (${ids.map(() => '?').join(',')}) AND is_special = 0 ORDER BY COALESCE(sort_order, id), id`,
  ).bind(...ids).all<SiteRow>()
  const wanted = new Set(ids)
  const sites = (results ?? []).filter(s => wanted.has(s.id) && !s.is_special)
  // 只缓存正常返回的单站结果（含确实无匹配）。失败在缓存外转为固定状态，避免泄露上游信息。
  const want = searchKey(q)
  const tasks = sites.map(async site => {
    const info = { siteId: site.id, site: site.name }
    try {
      const rows = await cacheJson(c.executionCtx, `video-search:${SEARCH_VERSION}:${await siteVersion([site])}:${q}`,
        300, () => searchSite(site, q))
      const items = rows.filter(item => matchesVideoTitle(item.name, want))
      return { ...info, items, ok: true, count: items.length, reason: items.length ? undefined : 'empty' }
    } catch (e) {
      const timeout = e instanceof Error && e.name === 'TimeoutError'
      return { ...info, items: [], ok: false, count: 0, reason: timeout ? 'timeout' : 'unavailable',
        error: timeout ? '搜索超时' : '站点不可用' }
    }
  })

  c.header('Cache-Control', 'private, no-store, no-transform')
  if (c.req.query('stream') === '1') {
    c.header('Content-Type', 'application/x-ndjson; charset=utf-8')
    return stream(c, async output => {
      await Promise.all(tasks.map(async task => output.writeln(JSON.stringify(await task))))
    })
  }
  const rows = await Promise.all(tasks)
  return c.json({ items: rows.flatMap(row => row.items), sites: rows.map(({ items, ...status }) => status), query: q })
})

/** 详情：解析播放地址，并为每个剧集生成签名代理地址 */
video.get('/detail', async (c) => {
  const siteId = Number(c.req.query('site'))
  const vodId = (c.req.query('id') ?? '').trim().slice(0, 40)
  if (!Number.isInteger(siteId) || !vodId) return c.json({ error: '参数不完整' }, 400)

  const site = (await loadPublicSites(c.env)).find((s) => s.id === siteId)
  if (!site) return c.json({ error: '采集站不可用' }, 404)

  let detail
  try {
    detail = await detailSite(site, vodId)
  } catch (e) {
    const msg = e instanceof Error ? e.message : '采集站报错'
    return c.json({ error: msg.slice(0, 80) }, 502)
  }
  if (!detail) return c.json({ error: '没找到这个影片' }, 404)
  // Older history entries have no poster. They don't need playback URLs or signatures.
  if (c.req.query('cover') === '1') {
    const pic = detail.vodId === vodId && detail.pic ? detail.pic.replace(/^\/\//, 'https://') : ''
    return c.json({ pic: parsePublicHttpUrl(pic)?.href ?? null })
  }

  const cleanEpisodes = (list: typeof detail.episodes) => list.filter((e) => !!parsePublicHttpUrl(e.url))
  const cleanSources = detail.sources
    .map((s) => ({ ...s, episodes: cleanEpisodes(s.episodes) }))
    .filter((s) => s.episodes.length > 0)
  // 新客户端只为当前集准备代理签名，所有线路的直连地址随详情一次返回。
  // 请求代理时只接受站点和集序号，由服务端重新核验来源，不接受任意目标 URL。
  if (c.req.query('compact') === '1') {
    const { episodes: _, sources: __, ...meta } = detail
    const line = Number(c.req.query('line') ?? 0)
    const index = Number(c.req.query('episode') ?? 0)
    const ep = cleanSources[line]?.episodes[index]
    if (!ep || !Number.isInteger(line) || !Number.isInteger(index)) return c.json({ error:'该线路暂无此集' },404)
    const proxy = '/proxy/stream/' + await makeStreamKey(c.env, c.env.DB, ep.url, '')
    if (c.req.query('episode') != null) return c.json({ direct: ep.url, name: ep.name, proxy })
    return c.json({ detail: { ...meta, sources: cleanSources, proxy } })
  }
  const allEps = cleanEpisodes(detail.episodes)
  const eps = allEps.slice(0, MAX_EPISODES)
  const episodes = (
    await Promise.all(
      eps.map(async (e) => {
        try {
          return {
            name: e.name,
            // 直连地址：源站允许跨域时前端先用它，不消耗本站请求额度
            direct: e.url,
            /**
             * 代理地址：被拦时用。referer 传空串，让代理层按播放地址自己填 Referer——
             * CDN 校验的是媒体域名，签 api_url 的 origin 过去等于没带。
             */
            proxy: `/proxy/stream/${await makeStreamKey(c.env, c.env.DB, e.url, '')}`,
          }
        } catch {
          return null
        }
      }),
    )
  ).filter((e): e is NonNullable<typeof e> => e !== null)

  return c.json({
    detail: {
      ...detail,
      episodes,
      sources: cleanSources,
      truncated: allEps.length > eps.length,
    },
  })
})

/**
 * 播放页解析。detail 给出的地址有时是 /play/xxx、/share/xxx 这种网页，
 * 真实 m3u8 藏在页面里。播放时按需解一次，不在 detail 阶段给 60 集各发一个请求。
 */
video.get('/resolve', async (c) => {
  const siteId = Number(c.req.query('site'))
  const url = (c.req.query('url') ?? '').trim().slice(0, 600)
  const target = parsePublicHttpUrl(url)
  if (!Number.isInteger(siteId) || !target) return c.json({ error: '参数不完整' }, 400)

  const site = (await loadPublicSites(c.env)).find((s) => s.id === siteId)
  if (!site) return c.json({ error: '采集站不可用' }, 404)

  const scopes = new Set<string>()
  const addScope = (raw: string) => {
    const u = parsePublicHttpUrl(raw)
    if (u) scopes.add(u.hostname.toLowerCase().replace(/^www\./, ''))
  }
  addScope(site.api_url)
  try {
    const inner = new URL(site.api_url).searchParams.get('url')
    if (inner) addScope(inner)
  } catch {
    // api_url 无效时没有可用范围
  }
  const host = target.hostname.toLowerCase().replace(/\.+$/, '')
  const twoPartTlds = new Set(['com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'com.hk', 'com.tw', 'co.uk', 'co.jp', 'com.au', 'co.kr', 'com.sg'])
  const rootDomain = (h: string): string => {
    if (/^[\d.]+$/.test(h) || h.includes(':')) return h
    const parts = h.split('.')
    if (parts.length <= 2) return h
    const last2 = parts.slice(-2).join('.')
    return twoPartTlds.has(last2) ? parts.slice(-3).join('.') : last2
  }
  const hostRoot = rootDomain(host)
  const inScope = [...scopes].some(
    (scope) => host === scope || host.endsWith('.' + scope) || (!/^[\d.]+$/.test(host) && rootDomain(scope) === hostRoot),
  )
  if (!inScope) return c.json({ error: '地址不属于该采集站' }, 403)

  let referer = ''
  try {
    referer = new URL(site.api_url).origin
  } catch {}

  try {
    const real = await resolvePlayUrl(url, referer)
    if (!parsePublicHttpUrl(real)) return c.json({ error: '解析结果不合法' }, 502)
    return c.json({
      direct: real,
      proxy: `/proxy/stream/${await makeStreamKey(c.env, c.env.DB, real, '')}`,
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : '解析失败'
    return c.json({ error: msg.slice(0, 120) }, 502)
  }
})

// 分类目录单独加载，不阻塞首屏。整份目录共用一个边缘缓存，不逐站写 KV。
async function catalog(ctx: { waitUntil(p: Promise<unknown>): void }, sites: SiteRow[]) {
  return cacheJson(ctx, 'video-types:' + await siteVersion(sites), 3600, async () => {
    const rows: Awaited<ReturnType<typeof siteCategories>> = []
    for (let i = 0; i < sites.length; i += 6) {
      const batch = await Promise.allSettled(sites.slice(i, i + 6).map(siteCategories))
      for (const result of batch) if (result.status === 'fulfilled') rows.push(...result.value)
    }
    return rows
  }, { shouldCache: rows => rows.length > 0 })
}

video.get('/categories', async c => {
  const sites = (await loadPublicSites(c.env)).slice(0, SITE_LIMIT)
  const rows = await catalog(c.executionCtx, sites)
  if (rows.length) c.header('Cache-Control', 'public, max-age=300')
  return c.json({ categories: rows.map(({ site, name }) => ({ site, name })) })
})

/**
 * 按站点浏览：没有关键词，直接翻采集站的最新列表。
 * 不传 site 就聚合全部站的第 page 页，首页「查看更多」和「浏览全部」共用。
 */
video.get('/browse', async (c) => {
  const page = Math.min(50, Math.max(1, Math.trunc(Number(c.req.query('page')) || 1)))
  const siteId = Math.trunc(Number(c.req.query('site')) || 0)
  const category = (c.req.query('category') || '').trim()
  if (category.length > 40) return c.json({ error: '分类名称过长' }, 400)

  const all = await loadPublicSites(c.env)
  const offset = siteId ? 0 : Math.max(0, Math.min(SITE_LIMIT, Math.trunc(Number(c.req.query('offset'))) || 0))
  const payload = await cacheJson(
    c.executionCtx,
    `video-browse-v3:${await siteVersion(all)}:${offset}:${siteId || 'all'}:${page}:${category}`,
    600,
    async () => {
      const pool = all.slice(0, SITE_LIMIT)
      const types = new Map<number, string>()
      if (category) {
        for (const row of await catalog(c.executionCtx, pool)) {
          if (row.name === category) types.set(row.site, row.id)
        }
      }
      const sites = (siteId ? all.filter(s => s.id === siteId) : pool)
        .filter(s => !category || types.has(s.id))
      if (!sites.length) return { items: [] as VideoItem[], page, hasNext: false }

      const items: VideoItem[] = []
      let cursor = offset
      for (let i = offset; i < sites.length; i += 6) {
        const settled = await Promise.allSettled(
          sites.slice(i, i + 6).map((s) => latestSite(s, page, types.get(s.id))),
        )
        for (const r of settled) {
          if (r.status !== 'fulfilled') continue
          items.push(...r.value)
        }
        cursor = i + 6
        if (items.length) break
      }
      const nextOffset = cursor < sites.length ? cursor : 0
      return { items, page, nextOffset, hasNext: !!nextOffset || (page < 50 && (items.length > 0 || offset > 0)) }
    },
    { shouldCache: (result) => result.items.length > 0 },
  )

  if (payload.items.length) c.header('Cache-Control', 'public, max-age=60')
  return c.json(payload)
})

/** 启用的采集站（公开，只给名称，前端用来显示来源） */
video.get('/sites', async (c) => {
  const [rows, tmdb] = await Promise.all([loadPublicSites(c.env), tmdbStatus(c.env).catch(() => null)])
  const sites = rows.map(s => ({ id: s.id, name: s.name, is_special: s.is_special ?? 0 }))
  c.header('Cache-Control', 'public, max-age=300')
  return c.json({ sites, trendingEnabled: !!tmdb?.kind, trendingRevision: tmdb?.revision })
})

video.get('/source-levels', async c => {
  c.header('Cache-Control', 'private, no-store')
  // 同一份实时快照计算普通源配置版本，公开响应只含分级与摘要。
  const { results } = await c.env.DB.prepare(
    `SELECT ${SITE_COLUMNS} FROM video_sites WHERE enabled = 1 ORDER BY id`,
  ).all<SiteRow>()
  const rows = results ?? []
  const version = `${SEARCH_VERSION}:${await siteVersion(rows.filter(s => !s.is_special))}`
  return c.json({ sources: rows.map(({ id, is_special }) => ({ id, is_special })), version })
})

/** 播放记录列表 */
video.get('/progress', async (c) => {
  c.header('Cache-Control', 'private, no-store')
  const key = (c.req.header('X-Video-Progress-Key') ?? c.req.query('key') ?? '').trim().slice(0, 64)
  if (!key) return c.json({ items: [] })

  const { results } = await c.env.DB.prepare(
    `SELECT site_name, video_id, title, episode, position_sec, duration_sec, updated_at
     FROM watch_progress WHERE user_key = ? ORDER BY updated_at DESC LIMIT 20`,
  )
    .bind(key)
    .all()

  return c.json({ items: results ?? [] })
})

/** 上报播放进度。前端每 10 秒一次，不要每秒都发。 */
video.post('/progress', async (c) => {
  c.header('Cache-Control', 'private, no-store')
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: '请求格式错误' }, 400)
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: '请求格式错误' }, 400)
  const userKey = String(c.req.header('X-Video-Progress-Key') ?? body.key ?? '').trim().slice(0, 64)
  const siteName = String(body.siteName ?? '').trim().slice(0, 40)
  const videoId = String(body.videoId ?? '').trim().slice(0, 40)
  const episode = String(body.episode ?? '').trim().slice(0, 60)
  const position = Math.max(0, Math.trunc(Number(body.position) || 0))
  const duration = Math.max(0, Math.trunc(Number(body.duration) || 0))
  if (!Number.isFinite(position) || !Number.isFinite(duration)) return c.json({ error: '播放进度无效' }, 400)
  const title = String(body.title ?? '').trim().slice(0, 120) || null

  if (!userKey || !siteName || !videoId) return c.json({ error: '参数不完整' }, 400)

  await c.env.DB.prepare(
    `INSERT INTO watch_progress (user_key, site_name, video_id, title, episode, position_sec, duration_sec, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_key, site_name, video_id, episode)
     DO UPDATE SET position_sec = excluded.position_sec,
                   duration_sec = excluded.duration_sec,
                   title = excluded.title,
                   updated_at = excluded.updated_at`,
  )
    .bind(userKey, siteName, videoId, title, episode, position, duration, Math.floor(Date.now() / 1000))
    .run()

  return c.json({ ok: true })
})

/** 清空某个访客的播放记录 */
video.delete('/progress', async (c) => {
  c.header('Cache-Control', 'private, no-store')
  const key = (c.req.header('X-Video-Progress-Key') ?? c.req.query('key') ?? '').trim().slice(0, 64)
  if (!key) return c.json({ ok: true })

  await c.env.DB.prepare('DELETE FROM watch_progress WHERE user_key = ?').bind(key).run()
  return c.json({ ok: true })
})

video.route('/admin', adminRoutes())

export default video
