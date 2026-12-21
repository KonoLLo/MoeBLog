export type KwtingChapter = {
  id: string
  title: string
  artist: string
  duration: number
}

export type KwtingAlbum = {
  albumId: string
  title: string
  artist: string
  artwork: string
  total: number
  items: KwtingChapter[]
}

const MAX_CHAPTERS = 6000
const CACHE_TTL = 600000
const cache = new Map<string, { expires: number; album: KwtingAlbum }>()
const inflight = new Map<string, Promise<KwtingAlbum>>()

export function isKwtingMeta(meta: { platform?: string; name?: string } | null | undefined) {
  return !!meta && /酷我听书|酷我聽書/i.test(String(meta.platform || '') + ' ' + String(meta.name || ''))
}

export function kwtingAlbumId(item: any) {
  for (const value of [item?.albumId, item?.__albumId, item?.__bookId, item?.id]) {
    const raw = String(value ?? '').trim()
    if (/^\d{1,15}$/.test(raw)) return raw
    const match = raw.match(/^kwting_album_(\d{1,15})$/i)
    if (match) return match[1]
  }
  return ''
}

function parseAlbum(albumId: string, raw: unknown): KwtingAlbum {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('听书章节格式无效')
  const payload = raw as Record<string, any>
  if (payload.albumId != null && String(payload.albumId) !== albumId)
    throw Error('听书章节格式无效')
  if (!Array.isArray(payload.items)) throw Error('听书章节格式无效')
  const items: KwtingChapter[] = []
  for (const row of payload.items) {
    if (!row || typeof row !== 'object') continue
    const id = typeof row.id === 'string' ? row.id.trim() : ''
    const title = typeof row.title === 'string' ? row.title.trim() : ''
    if (!/^kwting_song_\d{1,20}$/.test(id) || !title) continue
    const duration = Number(row.duration)
    items.push({
      id,
      title: title.slice(0, 400),
      artist: typeof row.artist === 'string' ? row.artist.trim().slice(0, 120) : '',
      duration: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 0,
    })
    if (items.length >= MAX_CHAPTERS) break
  }
  if (!items.length) throw Error('听书章节为空')
  const total = Number(payload.total)
  return {
    albumId,
    title: typeof payload.title === 'string' ? payload.title.trim().slice(0, 200) : '',
    artist: typeof payload.artist === 'string' ? payload.artist.trim().slice(0, 200) : '',
    artwork:
      typeof payload.artwork === 'string' && payload.artwork.length <= 500
        ? payload.artwork.trim()
        : '',
    total: Number.isFinite(total) && total > 0 ? Math.floor(total) : items.length,
    items,
  }
}

export function fetchKwtingAlbum(
  albumId: string,
  fetcher: typeof fetch = fetch,
): Promise<KwtingAlbum> {
  if (!/^\d{1,15}$/.test(albumId)) return Promise.reject(Error('专辑标识无效'))
  const recent = cache.get(albumId)
  if (recent && recent.expires > Date.now()) return Promise.resolve(recent.album)
  const waiting = inflight.get(albumId)
  if (waiting) return waiting
  const task = Promise.resolve()
    .then(async () => {
      const response = await fetcher('/api/music/kwting/album/' + albumId, {
        method: 'GET',
        credentials: 'omit',
        headers: { Accept: 'application/json' },
      })
      if (!response.ok) {
        let payload: any = null
        try {
          payload = await response.json()
        } catch {}
        throw Object.assign(
          Error(typeof payload?.error === 'string' ? payload.error : '听书章节加载失败'),
          {
            code:
              typeof payload?.code === 'string'
                ? payload.code
                : response.status === 404
                  ? 'empty'
                  : 'network',
          },
        )
      }
      let raw: unknown
      try {
        raw = await response.json()
      } catch {
        throw Object.assign(Error('听书章节格式无效'), { code: 'network' })
      }
      return parseAlbum(albumId, raw)
    })
    .then((album) => {
      cache.set(albumId, { expires: Date.now() + CACHE_TTL, album })
      while (cache.size > 12) {
        const oldest = cache.keys().next().value
        if (oldest === undefined) break
        cache.delete(oldest)
      }
      return album
    })
    .finally(() => inflight.delete(albumId))
  inflight.set(albumId, task)
  return task
}
