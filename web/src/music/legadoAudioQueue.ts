import { mediaUrl, type Entry, type Song } from './tracks'

export interface LegadoAudioChapter {
  name: string
  url: string
  alternate?: string
}

export interface LegadoAudioBook {
  sourceId: number
  albumUrl: string
  title: string
  sourceName: string
  artist?: string
  cover?: string
  chapters: readonly LegadoAudioChapter[]
}

const PREFIX = 'legado-book:'
// Avoid building an unbounded in-memory playlist for very long books. URLs are
// never stored in the music library; resolve only the actively selected track.
export const LEGADO_QUEUE_LIMIT = 200
let active = new Map<string, (signal?: AbortSignal) => Promise<{ kind: 'audio'; url: string; rawLrc?:string }>>()

export function isLegadoAudioEntry(entry: Entry | undefined): boolean {
  return !!entry && /^legado-book:[1-9]\d*$/.test(entry.source)
}

export function isLegadoAudioSong(song: Song | undefined): boolean {
  return isLegadoAudioEntry(song?.entries?.[0])
}

async function stableId(raw: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

export async function legadoAlbumIdentity(sourceId: number, albumUrl: string) {
  if (!Number.isSafeInteger(sourceId) || sourceId <= 0 || !albumUrl) throw Error('听书标识无效')
  const source = PREFIX + sourceId
  return {source, albumId: await stableId(source + '\u0000' + albumUrl)}
}

export function legadoChapterIdentity(albumId: string, chapter: LegadoAudioChapter) {
  return stableId(albumId + '\u0000' + chapter.url + '\u0000' + chapter.name)
}

function token(source: string, id: string) {
  return source + '/' + id
}

/** Build only metadata; do not submit any upstream request until the user plays. */
export async function prepareLegadoAudioQueue(
  input: LegadoAudioBook,
  selectedIndex: number,
  resolve: (chapter: LegadoAudioChapter, signal?: AbortSignal) => Promise<{ kind: 'audio'; url: string; rawLrc?:string }>,
  signal?: AbortSignal,
) {
  if (!Number.isSafeInteger(input.sourceId) || input.sourceId <= 0 || !input.albumUrl || !input.title ||
      !Number.isSafeInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= input.chapters.length ||
      !input.chapters[selectedIndex]?.url) throw Error('有声书目录无效')
  signal?.throwIfAborted()
  const {source, albumId} = await legadoAlbumIdentity(input.sourceId, input.albumUrl)
  const low = Math.floor(selectedIndex / LEGADO_QUEUE_LIMIT) * LEGADO_QUEUE_LIMIT
  const high = Math.min(input.chapters.length, low + LEGADO_QUEUE_LIMIT)
  const next = new Map<string, (signal?: AbortSignal) => Promise<{ kind: 'audio'; url: string; rawLrc?:string }>>()
  const rows: Song[] = []
  let index = -1
  for (let i = low; i < high; ++i) {
    signal?.throwIfAborted()
    const chapter = input.chapters[i]
    if (!chapter?.url || !chapter.name) continue
    const id = await legadoChapterIdentity(albumId, chapter)
    if (i === selectedIndex) index = rows.length
    next.set(token(source, id), signal => resolve(chapter, signal))
    rows.push({
      name: chapter.name, artist: input.artist || input.title, url: '', pic: mediaUrl(input.cover), lrc: '',
      entries: [{ source, item: { id, albumId, sourceName: input.sourceName, index: i, total: input.chapters.length } }],
    })
  }
  signal?.throwIfAborted()
  if (index < 0) throw Error('章节不可播放')
  // Atomically replace only after successful, uncancelled construction.
  active = next
  return { rows, index, low, high }
}

export function clearLegadoAudioQueue() {
  active.clear()
}

export async function resolveLegadoAudioEntry(entry: Entry, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (!isLegadoAudioEntry(entry) || typeof entry.item?.id !== 'string' || !/^[0-9a-f]{64}$/.test(entry.item.id))
    throw Error('听书章节标识无效')
  const load = active.get(token(entry.source, entry.item.id))
  if (!load) throw Error('请重新打开有声书目录后播放')
  const result = await load(signal)
  signal?.throwIfAborted()
  if (result?.kind !== 'audio' || typeof result.url !== 'string' || !/^https:\/\//i.test(result.url) ||
      /\/drm\/|\.m4s(?:[?#]|$)/i.test(result.url)) throw Error('该音频格式不支持直接播放')
  const url = mediaUrl(result.url)
  if (!url) throw Error('音频地址不受支持')
  return typeof result.rawLrc==='string'&&result.rawLrc.length<=16*1024?{url,rawLrc:result.rawLrc}:{url}
}
