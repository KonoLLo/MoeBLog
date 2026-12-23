import { isPublicHost } from '../../../src/lib/net'

export type Entry = { source: string; item: Record<string, any> }
export interface Song {
  name: string
  artist: string
  url: string
  pic: string
  lrc: string
  entries?: Entry[]
  duration?: number
  /** Explicit reviewed public LX audio preview, never attach cross-origin credentials. */
  anonymousMedia?:boolean
}

export function mediaUrl(value: unknown) {
  if (typeof value !== 'string') return ''
  const raw = value.trim()
  if (!raw) return ''
  try {
    const url = new URL(raw.replace(/^http:/i, 'https:'))
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      url.href.length > 4096 ||
      !isPublicHost(url.hostname)
    )
      return ''
    return url.href
  } catch {
    return ''
  }
}

/** Existing site-relative media or a validated public direct URL. No arbitrary scheme. */
export function directMediaUrl(value:unknown):string{
  if(typeof value==='string'&&value.startsWith('/')&&!value.startsWith('//')&&!/[\\\s\x00-\x1f\x7f]/.test(value))return value
  return mediaUrl(value)
}

export function identity(song: Song) {
  const first = song.entries?.[0]
  return first ? first.source + ':' + first.item.id : song.url
}
