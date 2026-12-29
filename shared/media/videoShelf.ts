import { isPublicHost } from '../validation/publicHost'

export const videoShelfStatuses = {
  want: '想看',
  watching: '在看',
  finished: '已看完',
}

export type VideoShelfStatus = keyof typeof videoShelfStatuses
export interface VideoShelfItem {
  siteId: number
  vodId: string
  siteName: string
  name: string
  pic: string | null
  year: string
  episodeCount: number
  newEpisodes: number
  status: VideoShelfStatus
  group: string
  addedAt: number
  updatedAt: number
}

export function videoShelfKey(item: Pick<VideoShelfItem, 'siteId' | 'vodId'>) {
  return JSON.stringify([String(item.siteId), item.vodId])
}

function cover(input: unknown) {
  if (typeof input !== 'string' || input.length > 4096) return null
  try {
    const url = new URL(input.replace(/^\/\//, 'https://'))
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !isPublicHost(url.hostname)) return null
    return url.href.length <= 4096 ? url.href : null
  } catch { return null }
}

// 访客本机和管理员云端使用同一份白名单。播放地址、代理签名和整份详情都不进入收藏。
export function videoBookmark(input: unknown): VideoShelfItem | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const { siteId, vodId, siteName, name, pic, year, episodeCount, newEpisodes,
    status, group, addedAt, updatedAt } = input as VideoShelfItem
  if (!Number.isSafeInteger(siteId) || siteId <= 0 ||
      typeof vodId !== 'string' || !vodId || vodId.trim() !== vodId || vodId.length > 40 ||
      typeof siteName !== 'string' || !siteName.trim() || siteName.length > 200 ||
      typeof name !== 'string' || !name.trim() || name.length > 500 ||
      typeof year !== 'string' || year.length > 32 ||
      typeof group !== 'string' || group.length > 32 ||
      !Number.isSafeInteger(episodeCount) || episodeCount < 1 || episodeCount > 100_000 ||
      !Number.isSafeInteger(newEpisodes) || newEpisodes < 0 || newEpisodes > episodeCount ||
      !Number.isSafeInteger(addedAt) || addedAt < 0 || !Number.isSafeInteger(updatedAt) || updatedAt < 0 ||
      typeof status !== 'string' || !Object.hasOwn(videoShelfStatuses, status)) return null
  return { siteId, vodId, siteName, name, pic: cover(pic), year, episodeCount, newEpisodes,
    status, group: group.trim(), addedAt, updatedAt }
}
