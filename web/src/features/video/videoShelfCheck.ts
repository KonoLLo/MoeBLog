import type { VideoShelfItem } from '@shared/media/videoShelf'
import { within } from '@/lib/mediaRuntime'
import { titleKey } from './videoEdition'

export const videoShelfPageSize = 8
const maxBytes = 2 * 1024 * 1024

export interface ShelfDetail {
  siteId: number
  vodId: string
  siteName: string
  name: string
  pic?: string | null
  year?: string | null
  episodes: { length: number }
}

export function sameShelfVideo(item: VideoShelfItem, detail: ShelfDetail) {
  return detail.siteId === item.siteId && detail.vodId === item.vodId &&
    typeof detail.name === 'string' && titleKey(detail.name) === titleKey(item.name) &&
    (!item.year || !detail.year || String(detail.year) === item.year)
}

/** 站点重建后只把同名普通源当作候选，拿到详情还要核对原片名、季号和年份。 */
export function replacementSite(item: VideoShelfItem, sites: { id: number; name: string }[], levels: Map<number, boolean>) {
  if (levels.has(item.siteId)) return
  const matches = sites.filter(site => site.name === item.siteName && levels.get(site.id) === false)
  if (matches.length === 1) return matches[0].id
}

export function matchesReplacement(item: VideoShelfItem, detail: ShelfDetail) {
  return item.siteId !== detail.siteId && item.siteName === detail.siteName &&
    !!titleKey(item.name) && /^\d{4}$/.test(item.year) && item.year === String(detail.year) &&
    sameShelfVideo({ ...item, siteId: detail.siteId }, detail) && detail.episodes.length > 0
}

// 复用紧凑详情，只读清单，不访问代理、播放地址或视频分片。对解压后的实际响应计数。
export async function checkShelfVideo(item: VideoShelfItem, signal: AbortSignal): Promise<ShelfDetail> {
  return within(signal, 12_000, async active => {
    const url = '/api/video/detail?compact=1&site=' + item.siteId + '&id=' + encodeURIComponent(item.vodId)
    const response = await fetch(url, { signal: active, cache: 'no-store' })
    const reader = response.body?.getReader()
    if (!reader) throw Error()
    const stop = () => { void reader.cancel().catch(() => undefined) }
    active.addEventListener('abort', stop, { once: true })
    const decoder = new TextDecoder()
    let body = '', size = 0
    try {
      active.throwIfAborted()
      if (!response.ok || Number(response.headers.get('Content-Length')) > maxBytes) throw Error()
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > maxBytes) throw Error()
        body += decoder.decode(value, { stream: true })
      }
    } finally {
      active.removeEventListener('abort', stop)
      stop()
    }
    active.throwIfAborted()
    const { detail } = JSON.parse(body + decoder.decode())
    if (!detail || !sameShelfVideo(item, detail) || !Array.isArray(detail.sources)) throw Error()
    let length = 0
    for (const source of detail.sources) {
      if (Array.isArray(source?.episodes)) length = Math.max(length, source.episodes.length)
    }
    if (!length || length > 100_000) throw Error()
    return { siteId: item.siteId, vodId: item.vodId, siteName: detail.siteName, name: detail.name,
      pic: detail.pic, year: detail.year, episodes: { length } }
  })
}
