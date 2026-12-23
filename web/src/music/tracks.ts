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
  /** Explicit public Meting playlist media, distinct from the strict LX catalog. */
  metingMedia?:boolean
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
    const ordinary=new Set(['id','songid','trackid','mid','type','format','quality','br','bitrate','rate','v','size','server','platform','ext','filename','file'])
    for(const [key,val] of url.searchParams){
      if(!ordinary.has(key.toLowerCase())||!val||val.length>256||!/^[a-z0-9_.-]+$/i.test(val))return ''
    }
    return value
  }catch{return ''}
}

export function identity(song: Song) {
  const first = song.entries?.[0]
  return first ? first.source + ':' + first.item.id : song.url
}
