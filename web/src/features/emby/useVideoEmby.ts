import { computed, nextTick, ref, shallowRef, watch, type Ref } from 'vue'
import { browse, nextUp, resumeItems, type EmbyItem } from './catalog'
import { useEmbyResource } from './useEmbyResource'
import { useEmbySession } from './useEmbySession'
import { historyRows, shelfRows } from './videoRows'

/** 只在管理员进入相关栏目后连接影库。同一视频页面切换栏目时复用连接和列表。 */
export function useVideoEmby(stage: Readonly<Ref<string>>, admin: Readonly<Ref<boolean>>) {
  const requested = ref(false)
  watch([stage, admin], ([page, authenticated]) => {
    if (!authenticated) requested.value = false
    else if (page === 'home' || page === 'history' || page === 'shelf') requested.value = true
  }, { immediate: true })
  const enabled = computed(() => admin.value && requested.value)
  const session = useEmbySession(enabled)
  const { client, follows, playing, phase, busy, error } = session
  const recent = useEmbyResource<EmbyItem[]>()
  const page = useEmbyResource<Awaited<ReturnType<typeof browse>>>()
  const next = useEmbyResource<Map<string, EmbyItem>>()
  const series = shallowRef<EmbyItem[]>([])
  const seriesId = ref('')
  const total = ref(0)
  const more = ref(false)
  let loaded = 0
  let lastAppend = false
  let top = 0

  function loadRecent() {
    const current = client.value
    if (current) void recent.load(signal => resumeItems(current, signal), true)
  }

  async function loadSeries(append = false) {
    const current = client.value
    if (!current) return
    const n = append ? loaded + 1 : 1
    // 退出播放、增删追剧时一次刷新已加载的范围，避免后面几页的内容和页码丢失。
    const count = append ? 1 : Math.max(1, loaded)
    lastAppend = append
    const result = await page.load(signal => browse(current, '', '', n, signal, true, count), true)
    if (!result || current !== client.value) return
    const unique = new Map((append ? series.value : []).map(item => [item.Id, item]))
    const previous = unique.size
    for (const item of result.items) unique.set(item.Id, item)
    series.value = [...unique.values()]
    loaded = n + count - 1
    if (result.pages) loaded = Math.min(loaded, result.pages)
    total.value = Math.max(result.total ?? 0, unique.size)
    more.value = unique.size > previous && (result.pages ? loaded < result.pages : result.hasNext)
    if (!series.value.length) next.reset()
    else if (!append) void next.load(signal => nextUp(current, signal), true)
  }

  function ensureLists() {
    if (!client.value) return
    if (stage.value === 'shelf' || stage.value === 'history') {
      if (!recent.data && !recent.pending) loadRecent()
    }
    if (stage.value === 'shelf' || stage.value === 'home') {
      if (!loaded && !page.pending) void loadSeries()
    }
  }

  watch(client, current => {
    seriesId.value = ''
    recent.reset()
    page.reset()
    next.reset()
    series.value = []
    total.value = loaded = 0
    more.value = false
    if (current) ensureLists()
  }, { flush: 'sync' })
  watch(stage, ensureLists)
  watch(() => follows.value?.revision.value, revision => {
    if (revision) void loadSeries()
  })
  function refresh() {
    if (!client.value || playing.value) return
    if (!recent.pending && (recent.data || stage.value === 'history' || stage.value === 'shelf')) loadRecent()
    if (loaded && !page.pending) void loadSeries()
  }
  watch(session.verified, refresh)
  watch(playing, (item, previous) => { if (previous && !item) refresh() })

  const history = computed(() => historyRows(recent.data || []))
  const shelf = computed(() => shelfRows(series.value, next.data || new Map(), history.value))
  const opened = computed(() => !!(seriesId.value || playing.value))
  const loading = computed(() => enabled.value && (phase.value === 'loading' || busy.value ||
    (stage.value === 'history' ? recent.pending : page.pending)))
  const failed = computed(() => enabled.value && (phase.value === 'unavailable' || !!error.value ||
    (stage.value === 'history' ? recent.failed : page.failed || next.failed || recent.failed)))
  function retry() {
    if (!client.value) void session.verify()
    else if (stage.value === 'history') loadRecent()
    else {
      if (recent.failed) loadRecent()
      if (page.failed) void loadSeries(lastAppend)
      else if (next.failed) {
        const current = client.value
        void next.load(signal => nextUp(current, signal), true)
      }
    }
  }

  function openSeries(item: EmbyItem) {
    if (!client.value || item.Type !== 'Series') return
    top = window.scrollY
    seriesId.value = item.Id
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  function closeSeries() {
    seriesId.value = ''
    void nextTick(() => window.scrollTo({ top, behavior: 'instant' }))
  }
  return { ...session, history, shelf, total, seriesId, opened, loading, failed, retry, more,
    openSeries, closeSeries, loadMore: () => { if (more.value && !page.pending) return loadSeries(true) } }
}
export type VideoEmby = ReturnType<typeof useVideoEmby>
