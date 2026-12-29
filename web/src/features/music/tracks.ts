import { isPublicHost } from '@shared/validation/publicHost'

export interface Song {
  name: string
  artist: string
  url: string
  pic: string
  lrc: string
  duration?: number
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

/** Public Meting may return an ordinary query (e.g. id=42). Preserve its
 * exact URL, but do not accept credentials, protected media or local targets. */
export function metingMediaUrl(value:unknown):string {
  if(typeof value!=='string'||value.length>4096||!value.startsWith('https://')||/[\s\x00-\x1f\x7f\\]/.test(value))return ''
  try{
    const url=new URL(value)
    if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||
      !isPublicHost(url.hostname)||/^\d+(?:\.\d+)*$/.test(url.hostname)||url.hostname.includes(':')||
      (typeof location!=='undefined'&&url.origin===location.origin)||/\/drm\/|\.m4s$/i.test(url.pathname))return ''
    // The authorized public playlist supplies an opaque standard media URL.
    // The browser uses it unchanged; no query values are interpreted.
    return value
  }catch{return ''}
}

export function identity(song: Song) {
  return song.url
}
