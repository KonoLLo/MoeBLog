import { searchKey, type GroupedVideo } from './videoResults'
import { episodeLabel } from './videoQuality'
import type { VideoDetail } from './useVideoPlayer'

export const episodePageSize = 24

// 这里的索引对应播放器排好序的 episodes。sourceIndex 只用于按需申请单集代理地址。
export function episodeWindow(episodes: VideoDetail['episodes'], page: number) {
  const count = episodes.length
  const pages = Math.ceil(count / episodePageSize)
  const current = Math.max(0, Math.min(page, pages - 1))
  const start = current * episodePageSize
  const options = Array.from({ length: pages }, (_, i) => ({
    value: i,
    label: (i * episodePageSize + 1) + ' – ' + Math.min((i + 1) * episodePageSize, count),
  }))
  const rows = episodes.slice(start, start + episodePageSize).map((episode, offset) => ({
    i: start + offset,
    name: episode.name,
    label: episodeLabel(episode.name, start + offset),
  }))
  return { current, options, rows }
}

function genres(value?: string | null) {
  return (value || '').split(/[,，、/|;；\s]+/).filter(Boolean)
}

/** 仅在父页面已有的条目中筛选。同类型排在前面，同一片名的不同年份仍可各自展示。 */
export function relatedVideos(detail: VideoDetail, candidates: GroupedVideo[]) {
  const title = searchKey(detail.name)
  const categories = new Set(genres(detail.category))
  const seen = new Set<string>()
  const similar: GroupedVideo[] = [], other: GroupedVideo[] = []
  for (const item of candidates) {
    if (!item.sources.length || item.sources.some(s => s.siteId === detail.siteId && s.vodId === detail.vodId)) continue
    const name = searchKey(item.name)
    if (!name || (name === title && (!detail.year || !item.year || detail.year === item.year))) continue
    const key = JSON.stringify([name, item.year || ''])
    if (seen.has(key)) continue
    seen.add(key)
    if (genres(item.category).some(g => categories.has(g))) similar.push(item)
    else if (other.length < 12) other.push(item)
    if (similar.length === 12) break
  }
  return similar.concat(other).slice(0, 12)
}
