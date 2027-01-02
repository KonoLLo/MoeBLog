/**
 * 豆瓣榜单数据。首页的「热门」不来自采集站，而是豆瓣的榜单——
 * 采集站只有片名没有热度，榜单能告诉人现在什么火。
 * 豆瓣会校验 Referer，请求头必须带齐。
 */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36'

interface DoubanItem {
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

// 榜单的 cover 是竖版海报，轮播单独按同一条目的 ID 查询剧照。
export async function doubanStill(type: 'movie' | 'tv', id: string) {
  const res = await fetch(`https://m.douban.com/rexxar/api/v2/${type}/${id}/photos?count=24`, {
    headers: { 'User-Agent': UA, Referer: 'https://m.douban.com/' },
    signal: AbortSignal.timeout(4000),
    redirect: 'manual',
  })
  if (!res.ok) throw Error('剧照暂不可用')
  type Photo = { owner_uri?: string; image?: { is_animated?: boolean; large?: { width: number; height: number; url: string } } }
  const { photos } = await res.json<{ photos: Photo[] }>()
  let best = ''
  let diff = Infinity
  for (const photo of photos) {
    const pic = photo.image?.large
    if (!pic || photo.image?.is_animated || photo.owner_uri !== `douban://douban.com/${type}/${id}`) continue
    if (!/^https:\/\/img\d*\.doubanio\.com\/view\/photo\/l\/public\/p\d+\.(?:jpg|webp|png)$/.test(pic.url)) continue
    const ratio = pic.width / pic.height
    if (pic.width < 720 || ratio < 1.5 || ratio > 2.55 || Math.abs(ratio - 2) >= diff) continue
    diff = Math.abs(ratio - 2)
    best = pic.url
  }
  return best
}
