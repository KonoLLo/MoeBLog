import type { VideoTrendingItem } from '@shared/media/videoTrending'
import type { AnimeItem } from './useVideoFeeds'

export interface SpotlightItem {
  key: string
  name: string
  art: string
  source: string
  meta: string
  overview?: string
  href?: string
  anime?: AnimeItem
}

type Section = { title: string; items: { id: string; title: string; poster: string; rate: string; year: string }[] }

export function spotlightItems(trending: VideoTrendingItem[], douban: Section[], anime: AnimeItem[], animeTitle = '新番放送') {
  const picks: SpotlightItem[] = trending.slice(0, 6).map(it => ({
    key: 'tmdb-' + it.type + '-' + it.id, name: it.title, art: it.backdrop, source: 'TMDB 本周热门',
    overview: it.overview, href: 'https://www.themoviedb.org/' + it.type + '/' + it.id,
    meta: [it.type === 'tv' ? '剧集' : '电影', it.year, it.rating && '★ ' + it.rating.toFixed(1)].filter(Boolean).join('  ·  '),
  }))
  if (picks.length) return picks

  // 缺少 TMDB 配置时直接复用首屏已有的条目和图片地址。
  const fallback: SpotlightItem[] = []
  for (let i = 0; i < 6; i++) {
    for (const group of douban) {
      const it = group.items[i]
      if (!it?.title || !it.poster) continue
      fallback.push({
        key: 'douban-' + it.id, name: it.title, source: '豆瓣 · ' + group.title,
        art: '/api/video/douban/img?url=' + encodeURIComponent(it.poster),
        meta: [it.year, Number(it.rate) > 0 && '★ ' + it.rate].filter(Boolean).join('  ·  '),
      })
    }
    const it = anime[i]
    if (it?.title && it.cover) fallback.push({
      key: 'anime-' + it.id, name: it.title, source: animeTitle, art: it.cover, anime: it,
      meta: it.score ? '★ ' + it.score : '',
    })
    if (fallback.length >= 6) break
  }
  return fallback.slice(0, 6)
}
