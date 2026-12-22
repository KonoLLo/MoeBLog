import { identity, type Song } from './tracks.ts'

export type ProgressStorage = Pick<Storage, 'getItem' | 'setItem'>

export interface AudiobookProgress {
  source: string
  albumId: string
  chapterId: string
  position: number
  updatedAt: number
  name: string
  artist: string
  artwork?: string
  index?: number
  total?: number
}

export interface AudiobookTrack {
  source: string
  albumId: string
  chapterId: string
  key: string
  albumKey: string
  legacyKey: string
  item: Record<string, any>
  index?: number
  total?: number
}

function defaultStorage(): ProgressStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function rawChapterId(item: Record<string, any>) {
  const value = String(item.songId ?? item.id ?? '').trim()
  if (!value) return ''
  return value.startsWith('kwting_song_') ? value.slice('kwting_song_'.length) : value
}

export function audiobookProgressKey(source: string, albumId: string, chapterId: string) {
  return 'chapter.' + source + ':' + encodeURIComponent(albumId) + ':' + encodeURIComponent(chapterId)
}

export function audiobookAlbumKey(source: string, albumId: string) {
  return 'music.audiobook.' + source + ':' + encodeURIComponent(albumId)
}

export function audiobookTrack(song: Song): AudiobookTrack | null {
  const entry = song.entries?.[0]
  if (!entry || !entry.item) return null
  const albumId = String(
    entry.item.albumId ?? entry.item.__albumId ?? entry.item.__bookId ?? '',
  ).trim()
  const chapterId = rawChapterId(entry.item)
  if (!albumId || !chapterId || albumId === chapterId) return null
  const index = Number(entry.item.index)
  const total = Number(entry.item.total)
  return {
    source: entry.source,
    albumId,
    chapterId,
    key: audiobookProgressKey(entry.source, albumId, chapterId),
    albumKey: audiobookAlbumKey(entry.source, albumId),
    legacyKey: 'chapter.' + identity(song),
    item: entry.item,
    ...(Number.isSafeInteger(index) && index >= 0 ? { index } : {}),
    ...(Number.isSafeInteger(total) && total > 0 ? { total } : {}),
  }
}

function parsePosition(raw: string | null) {
  if (raw == null || raw === '') return null
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? value : null
}

export function readChapterPosition(song: Song, storage?: ProgressStorage): number {
  const track = audiobookTrack(song)
  if (!track) return 0
  const store = storage ?? defaultStorage()
  if (!store) return 0
  try {
    const direct = parsePosition(store.getItem(track.key))
    if (direct != null) return direct
    const legacy = parsePosition(store.getItem(track.legacyKey))
    if (legacy != null) return legacy
  } catch {}
  return 0
}

export function saveAudiobookProgress(
  song: Song,
  position: number,
  options: { ended?: boolean; storage?: ProgressStorage; now?: number } = {},
) {
  const track = audiobookTrack(song)
  if (!track) return false
  const store = options.storage ?? defaultStorage()
  if (!store) return false
  const pos = options.ended ? 0 : Number.isFinite(position) ? Math.max(0, position) : 0
  const record: AudiobookProgress = {
    source: track.source,
    albumId: track.albumId,
    chapterId: track.chapterId,
    position: pos,
    updatedAt: options.now ?? Date.now(),
    name: song.name,
    artist: song.artist,
    ...(song.pic ? { artwork: song.pic } : {}),
    ...(track.index != null ? { index: track.index } : {}),
    ...(track.total != null ? { total: track.total } : {}),
  }
  try {
    store.setItem(track.key, String(pos))
    store.setItem(track.albumKey, JSON.stringify(record))
    return true
  } catch {
    return false
  }
}

export function readAlbumProgress(
  albumId: string,
  storage?: ProgressStorage,
  source?: string,
): AudiobookProgress | null {
  const keySource = typeof source === 'string' ? source.trim() : ''
  if (!keySource || !String(albumId ?? '').trim()) return null
  const store = storage ?? defaultStorage()
  if (!store) return null
  try {
    const parsed = JSON.parse(
      store.getItem(audiobookAlbumKey(keySource, String(albumId))) || 'null',
    )
    if (!parsed || parsed.source !== keySource || String(parsed.albumId) !== String(albumId))
      return null
    const chapterId = String(parsed.chapterId || '').trim()
    const position = Number(parsed.position)
    if (!chapterId || !Number.isFinite(position) || position < 0) return null
    const index = Number(parsed.index)
    const total = Number(parsed.total)
    return {
      source: keySource,
      albumId: String(albumId),
      chapterId,
      position,
      updatedAt: Number(parsed.updatedAt) || 0,
      name: String(parsed.name || ''),
      artist: String(parsed.artist || ''),
      ...(parsed.artwork ? { artwork: String(parsed.artwork) } : {}),
      ...(Number.isSafeInteger(index) && index >= 0 ? { index } : {}),
      ...(Number.isSafeInteger(total) && total > 0 ? { total } : {}),
    }
  } catch {
    return null
  }
}

export function findAudiobookChapter(rows: Song[], source: string, chapterId: string) {
  if (!source || !chapterId) return -1
  return rows.findIndex((song) => {
    const entry = song.entries?.[0]
    return entry?.source === source && rawChapterId(entry.item) === chapterId
  })
}
