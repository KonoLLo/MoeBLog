import { computed, ref } from 'vue'
import { api } from '@/lib/api'
import { within } from '@/lib/mediaRuntime'
import { spotlightItems } from './videoSpotlight'
import type { VideoTrendingResponse, VideoTrendingItem } from '@shared/media/videoTrending'

export interface AnimeItem {
  id: string
  title: string
  cover: string | null
  score: number | null
  url: string | null
}

/** 豆瓣榜单：首页的热门分区。采集站只有片名没有热度，榜单告诉人现在什么火 */
interface DoubanItem {
  id: string
  title: string
  poster: string
  rate: string
  year: string
}

const DOUBAN_SECTIONS = [
  { title: '热门电影', type: 'movie', tag: '热门' },
  { title: '热门剧集', type: 'tv', tag: '热门' },
]

/** 首页的新番和豆瓣榜单在首次进入首页时并发加载。 */
export function useVideoFeeds(mountSignal: AbortSignal) {
  const loading = ref(true)
  const anime = ref<AnimeItem[]>([])
  const douban = ref<{ title: string; items: DoubanItem[] }[]>([])
  const trending = ref<VideoTrendingItem[]>([])
  const pendingTrending = ref(false)
  // 周榜未返回时只占位海报，避免先下载一张竖图再替换。下方栏目独立渲染。
  const spotlight = computed(() => pendingTrending.value ? [] : spotlightItems(trending.value, douban.value, anime.value))
  let currentRevision: string | null | undefined
  let requestId = 0

  async function loadTrending(revision: string | null = '') {
    if (currentRevision === revision || mountSignal.aborted) return
    currentRevision = revision
    const id = ++requestId
    trending.value = []
    pendingTrending.value = revision !== null
    if (revision === null) return
    try {
      const path = '/api/video/trending' + (revision ? '?v=' + encodeURIComponent(revision) : '')
      const data = await within(mountSignal, 6500, signal =>
        api<VideoTrendingResponse>(path, { signal }))
      if (!mountSignal.aborted && id === requestId && Array.isArray(data.items)) trending.value = data.items
    } catch { /* 不影响新番和豆瓣内容。 */ }
    finally { if (id === requestId) pendingTrending.value = false }
  }

  async function loadDouban(signal: AbortSignal) {
    await Promise.allSettled(DOUBAN_SECTIONS.map(async (s) => {
      const { list } = await api<{ list: DoubanItem[] }>(
        `/api/video/douban?type=${s.type}&tag=${encodeURIComponent(s.tag)}&limit=18`,
        { signal },
      )
      if (!signal.aborted && list.length) douban.value.push({ title: s.title, items: list })
    }))
  }

  /** 今日番剧时刻表。和视频分区各拉各的，不互相等 */
  async function loadAnime(signal?: AbortSignal) {
    try {
      const src = localStorage.getItem('moehub_anime_src') || 'bangumi'
      const d = await api<{ days: { weekday: number; items: AnimeItem[] }[] }>(
        '/api/extra/schedule?source=' + src,
        { signal },
      )
      if (signal?.aborted) return
      const wd = ((new Date().getDay() + 6) % 7) + 1
      const today = (d.days || []).find((x) => x.weekday === wd)
      anime.value = today?.items ?? []
    } catch {
      if (!signal?.aborted) anime.value = []
    }
  }

  let feedsStarted = false
  function loadHomeFeeds() {
    if (feedsStarted) return
    feedsStarted = true
    void Promise.allSettled([loadAnime(mountSignal), loadDouban(mountSignal)]).then(() => {
      if (!mountSignal.aborted) loading.value = false
    })
  }

  return { anime, douban, loading, loadHomeFeeds, spotlight, pendingTrending, loadTrending }
}
