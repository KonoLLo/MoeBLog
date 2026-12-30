import { ref, shallowReactive } from 'vue'
import { clearEmbyShelfCache } from '@/lib/embyShelfStorage'
import { itemDetail, seriesId, setFavorite, type EmbyItem } from './catalog'
import type { EmbyClient } from './client'

interface State {
  followed?: boolean
  busy?: boolean
  failed?: boolean
}

// 详情和播放器共享本次连接的追剧状态。切服、退出时连同未完成的请求一起丢弃。
export function createEmbyFollows(client: EmbyClient) {
  const lifetime = new AbortController()
  const { signal } = lifetime
  const states = shallowReactive(new Map<string, State>())
  const revision = ref(0)

  async function load(item: EmbyItem) {
    const id = seriesId(item)
    if (!id || signal.aborted || states.get(id)?.busy) return
    const detail = item.Type === 'Series' && item.UserData ? item : undefined
    if (!detail && states.get(id)?.followed != null) return
    states.set(id, { busy: true })
    try {
      const series = detail ?? await itemDetail(client, id, signal)
      if (signal.aborted) return
      if (series.Type !== 'Series' || !series.UserData) throw Error('缺少剧集状态')
      states.set(id, { followed: series.UserData.IsFavorite === true })
    } catch {
      if (!signal.aborted) states.set(id, { failed: true })
    }
  }

  async function toggle(item: EmbyItem) {
    const id = seriesId(item)
    if (!id || signal.aborted) return
    const state = states.get(id)
    if (state?.followed == null || state.busy) return
    const followed = state.followed
    states.set(id, { followed, busy: true })
    try {
      await setFavorite(client, id, !followed, signal)
      if (signal.aborted) return
      clearEmbyShelfCache()
      states.set(id, { followed: !followed })
      revision.value++
    } catch {
      if (!signal.aborted) states.set(id, { followed, failed: true })
    }
  }

  function dispose() {
    lifetime.abort()
    states.clear()
  }
  return { states, revision, load, toggle, dispose }
}

export type EmbyFollows = ReturnType<typeof createEmbyFollows>
