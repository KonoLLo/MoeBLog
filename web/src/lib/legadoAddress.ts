import { isPublicHost } from '../../../src/lib/net.ts'

export type BookMediaKind = 'text' | 'audio' | 'image' | 'unsupported'
export function sourceMediaKind(src: { bookSourceType?: number }): BookMediaKind {
  switch (src.bookSourceType ?? 0) {
    case 0: return 'text'
    case 1: return 'audio'
    case 2: return 'image'
    default: return 'unsupported'
  }
}
export function runtimeType(kind: BookMediaKind): number {
  return kind === 'text' ? 8 : kind === 'audio' ? 32 : kind === 'image' ? 64 : -1
}
// Original Android Legado book.type flags, plus script adapters that use 0/1/2.
export function runtimeMediaKind(value: unknown): BookMediaKind {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return 'unsupported'
  if (value === 0) return 'text'
  if (value === 1) return 'audio'
  if (value === 2) return 'image'
  const bits = value & (8 | 32 | 64)
  return bits === 8 ? 'text' : bits === 32 ? 'audio' : bits === 64 ? 'image' : 'unsupported'
}

const MAX_BYTES = 24 * 1024
/** Legado's typed data URI is an inert parameter carrier. No general data URI,
 * file, arbitrary MIME, URL options or remote resource is authorized here. */
export function decodeLegadoDataAddress(raw: string): string | null {
  if (typeof raw !== 'string' || raw.length > Math.ceil(MAX_BYTES * 4 / 3) + 128) return null
  const match = /^data:;base64,([A-Za-z0-9+/]+={0,2}),\s*(\{[^{}]{1,100}\})\s*$/.exec(raw)
  if (!match) return null
  try {
    const options = JSON.parse(match[2])
    if (!options || typeof options !== 'object' || Array.isArray(options) ||
        Object.keys(options).length !== 1 || typeof options.type !== 'string' ||
        !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(options.type)) return null
    const decoded = atob(match[1])
    if (!decoded.length || decoded.length > MAX_BYTES ||
        btoa(decoded).replace(/=+$/, '') !== match[1].replace(/=+$/, '')) return null
    let hex = ''
    for (let i = 0; i < decoded.length; i++) hex += decoded.charCodeAt(i).toString(16).padStart(2, '0')
    return hex
  } catch { return null }
}
export function isLegadoDataAddress(raw: string) { return decodeLegadoDataAddress(raw) !== null }
export function isBookAddress(raw: string): boolean {
  if (raw.startsWith('data:')) return isLegadoDataAddress(raw)
  try { const u = new URL(raw); return /^https?:$/.test(u.protocol) && !u.username && !u.password } catch { return false }
}
/** Direct public HTTPS audio only. Never accept opaque URL options, protected
 * tokens, DRM segments, a non-public host, or an arbitrary data URI. */
export function publicAudioUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw || raw.length > 4096 || /[\x00-\x20\x7f\\]/.test(raw)) return null
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash || !isPublicHost(u.hostname) ||
        !/\.(?:mp3|m4a|m4b|aac|ogg|oga|opus|flac|wav|weba)$/i.test(u.pathname) ||
        /(?:^|\/)(?:drm|license|pay|vip)(?:\/|$)/i.test(u.pathname)) return null
    for (const [key, value] of u.searchParams) {
      if (/token|key|auth|sign|session|password|ticket|cookie|license|drm|credential|secret/i.test(key) ||
          value.length > 128 || /https?:|__MOE_SRC_/i.test(value)) return null
    }
    return u.href
  } catch { return null }
}

/** Conservative public raster URL check. Authenticated, signed, SVG, private
 * or opaque resource addresses are never sent to the direct image reader. */
export function publicImageUrl(raw: unknown): string | null {
  if(typeof raw!=='string'||!raw||raw.length>4096||/[\x00-\x20\x7f\\]/.test(raw))return null
  try{
    const u=new URL(raw)
    const path=decodeURIComponent(u.pathname)
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||!isPublicHost(u.hostname)||
      !/\.(?:jpe?g|png|gif|webp|avif|bmp)$/i.test(path)||
      /(?:^|\/)(?:drm|license|pay|vip|protected|private|token|auth|session|signed|credential|secret)(?:\/|$)/i.test(path)||
      /[\x00-\x1f\x7f\\]/.test(path)||/%(?:2f|5c)/i.test(u.pathname))return null
    for(const [key,value] of u.searchParams){
      if(!/^(?:w|h|width|height|quality|q|format|fit|resize|scale|page|v|ver)$/i.test(key)||
        !/^[a-z0-9_,.-]{1,32}$/i.test(value))return null
    }
    return u.href
  }catch{return null}
}

/** Strict ordered list: never silently skip a locked or invalid page. */
export function publicImagePages(raw:string):string[] {
  if(typeof raw!=='string'||!raw.trim()||raw.length>128*1024)throw Error('图片章节地址为空或超限')
  const text=raw.trim()
  let list:unknown
  if(text.startsWith('[')){
    try{list=JSON.parse(text)}catch{throw Error('图片章节列表格式无效')}
  }else{
    list=text.split(/\r?\n/).map(s=>s.trim())
  }
  if(!Array.isArray(list)||!list.length||list.length>200)throw Error('图片章节数量超限或为空')
  const result:string[]=[]
  for(const item of list){
    const url=publicImageUrl(item)
    if(!url)throw Error('图片章节包含非公开 HTTPS 栅格地址、凭据或不支持的格式')
    result.push(url)
  }
  return result
}
