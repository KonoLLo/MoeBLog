/**
 * 番剧时刻表数据源。
 * Bangumi 的 calendar 接口直接返回一周七天的番剧，是最省事的选择。
 * AniList 走 GraphQL，作为备选。
 */

export interface ScheduleItem {
  id: string
  title: string
  cover: string | null
  score: number | null
  airDate: string | null
  url: string | null
  watchers: number | null
}

export interface ScheduleDay {
  weekday: number
  label: string
  items: ScheduleItem[]
}

const WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

/** 默认 Bangumi 代理：浏览器直连 lain.bgm.tv 经常不通，/calendar 和图片路径都兼容 */
export const DEFAULT_BANGUMI_PROXY = 'https://livechart.hidekk.cn'

/** 官方 CDN 域可能换成 r.bgm.tv / 子域，只有 Bangumi 系图片才交给代理 */
const BANGUMI_IMAGE_HOST = /(^|\.)(bgm\.tv|bangumi\.tv|chii\.in)$/i

/** Bangumi 的图片 CDN 是 http，换成 https 避免混合内容被拦 */
function https(u: unknown): string | null {
  if (typeof u !== 'string' || !u) return null
  return u.replace(/^http:\/\//i, 'https://')
}

/** 把 Bangumi 图片拼到代理的 /<原图地址> 路径上；其他站点图片保持直连 */
export function proxyBangumiCover(cover: string | null, proxyBase: string): string | null {
  if (!cover) return null
  const base = proxyBase.trim().replace(/\/+$/, '')
  if (!base) return cover
  try {
    const u = new URL(cover)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return cover
    if (!BANGUMI_IMAGE_HOST.test(u.hostname)) return cover
  } catch {
    return cover
  }
  return `${base}/${cover}`
}

/**
 * @param apiBase 数据源地址。可以是官方 api.bgm.tv，也可以是自建代理
 *                （代理会把 /calendar 转发到 api.bgm.tv/calendar）
 */
export async function fetchBangumi(apiBase = DEFAULT_BANGUMI_PROXY): Promise<ScheduleDay[]> {
  const base = apiBase.trim().replace(/\/+$/, '') || DEFAULT_BANGUMI_PROXY
  const res = await fetch(`${base}/calendar`, {
    headers: { Accept: 'application/json', 'User-Agent': 'MoeBLog/1.0' },
    signal: AbortSignal.timeout(12_000),
  })
  if (!res.ok) throw new Error(`Bangumi 返回 ${res.status}`)

  const data = (await res.json()) as Array<{
    weekday?: { id?: number; cn?: string }
    items?: Array<Record<string, any>>
  }>

  if (!Array.isArray(data)) throw new Error('Bangumi 返回格式不对')

  return data.map((day) => {
    const weekday = Number(day.weekday?.id ?? 1)
    const items: ScheduleItem[] = (day.items ?? []).slice(0, 40).map((it) => ({
      id: String(it.id ?? ''),
      title: String(it.name_cn || it.name || '未命名'),
      cover: https(it.images?.large ?? it.images?.common ?? it.images?.medium),
      score: typeof it.rating?.score === 'number' ? it.rating.score : null,
      airDate: typeof it.air_date === 'string' ? it.air_date : null,
      url: https(it.url),
      watchers: typeof it.collection?.doing === 'number' ? it.collection.doing : null,
    }))

    return { weekday, label: WEEK[weekday - 1] ?? day.weekday?.cn ?? '', items }
  })
}

const ANILIST_QUERY = `query ($season: MediaSeason, $year: Int) {
  Page(page: 1, perPage: 50) {
    media(season: $season, seasonYear: $year, type: ANIME, sort: POPULARITY_DESC, isAdult: false) {
      id
      title { native romaji english }
      coverImage { large }
      averageScore
      episodes
      season
      seasonYear
      countryOfOrigin
      airingSchedule(notYetAired: false, perPage: 1) { nodes { airingAt episode } }
    }
  }
}`

function currentSeason(): { season: string; year: number } {
  const now = new Date()
  const m = now.getUTCMonth() + 1
  const y = now.getUTCFullYear()
  if (m <= 3) return { season: 'WINTER', year: y }
  if (m <= 6) return { season: 'SPRING', year: y }
  if (m <= 9) return { season: 'SUMMER', year: y }
  return { season: 'FALL', year: y }
}

export async function fetchAniList(): Promise<ScheduleDay[]> {
  const { season, year } = currentSeason()

  const res = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: ANILIST_QUERY, variables: { season, year } }),
    signal: AbortSignal.timeout(12_000),
  })
  if (!res.ok) throw new Error(`AniList 返回 ${res.status}`)

  const json = (await res.json()) as { data?: { Page?: { media?: Array<Record<string, any>> } } }
  const media = json.data?.Page?.media ?? []

  const days: ScheduleDay[] = WEEK.map((label, i) => ({ weekday: i + 1, label, items: [] }))

  for (const m of media) {
    const airing = m.airingSchedule?.nodes?.[0]?.airingAt
    if (!airing) continue
    // AniList 的时间戳是 UTC，按 UTC 星期分组
    const wd = ((new Date(airing * 1000).getUTCDay() + 6) % 7) + 1
    days[wd - 1].items.push({
      id: String(m.id),
      title: String(m.title?.native || m.title?.romaji || m.title?.english || '未命名'),
      cover: m.coverImage?.large ?? null,
      score: typeof m.averageScore === 'number' ? Math.round(m.averageScore) / 10 : null,
      airDate: new Date(airing * 1000).toISOString().slice(0, 10),
      url: `https://anilist.co/anime/${m.id}`,
      watchers: null,
    })
  }

  return days
}

export const SCHEDULE_SOURCES = ['bangumi', 'anilist'] as const
export type ScheduleSource = (typeof SCHEDULE_SOURCES)[number]
