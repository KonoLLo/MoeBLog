import { parsePublicHttpUrl } from '../lib/net'

/** Administrator-imported public metadata; never fetches or executes code. */
export const LX_CATALOG_MAX_BYTES = 256 * 1024
export const LX_CATALOG_MAX_TRACKS = 1000
export const LX_CATALOG_MAX_PLAYLISTS = 100
export const LX_CATALOG_MAX_PAGE_SIZE = 30
export const LX_CATALOG_PROVIDERS = ['kw', 'kg', 'tx', 'wy', 'mg', 'local'] as const
export type LxCatalogProvider = typeof LX_CATALOG_PROVIDERS[number]

export type LxCatalogMedia =
  | { kind: 'direct'; url: string }
  | { kind: 'lx'; provider: LxCatalogProvider; trackId: string; audioUrls: string[] }

export interface LxCatalogTrack {
  id: string
  name: string
  singer: string
  albumName?: string
  duration?: number
  picUrl?: string
  lyric?: string
  media: LxCatalogMedia
}
export interface LxCatalogPlaylist {
  id: string
  name: string
  trackIds: string[]
  picUrl?: string
}
export interface LxCatalog {
  version: 1
  tracks: LxCatalogTrack[]
  playlists: LxCatalogPlaylist[]
}
export interface LxCatalogPage<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
  hasMore: boolean
}

const ID = /^[A-Za-z0-9_-]{1,96}$/
const SOURCE_ID = /^[a-z0-9_-]{1,48}$/
const CONTROL = /[\u0000-\u001f\u007f]/
const enc = new TextEncoder()

function invalid(): never { throw new Error('音乐清单格式无效或超过限制') }

function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid()
  const obj = value as Record<string, unknown>
  if (Object.keys(obj).some(key => !keys.includes(key))) return invalid()
  return obj
}
function id(value: unknown): string {
  if (typeof value !== 'string' || !ID.test(value)) return invalid()
  return value
}
function name(value: unknown): string {
  if (typeof value !== 'string' || CONTROL.test(value)) return invalid()
  const cleaned = value.trim()
  if (!cleaned || cleaned.length > 200) return invalid()
  return cleaned
}

/** Public, credential-free HTTPS media links only. No signed query strings or fragments. */
export function lxCatalogMediaUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048 || CONTROL.test(value)) return ''
  if (value !== value.trim() || /[?#\\]/.test(value)) return ''
  const url = parsePublicHttpUrl(value)
  if (!url || url.protocol !== 'https:' || url.port || url.hash || url.search || url.href.length > 2048) return ''
  if (/\/drm\/|\.m4s$/i.test(url.pathname)) return ''
  return url.href
}
/** Exact canonical approved URL, DNS name only. No generic proxy is implied. */
export function lxCatalogRouteUrl(value: unknown): string {
  const valid = lxCatalogMediaUrl(value)
  if (!valid || valid !== value) return ''
  const host = new URL(valid).hostname
  return /^\d+(?:\.\d+)*$/.test(host) || host.includes(':') ? '' : valid
}
function optionalUrl(value: unknown): string | undefined {
  if (value === undefined) return undefined
  return lxCatalogRouteUrl(value) || invalid()
}
function media(value: unknown): LxCatalogMedia {
  const obj = record(value, ['kind', 'url', 'provider', 'trackId', 'audioUrls'])
  if (obj.kind === 'direct' && obj.provider === undefined && obj.trackId === undefined && obj.audioUrls === undefined) {
    const url = lxCatalogRouteUrl(obj.url)
    if (!url) return invalid()
    return { kind: 'direct', url }
  }
  if (obj.kind === 'lx' && obj.url === undefined &&
      typeof obj.provider === 'string' && (LX_CATALOG_PROVIDERS as readonly string[]).includes(obj.provider)) {
    if (!Array.isArray(obj.audioUrls) || obj.audioUrls.length < 1 || obj.audioUrls.length > 8) return invalid()
    const audioUrls = obj.audioUrls.map(value => lxCatalogRouteUrl(value) || invalid())
    if (new Set(audioUrls).size !== audioUrls.length) return invalid()
    return { kind: 'lx', provider: obj.provider as LxCatalogProvider, trackId: id(obj.trackId), audioUrls }
  }
  return invalid()
}

function parseTrack(value: unknown): LxCatalogTrack {
  const obj = record(value, ['id', 'name', 'singer', 'albumName', 'duration', 'picUrl', 'lyric', 'media'])
  const track: LxCatalogTrack = {
    id: id(obj.id),
    name: name(obj.name),
    singer: name(obj.singer),
    media: media(obj.media),
  }
  if (obj.albumName !== undefined) track.albumName = name(obj.albumName)
  if (obj.duration !== undefined) {
    if (typeof obj.duration !== 'number' || !Number.isFinite(obj.duration) || obj.duration <= 0 || obj.duration > 86400) return invalid()
    track.duration = obj.duration
  }
  const picUrl = optionalUrl(obj.picUrl)
  if (picUrl !== undefined) track.picUrl = picUrl
  if (obj.lyric !== undefined) {
    // Inline LRC only, never an external lyric request.
    if (typeof obj.lyric !== 'string' || obj.lyric.length > 16000 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(obj.lyric) ||
        (obj.lyric.trim() && !/^\s*\[(?:\d{1,3}:\d{2}|[a-z]{1,8}:)/i.test(obj.lyric))) return invalid()
    track.lyric = obj.lyric
  }
  return track
}

export function parseLxCatalog(raw: string): LxCatalog {
  if (typeof raw !== 'string' || raw.length > LX_CATALOG_MAX_BYTES ||
      enc.encode(raw).byteLength > LX_CATALOG_MAX_BYTES) return invalid()
  let input: unknown
  try { input = JSON.parse(raw) } catch { return invalid() }
  const obj = record(input, ['version', 'tracks', 'playlists'])
  if (obj.version !== 1 || !Array.isArray(obj.tracks) || obj.tracks.length > LX_CATALOG_MAX_TRACKS ||
      !Array.isArray(obj.playlists) || obj.playlists.length > LX_CATALOG_MAX_PLAYLISTS) return invalid()
  const tracks = obj.tracks.map(parseTrack)
  const trackSet = new Set(tracks.map(track => track.id))
  if (trackSet.size !== tracks.length) return invalid()
  const playlists = obj.playlists.map(value => {
    const row = record(value, ['id', 'name', 'trackIds', 'picUrl'])
    if (!Array.isArray(row.trackIds) || row.trackIds.length > LX_CATALOG_MAX_TRACKS) return invalid()
    const trackIds = row.trackIds.map(id)
    if (trackIds.some(trackId => !trackSet.has(trackId)) ||
        new Set(trackIds).size !== trackIds.length) return invalid()
    const playlist: LxCatalogPlaylist = { id: id(row.id), name: name(row.name), trackIds }
    const picUrl = optionalUrl(row.picUrl)
    if (picUrl !== undefined) playlist.picUrl = picUrl
    return playlist
  })
  if (new Set(playlists.map(playlist => playlist.id)).size !== playlists.length) return invalid()
  return { version: 1, tracks, playlists }
}

function page<T>(rows: T[], number: number, size: number): LxCatalogPage<T> {
  if (!Number.isSafeInteger(number) || number < 1 || number > 100000 ||
      !Number.isSafeInteger(size) || size < 1 || size > LX_CATALOG_MAX_PAGE_SIZE) return invalid()
  const offset = (number - 1) * size
  return { items: rows.slice(offset, offset + size), total: rows.length, page: number, pageSize: size,
    hasMore: offset + size < rows.length }
}
function norm(value: string): string { return value.normalize('NFKC').toLowerCase().trim() }

export function searchLxCatalog(catalog: LxCatalog, query: string, number = 1, size = 20): LxCatalogPage<LxCatalogTrack> {
  if (typeof query !== 'string' || query.length > 200 || CONTROL.test(query)) return invalid()
  const terms = norm(query).split(/\s+/).filter(Boolean)
  const tracks = terms.length ? catalog.tracks.filter(track => {
    const haystack = norm([track.name, track.singer, track.albumName || ''].join(' '))
    return terms.every(term => haystack.includes(term))
  }) : catalog.tracks
  return page(tracks, number, size)
}
export function pageLxPlaylists(catalog: LxCatalog, number = 1, size = 20): LxCatalogPage<LxCatalogPlaylist> {
  return page(catalog.playlists, number, size)
}
export function pageLxPlaylist(catalog: LxCatalog, playlistId: string, number = 1, size = 20): LxCatalogPage<LxCatalogTrack> {
  const playlist = catalog.playlists.find(row => row.id === id(playlistId))
  if (!playlist) throw new Error('找不到该歌单')
  const tracks = new Map(catalog.tracks.map(track => [track.id, track] as const))
  return page(playlist.trackIds.map(trackId => tracks.get(trackId)!), number, size)
}
export function lxCatalogSourceKey(catalogId: string): string {
  if (typeof catalogId !== 'string' || !SOURCE_ID.test(catalogId)) return invalid()
  // Slash means this namespace cannot collide with legacy MusicFree IDs.
  return 'lx-catalog/' + catalogId
}

/** Structurally compatible with shared Song. Playback adapters consume the
 * typed media union; never pass the entry to a legacy plugin resolver. */
export function lxTrackToSong(catalogId: string, track: LxCatalogTrack) {
  const source = lxCatalogSourceKey(catalogId)
  return {
    name: track.name,
    artist: track.singer,
    url: track.media.kind === 'direct' ? track.media.url : '',
    pic: track.picUrl || '',
    lrc: track.lyric || '',
    ...(track.duration !== undefined ? { duration: track.duration } : {}),
    entries: [{ source, item: track }],
  }
}
