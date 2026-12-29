import { savedVideoEdition } from '@shared/media/videoEdition'
import { sameEdition, titleKey } from './videoEdition'
import type { ProgressItem } from './videoHistory'
import { matchEpisode } from './videoQuality'
import type { VideoDetail } from './useVideoPlayer'
import { searchKey, type GroupedVideo } from './videoResults'

export function rememberEdition(detail: VideoDetail) {
  return savedVideoEdition({
    year: String(detail.year || ''), language: detail.language || '',
    actors: (detail.actors || '').split(/[,，、/|;；]+/).slice(0, 6).join(','),
    count: detail.episodes.length,
  })
}

/** 同一条目允许旧记录续播。换站时须有版本证据和可核对的时长。 */
export function resumeEpisode(item: ProgressItem, target: VideoDetail, original: boolean) {
  const info = savedVideoEdition(item.edition)
  if (item.title && titleKey(item.title) !== titleKey(target.name)) return -1
  if (original) {
    if (info?.year && target.year && info.year !== target.year) return -1
  } else {
    if (!info || !item.title || !item.duration_sec || !sameEdition({
      ...info, siteId: -1, vodId: '', name: item.title, episodes: { length: info.count },
    }, target)) return -1
  }
  return matchEpisode(target.episodes, item.episode)
}

/** 每条候选线路单独核对。只有同站同条目能沿用缺少版本信息的旧进度。 */
export function resumeTarget(item: ProgressItem, target: VideoDetail, originalSite?: number) {
  const original = originalSite === target.siteId && item.video_id === target.vodId
  const index = resumeEpisode(item, target, original)
  if (index < 0) return
  return { index, expectedDuration: original ? undefined : item.duration_sec }
}

// 容许取整和小幅剪辑偏差。差异超过 2% 或 30 秒就不自动跳转。
export function matchesDuration(expected: number, actual: number) {
  return expected > 0 && Number.isFinite(actual) && actual > 0 &&
    Math.abs(expected - actual) <= Math.max(1, Math.min(30, expected * 0.02))
}

export function resumeCandidates(item: ProgressItem, groups: GroupedVideo[]) {
  const key = searchKey(item.title)
  const year = item.edition?.year
  return groups.filter(g => searchKey(g.name) === key)
    .sort((a, b) => Number(b.year === year) - Number(a.year === year))
    .flatMap(g => g.sources)
}
