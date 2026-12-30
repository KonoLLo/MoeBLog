import { computed, nextTick, ref, shallowRef, watch, type Ref } from 'vue'
import { browse, hideFromResume, nextUp, resumeItems, seasons, type EmbyItem } from './catalog'
import { seasonLookups } from './seriesGroups'
import { readShelfCache, writeShelfCache, SEASON_TTL, SHELF_TTL, type ShelfSnapshot } from './shelfCache'
import { useEmbyResource } from './useEmbyResource'
import { useEmbySession } from './useEmbySession'
import { embyHistoryKey, historyRows, shelfRows, type EmbyHistoryRow } from './videoRows'

/** 只在管理员进入相关栏目后连接影库。同一视频页面切换栏目时复用连接和列表。 */
export function useVideoEmby(stage: Readonly<Ref<string>>, admin: Readonly<Ref<boolean>>) {
  const requested = ref(false)
  watch([stage, admin], ([page, authenticated]) => {
    if (!authenticated) requested.value = false
    else if (page === 'home' || page === 'history' || page === 'shelf') requested.value = true
  }, { immediate: true })
  const enabled = computed(() => admin.value && requested.value)
  const session = useEmbySession(enabled, true)
  const { client, follows, playing, phase, busy, error } = session
  const recent = useEmbyResource<EmbyItem[]>()
  let removing: typeof client.value
  const page = useEmbyResource<Awaited<ReturnType<typeof browse>>>()
  const next = useEmbyResource<Map<string, EmbyItem>>()
  const series = shallowRef<EmbyItem[]>([])
  const seriesId = ref('')
  const rawTotal = ref(0)
  const seasonLists = shallowRef(new Map<string, EmbyItem[]>())
  const more = ref(false)
  let loaded = 0
  let fetchedAt = 0
  let partialNext = false
  let cachedSeasons: ShelfSnapshot['seasons'] = new Map()
  let lastAppend = false
  let top = 0

  // 只在当前连接的收藏列表和下一集都已成功返回后保存，不用半份数据覆盖上一次快照。
  function saveCache() {
    const current = client.value
    if (!current || !enabled.value || playing.value || !fetchedAt || page.pending || next.pending || next.failed) return
    writeShelfCache(current, session.selected.value, {
      at: fetchedAt, series: series.value, total: rawTotal.value, pages: loaded, more: more.value,
      next: next.data ?? new Map(), seasons: cachedSeasons,
    })
  }

  function loadRecent() {
    const current = client.value
    if (current && current !== removing) void recent.load(signal => resumeItems(current, signal), true)
  }

  async function loadNext(renew: boolean) {
    const current = client.value
    if (!current) return
    const previous = next.data
    const result = await next.load(signal => nextUp(current, signal), true)
    if (current !== client.value) return
    if (!result) {
      if (next.failed) next.data = previous
      return
    }
    if (renew) fetchedAt = Date.now()
    partialNext = false
    saveCache()
  }

  async function loadSeries(append = false) {
    const current = client.value
    if (!current) return
    if (next.pending) next.reset()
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
    rawTotal.value = Math.max(result.total ?? 0, unique.size)
    more.value = unique.size > previous && (result.pages ? loaded < result.pages : result.hasNext)
    if (!series.value.length) {
      next.reset()
      fetchedAt = Date.now()
    } else if (!append || partialNext) {
      // 快照只保存已加载收藏的下一集。首次翻到新页时补齐，原列表时间不顺延。
      await loadNext(!append)
      return
    }
    saveCache()
  }

  function ensureLists() {
    if (!client.value) return
    if (stage.value === 'shelf' || stage.value === 'history') {
      if (!recent.data && !recent.pending) loadRecent()
    }
    if (stage.value === 'shelf' || stage.value === 'home') {
      if ((!loaded || Date.now() - fetchedAt >= SHELF_TTL) && !page.pending && !next.pending) void loadSeries()
    }
  }

  watch(client, current => {
    seriesId.value = ''
    recent.reset()
    page.reset()
    next.reset()
    series.value = []
    rawTotal.value = loaded = fetchedAt = 0
    partialNext = false
    cachedSeasons = new Map()
    seasonLists.value = new Map()
    more.value = false
    if (!current) return
    // client 只会在后台身份、影库和账号均确认后建立。先绘制快照，过期才在后台重取。
    const saved = readShelfCache(current, session.selected.value)
    if (saved) {
      fetchedAt = saved.at
      loaded = saved.pages
      rawTotal.value = saved.total
      more.value = saved.more
      next.data = saved.next
      partialNext = saved.more
      cachedSeasons = saved.seasons
      seasonLists.value = new Map([...cachedSeasons].map(([id, entry]) => [id, entry.items]))
      series.value = saved.series
    }
    ensureLists()
  }, { flush: 'sync' })
  // 同名追剧缺少季号时才查季表，季表缓存的有效期独立于追剧列表。
  watch(series, (items, _, cleanup) => {
    const current = client.value
    if (!current || page.pending) return
    const queue = seasonLookups(items).filter(item => {
      const cached = cachedSeasons.get(item.Id)
      return !cached || Date.now() - cached.at >= SEASON_TTL
    })
    if (!queue.length) return
    const run = new AbortController()
    cleanup(() => run.abort())
    const load = async () => {
      while (queue.length && !run.signal.aborted) {
        const item = queue.shift()!
        try {
          const result = await seasons(current, item.Id, run.signal)
          if (run.signal.aborted || current !== client.value) return
          cachedSeasons.set(item.Id, { at: Date.now(), items: result })
          seasonLists.value = new Map(seasonLists.value).set(item.Id, result)
        } catch { /* 查不到季号时沿用影库原始记录。 */ }
      }
    }
    void Promise.all([load(), load()]).then(() => {
      if (!run.signal.aborted && current === client.value) saveCache()
    })
  })
  watch(stage, ensureLists)
  watch(() => follows.value?.revision.value, revision => {
    if (revision) {
      fetchedAt = 0
      void loadSeries()
    }
  })
  function refreshShelf() {
    if (!client.value || playing.value) return
    if (recent.data || stage.value === 'history' || stage.value === 'shelf') loadRecent()
    return loadSeries()
  }
  watch(session.verified, () => {
    if (!client.value || playing.value) return
    if (recent.data && !recent.pending && (stage.value === 'history' || stage.value === 'shelf')) loadRecent()
    ensureLists()
  })
  watch(playing, (item, previous) => {
    if (previous && !item && client.value) {
      fetchedAt = 0
      void refreshShelf()
    }
  })

  const history = computed(() => historyRows(recent.data || []))
  // Emby 隐藏后剩余记录会前移。清空时每批重新读第一页，单条只处理对应的剧。
  async function removeHistory(target?: EmbyHistoryRow) {
    const current = client.value
    const previous = recent.data
    if (!current || !previous || !enabled.value || playing.value || current === removing || recent.pending ||
        (target && !history.value.includes(target))) {
      throw new Error('Emby 记录已变化，请重新选择')
    }
    const removed = new Set<string>()
    let failure = ''
    let refreshFailed = false
    removing = current
    try {
      const updated = await recent.load(async signal => {
        let batch = previous
        while (batch.length) {
          const ids = new Set(batch.filter(item => !target || embyHistoryKey(item) === target.key).map(item => item.Id))
          if (!ids.size) break
          if ([...ids].some(id => removed.has(id))) {
            failure = 'Emby 仍返回已移除的记录，请稍后重试'
            break
          }
          try {
            for (const id of ids) {
              signal.throwIfAborted()
              await hideFromResume(current, id, signal)
              removed.add(id)
            }
          } catch (error) {
            signal.throwIfAborted()
            failure = error instanceof Error ? error.message : 'Emby 移除失败'
            return batch.filter(item => !removed.has(item.Id))
          }
          try {
            batch = await resumeItems(current, signal)
          } catch {
            signal.throwIfAborted()
            refreshFailed = true
            failure = 'Emby 刷新列表失败，请稍后重试'
            return batch.filter(item => !removed.has(item.Id))
          }
        }
        return batch
      }, true)
      if (!updated || current !== client.value) return false
      if (refreshFailed) recent.failed = true
      if (failure) throw new Error(removed.size ? '部分记录未能确认。' + failure : failure)
      return true
    } finally {
      if (removing === current) removing = undefined
    }
  }

  const shelf = computed(() => shelfRows(series.value, next.data || new Map(), history.value, seasonLists.value))
  const total = computed(() => rawTotal.value - series.value.length + shelf.value.length)
  const related = computed(() => shelf.value.find(row =>
    row.seasons?.some(part => part.item.emby.Id === seriesId.value))?.seasons)
  const options = computed(() => related.value?.map(part => ({ id: part.item.emby.Id, label: part.label })))
  function switchSeason(id: string) {
    const part = related.value?.find(part => part.item.emby.Id === id)
    if (part) openSeries(part.item.emby)
  }
  const opened = computed(() => !!(seriesId.value || playing.value))
  const loading = computed(() => enabled.value && (phase.value === 'loading' || busy.value ||
    (stage.value === 'history' ? recent.pending : page.pending || next.pending)))
  const failed = computed(() => enabled.value && (phase.value === 'unavailable' || !!error.value ||
    (stage.value === 'history' ? recent.failed : page.failed || next.failed || recent.failed)))
  function retry() {
    if (!client.value) void session.verify()
    else if (stage.value === 'history') loadRecent()
    else {
      if (recent.failed) loadRecent()
      if (page.failed) void loadSeries(lastAppend)
      else if (next.failed) void loadNext(!lastAppend)
    }
  }

  function openSeries(item: EmbyItem) {
    if (!client.value || item.Type !== 'Series') return
    if (!seriesId.value) top = window.scrollY
    seriesId.value = item.Id
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  function closeSeries() {
    seriesId.value = ''
    void nextTick(() => window.scrollTo({ top, behavior: 'instant' }))
  }
  return { ...session, history, removeHistory, shelf, total, seriesId, opened, loading, failed, retry, more, options, switchSeason, seasonLists,
    openSeries, closeSeries, refreshShelf,
    loadMore: () => { if (more.value && !page.pending && !next.pending) return loadSeries(true) } }
}
export type VideoEmby = ReturnType<typeof useVideoEmby>
