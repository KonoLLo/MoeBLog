import type { Context } from 'hono'
import type { VideoTrendingItem, VideoTrendingResponse } from '../../../shared/media/videoTrending'
import { readBoundedBody } from '../../lib/net'
import type { Bindings } from '../../lib/types'

const CACHE_KEY = 'https://moehub-cache.internal/video-trending-v1/zh-CN/week'

function text(value: unknown, limit: number) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}

function image(path: unknown, width: 500 | 1280) {
  if (typeof path !== 'string' || !/^\/[\w-]{1,128}\.(?:jpe?g|png|webp)$/i.test(path)) return null
  return 'https://image.tmdb.org/t/p/w' + width + path
}

function normalize(results: unknown): VideoTrendingItem[] {
  if (!Array.isArray(results)) return []
  const items: VideoTrendingItem[] = []
  const seen = new Set<string>()
  for (const row of results) {
    if (row?.adult !== false || !Number.isSafeInteger(row.id) || row.id < 1) continue
    const type = row.media_type
    if (type !== 'movie' && type !== 'tv') continue
    const key = type + ':' + row.id
    const movie = type === 'movie'
    const title = text(movie ? row.title : row.name, 120) || text(movie ? row.original_title : row.original_name, 120)
    const backdrop = image(row.backdrop_path, 1280)
    if (!title || !backdrop || seen.has(key)) continue
    seen.add(key)
    const date = text(movie ? row.release_date : row.first_air_date, 10)
    const score = row.vote_average
    items.push({
      id: row.id, type, title, backdrop, poster: image(row.poster_path, 500),
      overview: text(row.overview, 500),
      year: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(0, 4) : '',
      rating: Number.isFinite(score) && score > 0 && score <= 10 ? Math.round(score * 10) / 10 : null,
    })
    if (items.length === 20) break
  }
  return items
}

async function fetchWeek(token: string, apiKey: string): Promise<VideoTrendingItem[]> {
  const url = new URL('https://api.themoviedb.org/3/trending/all/week?language=zh-CN')
  const headers = new Headers({ Accept: 'application/json' })
  if (token) headers.set('Authorization', 'Bearer ' + token)
  else url.searchParams.set('api_key', apiKey)
  const res = await fetch(url.href, { headers, signal: AbortSignal.timeout(5000), redirect: 'error' })
  if (!res.ok) {
    void res.body?.cancel().catch(() => undefined)
    return []
  }
  const bytes = await readBoundedBody(res, 256 * 1024, 5000)
  return normalize(JSON.parse(new TextDecoder().decode(bytes))?.results)
}

/** 一次拉取电影和剧集，不补请求详情或图片。边缘只保存整理过的展示数据。 */
export async function videoTrending(c: Context<{ Bindings: Bindings }>) {
  const token = c.env.TMDB_READ_TOKEN?.trim() || ''
  const key = c.env.TMDB_API_KEY?.trim() || ''
  c.header('Cache-Control', 'public, max-age=60')
  if (!token && !key) return c.json({ items: [] })

  let data: VideoTrendingResponse | undefined
  try {
    const hit = await caches.default.match(CACHE_KEY)
    if (hit) data = await hit.json<VideoTrendingResponse>()
  } catch { /* 本地开发或边缘缓存不可用 */ }
  if (!data) {
    // 失败时短暂缓存空结果，避免故障期间每个访客都重复回源。不记录带密钥的请求或异常。
    const items = await fetchWeek(token, key).catch(() => [])
    data = { items }
    try {
      const response = Response.json(data, {
        headers: { 'Cache-Control': 'public, max-age=' + (items.length ? 10800 : 90) },
      })
      c.executionCtx.waitUntil(caches.default.put(CACHE_KEY, response).catch(() => undefined))
    } catch { /* 缓存不可用不影响首页降级 */ }
  }
  if (data.items.length) c.header('Cache-Control', 'public, max-age=600, stale-while-revalidate=1800')
  return c.json(data)
}
