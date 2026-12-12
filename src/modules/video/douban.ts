/**
 * 豆瓣榜单数据。首页的「热门」不来自采集站，而是豆瓣的榜单——
 * 采集站只有片名没有热度，榜单能告诉人现在什么火。
 * 豆瓣会校验 Referer，请求头必须带齐。
 */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36'

export interface DoubanItem {
  id: string
  title: string
  poster: string
  rate: string
  year: string
}

async function fetchDouban(url: string): Promise<any> {
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Referer: 'https://movie.douban.com/',
      Accept: 'application/json, text/plain, */*',
      Origin: 'https://movie.douban.com',
    },
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error(`豆瓣返回 ${res.status}`)
  return res.json()
}

const https = (u: unknown) => String(u ?? '').replace(/^http:/, 'https:')

/** 标签榜：热门、最新、豆瓣高分、IMDB高分等 */
export async function doubanTags(
  type: 'movie' | 'tv',
  tag: string,
  limit = 20,
  start = 0,
): Promise<DoubanItem[]> {
  const url = `https://movie.douban.com/j/search_subjects?type=${type}&tag=${encodeURIComponent(tag)}&sort=recommend&page_limit=${limit}&page_start=${start}`
  const data = await fetchDouban(url)

  return (data?.subjects ?? []).map((s: any) => ({
    id: String(s.id ?? ''),
    title: String(s.title ?? ''),
    poster: https(s.cover),
    rate: String(s.rate ?? ''),
    year: '',
  }))
}

/** 分类榜：院线热映、华语剧集这类更细的划分 */
export async function doubanCategory(
  kind: 'movie' | 'tv',
  category: string,
  type: string,
  limit = 20,
  start = 0,
): Promise<DoubanItem[]> {
  const url = `https://m.douban.com/rexxar/api/v2/subject/recent_hot/${kind}?start=${start}&limit=${limit}&category=${encodeURIComponent(category)}&type=${encodeURIComponent(type)}`
  const data = await fetchDouban(url)

  return (data?.items ?? []).map((s: any) => ({
    id: String(s.id ?? ''),
    title: String(s.title ?? ''),
    poster: https(s.pic?.normal ?? s.pic?.large),
    rate: s.rating?.value ? Number(s.rating.value).toFixed(1) : '',
    year: s.card_subtitle?.match(/(\d{4})/)?.[1] ?? '',
  }))
}

/** 首页要用的几个榜单 */
/** 首页要用的几个榜单。标签榜比 recent_hot 分类榜稳，后者经常返回空 */
export const DOUBAN_SECTIONS = [
  { title: '热门电影', type: 'movie', tag: '热门' },
  { title: '热门剧集', type: 'tv', tag: '热门' },
  { title: '豆瓣高分', type: 'movie', tag: '豆瓣高分' },
  { title: '最新电影', type: 'movie', tag: '最新' },
] as const
