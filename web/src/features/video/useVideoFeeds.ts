import { computed, ref, shallowRef } from 'vue'
import { api } from '@/lib/api'
import { within } from '@/lib/mediaRuntime'
import { spotlightItems } from './videoSpotlight'
import { readVideoSetting } from './videoHistory'
import type { VideoTrendingResponse, VideoTrendingItem } from '@shared/media/videoTrending'

export interface AnimeItem {
  id: string
  title: string
  cover: string | null
  score: number | null
  url: string | null
}

export interface AnimeDay {
  weekday: number
  label: string
  items: AnimeItem[]
}

const weekdays = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const currentWeekday = () => new Date().getDay() || 7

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
  const today = ref(currentWeekday())
  const schedule = shallowRef<AnimeDay[]>([])
  const scheduleLoading = ref(false)
  const scheduleError = ref('')
  const week = computed(() => weekdays.map((label, i) => ({
    weekday: i + 1, label,
    items: schedule.value.find(day => day.weekday === i + 1)?.items ?? [],
  })))
  const todaySchedule = computed(() => week.value[today.value - 1])
  const anime = computed(() => todaySchedule.value.items)
  const animeTitle = computed(() => '新番放送 · ' + todaySchedule.value.label)
  const douban = ref<{ type: string; title: string; items: DoubanItem[] }[]>([])
  const trending = ref<VideoTrendingItem[]>([])
  const pendingTrending = ref(false)
  // 周榜未返回时只占位海报，避免先下载一张竖图再替换。下方栏目独立渲染。
  const spotlight = computed(() => pendingTrending.value ? [] : spotlightItems(trending.value, douban.value, anime.value, animeTitle.value))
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
      if (!signal.aborted && list.length) douban.value.push({ type: s.type, title: s.title, items: list })
    }))
  }

  /** 精选和时刻表共用整周数据。只在用户主动重试时重新请求。 */
  let scheduleRequest: Promise<void> | undefined
  function loadSchedule(retry = false) {
    if (mountSignal.aborted) return
    today.value = currentWeekday()
    if (!scheduleRequest || (retry && !scheduleLoading.value)) scheduleRequest = fetchSchedule()
    return scheduleRequest
  }

  async function fetchSchedule() {
    scheduleLoading.value = true
    scheduleError.value = ''
    try {
      const source = readVideoSetting('moehub_anime_src') === 'anilist' ? 'anilist' : 'bangumi'
      const { days } = await within(mountSignal, 15000, signal =>
        api<{ days: AnimeDay[] }>('/api/extra/schedule?source=' + source, { signal }))
      if (mountSignal.aborted) return
      if (!Array.isArray(days) || days.some(day => !Array.isArray(day?.items))) throw new Error()
      schedule.value = days
    } catch {
      if (!mountSignal.aborted) scheduleError.value = '番剧时刻表加载失败，请稍后重试。'
    } finally {
      scheduleLoading.value = false
    }
  }

  let feedsStarted = false
  function loadHomeFeeds() {
    const weekly = loadSchedule()
    if (feedsStarted) return
    feedsStarted = true
    void Promise.allSettled([weekly, loadDouban(mountSignal)]).then(() => {
      if (!mountSignal.aborted) loading.value = false
    })
  }

  return {
    anime, animeTitle, douban, loading, loadHomeFeeds, spotlight, pendingTrending, loadTrending,
    week, todaySchedule, scheduleLoading, scheduleError, loadSchedule,
  }
}
