import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { videoBookmark, videoShelfKey as key, type VideoShelfItem } from '@shared/media/videoShelf'
import { confirmDialog } from '@/lib/confirm'
import { within } from '@/lib/mediaRuntime'
import type { useOwnerProgress } from '@/lib/ownerProgress'
import { loadSearchLevels, type SourceLevels } from '@/lib/sourceSearch'
import { toast } from '@/lib/toast'
import type { ProgressItem } from './videoHistory'
import { checkShelfVideo, matchesReplacement, sameShelfVideo, videoShelfPageSize, type ShelfDetail } from './videoShelfCheck'
import { titleKey } from './videoEdition'
import { groupPublicSeasons } from './seasonGroups'

export type { VideoShelfItem } from '@shared/media/videoShelf'
type Owner = ReturnType<typeof useOwnerProgress<ProgressItem>>
type Source = Pick<VideoShelfItem, 'siteId' | 'vodId'>
type Edit = { key: string; value: VideoShelfItem | null }
const storageKey = 'moe.shelf.video'

function readGuest() {
  const data = JSON.parse(localStorage.getItem(storageKey) || '[]')
  if (!Array.isArray(data)) throw Error()
  return data.map(videoBookmark).filter((item): item is VideoShelfItem => !!item)
}

export function useVideoShelf(owner: Owner, history: Ref<ProgressItem[]>, levels: Ref<SourceLevels>) {
  const items = shallowRef<VideoShelfItem[]>([])
  const index = computed(() => new Map(items.value.map(row => [key(row), row])))
  const busy = ref(false)
  const report = ref('')
  const failures = ref(new Set<string>())
  let controller: AbortController | undefined
  let session = 0

  function canSave(source: Source | null) {
    return !!source && owner.mode.value !== 'checking' && levels.value.get(source.siteId) === false
  }
  // 站点列表比追剧晚到、或重建后编号改变时，收藏仍然存在。明确标为特殊的来源不放到首页。
  function canDisplay(source: Source) {
    return owner.mode.value !== 'checking' && levels.value.get(source.siteId) !== true
  }
  function has(source: Source | null) { return !!source && index.value.has(key(source)) }
  const displayItems = computed(() => groupPublicSeasons(items.value, item => {
    const last = progress(item)
    return last ? history.value.length - history.value.indexOf(last) : 0
  }))
  const updates = computed(() => displayItems.value.filter(item => item.newEpisodes > 0 && canDisplay(item))
    .sort((a, b) => b.updatedAt - a.updatedAt))
  function progress(item: Pick<ShelfDetail, 'siteName' | 'vodId' | 'name' | 'year'> | null) {
    if (!item || owner.mode.value === 'checking') return
    return history.value.find(entry => entry.site_name === item.siteName && entry.video_id === item.vodId &&
      (!entry.title || titleKey(entry.title) === titleKey(item.name)) &&
      (!entry.edition?.year || !item.year || entry.edition.year === item.year))
  }

  function reload() {
    if (owner.active.value) items.value = owner.videoShelf.value
    else if (owner.mode.value === 'guest') {
      try { items.value = readGuest() } catch { items.value = [] }
    } else items.value = []
  }
  function cancel() { controller?.abort() }
  watch(owner.mode, () => {
    ++session
    cancel()
    failures.value.clear()
    report.value = ''
    reload()
  }, { immediate: true, flush: 'sync' })
  watch(owner.videoShelf, reload, { flush: 'sync' })
  function onStorage(event: StorageEvent) {
    if (owner.mode.value === 'guest' && (event.key === storageKey || event.key === null)) reload()
  }
  window.addEventListener('storage', onStorage)
  onScopeDispose(() => {
    ++session
    cancel()
    window.removeEventListener('storage', onStorage)
  })

  // 本机写入前重读最新数据。云端仅提交改动的条目，避免查更覆盖刚改的分组或重新加入已删除的条目。
  function commit(build: (latest: Map<string, VideoShelfItem>) => Edit[]) {
    if (owner.mode.value === 'checking') return false
    try {
      const latest = new Map((owner.active.value ? items.value : readGuest()).map(row => [key(row), row]))
      const changes: Edit[] = []
      for (const edit of build(latest)) {
        if (edit.value === null) latest.delete(edit.key)
        else {
          const clean = videoBookmark(edit.value)
          if (!clean || key(clean) !== edit.key) throw Error()
          if (JSON.stringify(clean) === JSON.stringify(latest.get(edit.key))) continue
          edit.value = clean
          latest.set(edit.key, clean)
        }
        changes.push(edit)
      }
      if (!changes.length) return false
      const next = [...latest.values()].sort((a, b) => b.addedAt - a.addedAt)
      if (owner.active.value) {
        if (!owner.saveShelf(changes)) return false
        owner.videoShelf.value = next
      } else {
        localStorage.setItem(storageKey, JSON.stringify(next))
        items.value = next
      }
      return true
    } catch {
      toast(owner.active.value ? '追剧信息无效，未能保存' : '追剧保存失败，请检查本机存储空间和影片信息', 'err')
      return false
    }
  }

  async function relink(item: VideoShelfItem, detail: ShelfDetail) {
    if (levels.value.has(item.siteId) || !canSave(detail) || !matchesReplacement(item, detail) ||
      has(detail) || index.value.get(key(item))?.addedAt !== item.addedAt) return false
    if (owner.active.value) return owner.relinkVideo(item, detail.siteId)
    return commit(latest => {
      const saved = latest.get(key(item))
      if (!saved || saved.addedAt !== item.addedAt || latest.has(key(detail)) || !matchesReplacement(saved, detail)) return []
      return [{ key: key(item), value: null }, { key: key(detail), value: { ...saved, siteId: detail.siteId } }]
    })
  }

  function edit(item: VideoShelfItem, patch: { status: VideoShelfItem['status']; group?: string }) {
    if (!canSave(item)) return false
    const group = patch.group?.trim()
    if (item.status === patch.status && (group === undefined || item.group === group)) return true
    const id = key(item)
    return commit(latest => {
      const row = latest.get(id)
      if (!row || row.addedAt !== item.addedAt) return []
      return [{ key: id, value: { ...row, status: patch.status, group: group ?? row.group } }]
    })
  }

  async function remove(item: VideoShelfItem) {
    const before = session
    const id = key(item)
    const ok = await confirmDialog({ title: '移出我的追剧', text: '移出《' + item.name + '》？观看历史会保留。',
      okText: '移出', danger: true })
    if (!ok || before !== session) return false
    const saved = commit(latest => latest.get(id)?.addedAt === item.addedAt ? [{ key: id, value: null }] : [])
    if (saved) toast('已移出我的追剧', 'ok')
    return saved
  }

  async function toggle(detail: ShelfDetail | null) {
    if (!detail) return false
    const id = key(detail)
    const previous = index.value.get(id)
    if (previous) return remove(previous)
    if (!canSave(detail)) {
      toast('仅支持已启用的普通视频源', 'info')
      return false
    }
    const now = Date.now()
    const recent = progress(detail)
    const saved = commit(latest => latest.has(id) ? [] : [{ key: id, value: {
      siteId: detail.siteId, vodId: detail.vodId, siteName: detail.siteName, name: detail.name,
      pic: detail.pic || recent?.cover || null, year: String(detail.year || ''), episodeCount: detail.episodes.length,
      status: recent ? 'watching' : 'want', group: '', addedAt: now, updatedAt: now, newEpisodes: 0,
    } }])
    if (saved) toast('已加入我的追剧', 'ok')
    return saved
  }

  function updated(row: VideoShelfItem, detail: ShelfDetail, opened: boolean) {
    // 较短的备用线路或上游临时缺集不降低已知集数，避免下次恢复被误报为更新。
    const delta = Math.max(0, detail.episodes.length - row.episodeCount)
    const newEpisodes = opened && detail.episodes.length >= row.episodeCount ? 0 : row.newEpisodes + delta
    if (!delta && row.newEpisodes === newEpisodes && row.siteName === detail.siteName &&
        (row.pic || !detail.pic) && (row.year || !detail.year)) return null
    return { ...row, siteName: detail.siteName, pic: row.pic || detail.pic || null,
      year: row.year || String(detail.year || ''), episodeCount: row.episodeCount + delta, newEpisodes,
      updatedAt: delta ? Date.now() : row.updatedAt }
  }
  function observe(detail: ShelfDetail | null) {
    if (!detail) return
    const id = key(detail)
    if (owner.deferUntilChecked('video-shelf:' + id, () => observe(detail))) return
    if (!canSave(detail) || !has(detail)) return
    let delta = 0
    const saved = commit(latest => {
      const row = latest.get(id)
      if (!row || !sameShelfVideo(row, detail)) return []
      const value = updated(row, detail, true)
      if (!value) return []
      delta = value.episodeCount - row.episodeCount
      return [{ key: id, value }]
    })
    if (saved && delta > 0) toast('《' + detail.name + '》新增 ' + delta + ' 集', 'info')
  }

  async function check(requested: VideoShelfItem[]) {
    if (busy.value || owner.mode.value === 'checking' || !requested.length || requested.length > videoShelfPageSize) return
    const queue = [...new Set(requested.map(key))].map(id => index.value.get(id)).filter((row): row is VideoShelfItem => !!row)
    if (!queue.length) return
    const before = session
    const run = controller = new AbortController()
    const found = new Map<VideoShelfItem, ShelfDetail>()
    const failed = new Set<string>()
    busy.value = true
    report.value = '正在检查站点…'
    try {
      const enabled = await within(run.signal, 6000, signal => loadSearchLevels('video', signal))
      run.signal.throwIfAborted()
      levels.value = enabled
      let cursor = 0, done = 0
      async function lane() {
        while (cursor < queue.length && !run.signal.aborted) {
          const row = queue[cursor++]
          try {
            if (!canSave(row)) throw Error()
            const detail = await checkShelfVideo(row, run.signal)
            if (!run.signal.aborted) found.set(row, detail)
          } catch {
            if (!run.signal.aborted) failed.add(key(row))
          }
          if (session === before) report.value = '正在检查 ' + (++done) + ' / ' + queue.length
        }
      }
      await Promise.all([lane(), lane()])
      if (before !== session) return
      for (const row of queue) failures.value.delete(key(row))
      for (const id of failed) failures.value.add(id)
      let changed = 0
      const saved = commit(latest => {
        const changes: Edit[] = []
        for (const [old, detail] of found) {
          const row = latest.get(key(old))
          if (!row || row.addedAt !== old.addedAt || !canSave(row) || row.episodeCount !== old.episodeCount) continue
          const value = updated(row, detail, false)
          if (value) {
            changes.push({ key: key(row), value })
            if (row.episodeCount < value.episodeCount) changed++
          }
        }
        return changes
      })
      report.value = (run.signal.aborted ? '已停止，' : '') + '已检查 ' + found.size + ' 部，' +
        (changed && !saved ? '更改未保存' : (changed + ' 部有新集')) + (failed.size ? '，' + failed.size + ' 部未能检查' : '')
    } catch {
      if (before === session) report.value = run.signal.aborted ? '已停止' : '未能获取站点列表，请稍后重试'
    } finally {
      busy.value = false
      controller = undefined
    }
  }

  return { items, displayItems, key, has, canSave, canDisplay, relink, toggle, remove, edit, observe, updates, progress, check, cancel, busy, report,
    failures, mode: owner.mode }
}

export type VideoShelf = ReturnType<typeof useVideoShelf>
