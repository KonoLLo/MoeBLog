import type { Context, Hono } from 'hono'
import type { VideoTrendingItem, VideoTrendingResponse } from '../../../shared/media/videoTrending'
import { readBoundedBody } from '../../lib/net'
import type { Bindings } from '../../lib/types'
import { parseCredential, saveTmdb, tmdbCredential, tmdbStatus, type TmdbCredential } from './tmdb'

type VideoEnv = { Bindings: Bindings }
const cacheKey = (revision: string) => 'https://moehub-cache.internal/video-trending-v2/zh-CN/week/' + revision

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

async function fetchWeek({ kind, value }: TmdbCredential): Promise<VideoTrendingItem[]> {
  const url = new URL('https://api.themoviedb.org/3/trending/all/week?language=zh-CN')
  const headers = new Headers({ Accept: 'application/json' })
  if (kind === 'token') headers.set('Authorization', 'Bearer ' + value)
  else url.searchParams.set('api_key', value)
  // 当前 Workers 兼容日期不支持 redirect: 'error'。手动接收 3xx，由下方 !res.ok 拒绝，绝不向跳转地址转发凭据。
  const res = await fetch(url.href, { headers, signal: AbortSignal.timeout(5000), redirect: 'manual' })
  if (!res.ok) {
    void res.body?.cancel().catch(() => undefined)
    if (res.status === 401 || res.status === 403) throw new Error('rejected')
    throw new Error('unavailable')
  }
  const bytes = await readBoundedBody(res, 256 * 1024, 5000)
  return normalize(JSON.parse(new TextDecoder().decode(bytes))?.results)
}

function cacheWeek(c: Context<VideoEnv>, revision: string, items: VideoTrendingItem[]) {
  try {
    const response = Response.json({ items }, {
      headers: { 'Cache-Control': 'public, max-age=' + (items.length ? 10800 : 90) },
    })
    c.executionCtx.waitUntil(caches.default.put(cacheKey(revision), response).catch(() => undefined))
  } catch { /* 缓存不可用不影响首页降级 */ }
}

// 已在 requireAdmin() 之后注册。验证通过才覆盖配置，校验结果复用作首份海报数据。
export function installTmdbAdmin(admin: Hono<VideoEnv>) {
  admin.get('/tmdb', async c => c.json(await tmdbStatus(c.env, true)))
  admin.put('/tmdb', async c => {
    if (c.req.header('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return c.json({ error: '需要 JSON 请求' }, 415)
    const body = await c.req.json<{ key?: unknown }>().catch(() => null)
    const input = parseCredential(body?.key)
    if (!input) return c.json({ error: '请输入有效的 TMDB API Key 或 API Read Access Token' }, 400)
    let items: VideoTrendingItem[]
    try {
      items = await fetchWeek(input)
    } catch (err) {
      if (err instanceof Error && err.message === 'rejected') return c.json({ error: 'TMDB 未接受此密钥，请核对后重试' }, 400)
      return c.json({ error: '暂时无法验证 TMDB，请稍后重试。原配置已保留。' }, 502)
    }
    if (!items.length) return c.json({ error: 'TMDB 未返回可用的横版海报，原配置已保留。' }, 502)
    const status = await saveTmdb(c.env, input)
    cacheWeek(c, status.revision, items)
    return c.json(status)
  })
  admin.delete('/tmdb', async c => c.json(await saveTmdb(c.env, null)))
}

/** 一次拉取电影和剧集，不补请求详情或图片。边缘只保存整理过的展示数据。 */
export async function videoTrending(c: Context<VideoEnv>) {
  c.header('Cache-Control', 'public, max-age=60')
  const status = await tmdbStatus(c.env).catch(() => null)
  if (!status?.kind) return c.json({ items: [] })

  let data: VideoTrendingResponse | undefined
  try {
    const hit = await caches.default.match(cacheKey(status.revision))
    if (hit) data = await hit.json<VideoTrendingResponse>()
  } catch { /* 本地开发或边缘缓存不可用 */ }
  if (!data) {
    // 失败时短暂缓存空结果，避免故障期间每个访客都重复回源。不记录带密钥的请求或异常。
    const input = await tmdbCredential(c.env, status.revision).catch(() => null)
    if (!input) return c.json({ items: [] })
    const items = await fetchWeek(input).catch(() => [])
    data = { items }
    cacheWeek(c, status.revision, items)
  }
  if (data.items.length) c.header('Cache-Control', 'public, max-age=600, stale-while-revalidate=1800')
  return c.json(data)
}
