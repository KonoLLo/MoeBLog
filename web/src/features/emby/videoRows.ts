import type { VideoShelfStatus } from '@shared/media/videoShelf'
import { kind, seriesId, timeLabel, unwatched, type EmbyItem } from './catalog'
import { seriesGroups, type SeasonLists } from './seriesGroups'

export interface EmbyHistoryRow {
  key: string
  title: string
  sub: string
  progress: number
  site: 'Emby'
  at: number
  emby: EmbyItem
}

export interface EmbyShelfRow {
  key: string
  name: string
  year: string
  status: VideoShelfStatus
  summary: string
  resume: string
  pct: number
  emby: EmbyItem
  seasons?: { label: string; item: EmbyShelfRow }[]
}

function episodeNumber(item: EmbyItem) {
  const { ParentIndexNumber: season, IndexNumber: episode } = item
  return [season != null ? `第 ${season} 季` : '', episode != null ? `第 ${episode} 集` : '']
    .filter(Boolean).join(' · ') || (item.Name.length > 24 ? item.Name.slice(0, 23) + '…' : item.Name)
}

function lastPlayed(item: EmbyItem) {
  return Date.parse(item.UserData?.LastPlayedDate || '') || 0
}

function percentage(item: EmbyItem) {
  const data = item.UserData
  const position = data?.PlaybackPositionTicks ?? 0
  const duration = item.RunTimeTicks ?? 0
  if (position > 0 && duration > 0 && Number.isFinite(position) && Number.isFinite(duration)) {
    return Math.min(100, Math.round(100 * position / duration))
  }
  if (data?.Played) return 100
  const pct = data?.PlayedPercentage ?? 0
  return Number.isFinite(pct) ? Math.min(100, Math.max(0, Math.round(pct))) : 0
}

export function embyHistoryKey(item: EmbyItem) {
  return 'emby:' + (seriesId(item) || item.Id)
}

export function historyRows(items: EmbyItem[]): EmbyHistoryRow[] {
  const sorted = items.map(emby => ({ emby, at: lastPlayed(emby) })).sort((a, b) => b.at - a.at)
  const rows = new Map<string, EmbyHistoryRow>()
  for (const { emby, at } of sorted) {
    const key = embyHistoryKey(emby)
    if (rows.has(key)) continue
    const episode = emby.Type === 'Episode'
    const progress = percentage(emby)
    const position = timeLabel(emby.UserData?.PlaybackPositionTicks)
    const played = emby.UserData?.Played || (emby.UserData?.PlayedPercentage ?? 0) >= 100
    const detail = position ? '上次到 ' + position : played ? '已看完' : progress ? progress + '%' : ''
    rows.set(key, {
      key, emby, at, progress, site: 'Emby',
      title: (episode && emby.SeriesName) || emby.Name,
      sub: [episode ? episodeNumber(emby) : kind(emby), detail].filter(Boolean).join(' · '),
    })
  }
  return [...rows.values()]
}

export function shelfRows(series: EmbyItem[], next: Map<string, EmbyItem>, recent: EmbyHistoryRow[],
  lists: SeasonLists = new Map()): EmbyShelfRow[] {
  const bySeries = new Map(recent.map(row => [seriesId(row.emby), row]))
  const rows = series.map((emby): EmbyShelfRow => {
    const last = bySeries.get(emby.Id)
    const upcoming = next.get(emby.Id)
    const data = emby.UserData
    const pct = percentage(emby)
    // 单集已看完不代表整部剧已看完，新集也会改变原先的完播状态。
    const hasMore = upcoming || (data?.UnplayedItemCount ?? 0) > 0
    const finished = !hasMore &&
      (data?.UnplayedItemCount === 0 || data?.Played || (data?.PlayedPercentage ?? 0) >= 100)
    const started = last || upcoming || data?.Played || lastPlayed(emby) || (data?.PlayCount ?? 0) > 0 ||
      (data?.PlayedPercentage ?? 0) > 0 || (data?.PlaybackPositionTicks ?? 0) > 0
    return {
      key: 'emby:' + emby.Id, emby, name: emby.Name, year: String(emby.ProductionYear ?? ''),
      status: finished ? 'finished' : started ? 'watching' : 'want',
      summary: upcoming ? '下一集 · ' + episodeNumber(upcoming) : unwatched(emby),
      resume: last?.sub || '',
      pct: last?.progress ?? pct,
    }
  })
  const byId = new Map(rows.map(row => [row.emby.Id, row]))
  for (const { firstId, title, members, count } of seriesGroups(series, lists)) {
    const seasons = members.map(({ label, item }) => ({ label, item: byId.get(item.Id)! }))
    const parts = seasons.map(part => part.item)
    const playedAt = (row: EmbyShelfRow) => bySeries.get(row.emby.Id)?.at || lastPlayed(row.emby)
    const unfinished = parts.filter(row => row.status !== 'finished')
    const active = (unfinished.length ? unfinished : parts).slice().sort((a,b) => playedAt(b) - playedAt(a))
    const main = active.find(row => row.status === 'watching') ?? active[0]
    const counts = parts.map(row => row.emby.UserData?.UnplayedItemCount ?? -1)
    const remaining = counts.every(n => Number.isSafeInteger(n) && n >= 0)
      ? counts.reduce((sum, n) => sum + n, 0) : undefined
    const status = !unfinished.length ? 'finished' : parts.every(row => row.status === 'want') ? 'want' : 'watching'
    const summary = status === 'finished' ? '已看完' : next.has(main.emby.Id) ? main.summary
      : remaining ? remaining + ' 集未看' : ''
    // 保持原本的列表位置，避免切换当前季后卡片跳动。
    for (const row of parts) byId.delete(row.emby.Id)
    byId.set(firstId, { ...main, seasons, name: title, status, summary: [count, summary].filter(Boolean).join(' · ') })
  }
  return rows.flatMap(row => byId.get(row.emby.Id) ?? [])
}
