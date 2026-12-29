import { getCurrentScope, onScopeDispose, ref, shallowRef } from 'vue'
import type { EmbyClient } from './client'
import { episodes, itemDetail, type EmbyItem } from './catalog'

export function useEmbyEpisodes(client: EmbyClient, initial: EmbyItem) {
  const current = shallowRef(initial)
  const items = shallowRef([initial])
  const busy = ref(false)
  const error = ref('')
  const hasMore = ref(false)
  const controller = new AbortController()
  const { signal } = controller
  const series = ref(initial.SeriesId)
  let season = initial.SeasonId || initial.ParentIndexNumber
  let page = 0
  let pending: Promise<void> | undefined
  let retryFrom: string | undefined
  let selection = 0
  // 续播可能从第几百集开始。首批按页追加，续播位置按需向后取，避免跨过未加载的集数。
  const loaded = new Map<string, EmbyItem>()
  const nearby = new Map([[initial.Id, initial]])

  if (getCurrentScope()) onScopeDispose(() => controller.abort())

  async function request(startItemId?: string) {
    busy.value = true
    error.value = ''
    try {
      if (!series.value || season == null) {
        const info = await itemDetail(client, initial.Id, signal)
        if (signal.aborted) return
        series.value ||= info.SeriesId
        season ??= info.SeasonId || info.ParentIndexNumber
        if (!series.value || season == null) throw new Error('缺少剧集信息')
      }
      const batch = await episodes(client, series.value, season, startItemId ? 1 : page + 1, signal, startItemId)
      if (signal.aborted) return
      if (startItemId) {
        const index = batch.items.findIndex(item => item.Id === startItemId)
        if (index < 0) throw new Error('未定位到当前集')
        for (const item of batch.items.slice(index + 1)) nearby.set(item.Id, item)
      } else {
        page++
        for (const item of batch.items) loaded.set(item.Id, item)
        hasMore.value = batch.pages > 0 ? page < batch.pages : batch.hasNext
      }
      const unique = new Map([...loaded, ...nearby])
      unique.set(current.value.Id, current.value)
      items.value = [...unique.values()]
      retryFrom = undefined
    } catch {
      if (!signal.aborted && (!startItemId || current.value.Id === startItemId)) {
        retryFrom = startItemId
        error.value = '选集加载失败，请重试'
      }
    } finally {
      busy.value = false
      pending = undefined
    }
  }

  function enqueue(startItemId?: string): Promise<void> {
    if (pending) return pending
    if (initial.Type !== 'Episode' || signal.aborted) return Promise.resolve()
    pending = request(startItemId)
    return pending
  }

  function load(): Promise<void> {
    if (page && !error.value) return pending ?? Promise.resolve()
    return enqueue(retryFrom)
  }

  function more(): Promise<void> {
    return hasMore.value ? enqueue() : Promise.resolve()
  }

  function select(index: number) {
    const item = items.value[index]
    if (!Number.isInteger(index) || !item || signal.aborted) return false
    selection++
    if (current.value.Id === item.Id) return false
    if (retryFrom) {
      retryFrom = undefined
      error.value = ''
    }
    current.value = item
    return true
  }

  async function next(): Promise<boolean> {
    if (initial.Type !== 'Episode' || signal.aborted) return false
    const token = ++selection
    const id = current.value.Id
    if (pending) await pending
    if (token !== selection || signal.aborted || !page) return false
    const index = items.value.findIndex(item => item.Id === id)
    const detached = index >= loaded.size
    if (detached && index === items.value.length - 1 && hasMore.value) {
      await enqueue(id)
    } else if (index === loaded.size - 1 && hasMore.value) {
      await more()
    }
    if (token !== selection || signal.aborted) return false
    const at = items.value.findIndex(item => item.Id === id)
    if (at < 0 || at === loaded.size - 1) return false
    return select(at + 1)
  }

  void load()
  return { current, series, items, busy, error, load, more, hasMore, select, next }
}
