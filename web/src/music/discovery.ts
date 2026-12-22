import { fetchKwtingAlbum, isKwtingMeta, kwtingAlbumId, type KwtingAlbum } from './kwting'

import { throwIfAborted } from '../lib/abort'
type Request = (id: string, method: string, ...args: any[]) => Promise<any>
type Tile = { id: string | number; title: string; provider: string; _top?: boolean; [key: string]: any }

export type SourceMeta = {
  methods: string[]
  searchTypes: string[]
  defaultSearchType: string
  name: string
  platform: string
  qualities: string[]
}

function unsupported(message: string) {
  return Object.assign(Error(message), { code: 'unsupported' })
}

function isUnsupported(error: unknown) {
  const e = error as { code?: string; message?: string } | null
  return e?.code === 'unsupported' || /unsupported|不支持/.test(e?.message || '')
}

export type DiscoveryOptions = {
  loadKwtingAlbum?: (albumId: string) => Promise<KwtingAlbum>
  callWithSignal?: (signal: AbortSignal, id: string, method: string, ...args: any[]) => Promise<any>
}

// The same numeric list ID can represent different content on each platform.
export function createDiscovery(call: Request, options: DiscoveryOptions = {}) {
  const loadKwtingAlbum = options.loadKwtingAlbum ?? fetchKwtingAlbum
  const request = (signal: AbortSignal | undefined, id: string, method: string, ...args: any[]) => {
    throwIfAborted(signal)
    return signal && options.callWithSignal ? options.callWithSignal(signal,id,method,...args) : call(id,method,...args)
  }
  const cache = new Map<string, { expires: number; items: Tile[] }>()
  const inflight = new Map<string, Promise<Tile[]>>()
  const metas = new Map<string, SourceMeta | null>()
  const metaTasks = new Map<string, Promise<SourceMeta | null>>()
  const subsequent = new WeakMap<Tile[], number>()

  async function describe(id: string, signal?: AbortSignal): Promise<SourceMeta | null> {
    throwIfAborted(signal)
    if (metas.has(id)) return metas.get(id) ?? null
    const waiting = metaTasks.get(id)
    if (waiting && !signal) return waiting
    const task = Promise.resolve()
      .then(() => request(signal, id, '__meta'))
      .then(
        (raw) => {
          if (!raw || !Array.isArray(raw.methods) || !raw.methods.length) {
            metas.set(id, null)
            return null
          }
          const meta: SourceMeta = {
            methods: raw.methods.filter((m: any) => typeof m === 'string'),
            searchTypes: Array.isArray(raw.searchTypes)
              ? raw.searchTypes.filter((x: any) => typeof x === 'string')
              : [],
            defaultSearchType: typeof raw.defaultSearchType === 'string' ? raw.defaultSearchType : '',
            name: typeof raw.name === 'string' ? raw.name : '',
            platform: typeof raw.platform === 'string' ? raw.platform : '',
            qualities: Array.isArray(raw.qualities)
              ? raw.qualities.filter((x: any) => typeof x === 'string')
              : [],
          }
          metas.set(id, meta)
          return meta
        },
        (error) => {
          if (isUnsupported(error)) {
            metas.set(id, null)
            return null
          }
          throw error
        },
      )
      .finally(() => { if (!signal) metaTasks.delete(id) })
    if (!signal) metaTasks.set(id, task)
    return task
  }

  async function fetchTiles(id: string, top: boolean, page = 1, signal?: AbortSignal) {
    const meta = await describe(id, signal)
    let rows: any[] = []
    let effectiveTop = top
    let fromRecommend = false
    let data: any
    if (!meta) {
      data = top ? await request(signal,id, 'getTopLists') : await request(signal,id, 'getRecommendSheetsByTag', {}, page)
      rows = top
        ? Array.isArray(data)
          ? data.flatMap((group: any) => group?.data || [])
          : []
        : Array.isArray(data?.data)
          ? data.data
          : Array.isArray(data)
            ? data
            : []
      if (!top) fromRecommend = true
    } else {
      const has = (method: string) => meta.methods.includes(method)
      if (top) {
        if (!has('getTopLists')) throw unsupported('该音源不支持榜单')
        data = await request(signal,id, 'getTopLists')
        rows = Array.isArray(data)
          ? data.flatMap((group: any) => group?.data || [])
          : []
      } else if (has('getRecommendSheetsByTag')) {
        data = await request(signal,id, 'getRecommendSheetsByTag', {}, page)
        rows = Array.isArray(data?.data)
          ? data.data
          : Array.isArray(data)
            ? data
            : []
        fromRecommend = true
      } else if (has('getTopLists')) {
        data = await request(signal,id, 'getTopLists')
        rows = Array.isArray(data)
          ? data.flatMap((group: any) => group?.data || [])
          : []
        effectiveTop = true
      } else {
        throw unsupported('该音源不支持推荐或榜单')
      }
    }
    const seen = new Set<string>()
    const result = rows
      .filter((row: any) => {
        if (!row?.title || row.id == null || seen.has(String(row.id))) return false
        seen.add(String(row.id))
        return true
      })
      .map((row: any) => {
        const tile: Tile = { ...row, provider: id }
        if (effectiveTop) tile._top = true
        return tile
      }) as Tile[]
    if (fromRecommend && result.length && data?.isEnd !== true) subsequent.set(result, page + 1)
    return result
  }

  function load(id: string, top: boolean, signal?: AbortSignal) {
    throwIfAborted(signal)
    const key = id + (top ? ':top' : ':sheets')
    const recent = cache.get(key)
    if (recent && recent.expires > Date.now()) return Promise.resolve(recent.items)
    const existing = inflight.get(key)
    if (existing && !signal) return existing
    const task = fetchTiles(id, top, 1, signal)
      .then((items) => {
        if (items.length) cache.set(key, { expires: Date.now() + 600000, items })
        return items
      })
      .finally(() => { if (!signal) inflight.delete(key) })
    if (!signal) inflight.set(key, task)
    return task
  }

  async function detail(tile: Tile, top: boolean, page: number, signal?: AbortSignal) {
    const { provider, _top, ...item } = tile
    const isTop = top || _top === true
    const meta = await describe(provider, signal)
    if (!meta) return request(signal,provider, isTop ? 'getTopListDetail' : 'getMusicSheetInfo', item, page)
    const has = (method: string) => meta.methods.includes(method)
    if (isTop) {
      if (!has('getTopListDetail')) throw unsupported('该音源不支持榜单详情')
      return request(signal,provider, 'getTopListDetail', item, page)
    }
    const methods = ['getMusicSheetInfo', 'getAlbumInfo'].filter(has)
    if (isKwtingMeta(meta)) {
      const albumId = kwtingAlbumId(item)
      if (albumId) {
        try {
          const album = await loadKwtingAlbum(albumId)
          if (album && Array.isArray(album.items) && album.items.length) {
            const artwork = album.artwork || String(tile.artwork || tile.coverImg || '')
            const albumItem = {
              id: 'kwting_album_' + albumId,
              albumId,
              title: album.title || tile.title,
              artist: album.artist || String(tile.artist || ''),
              artwork,
              worksNum: album.total || album.items.length,
            }
            return {
              musicList:
                page > 1
                  ? []
                  : album.items.map((chapter) => ({
                      ...chapter,
                      artwork,
                      albumId,
                    })),
              isEnd: true,
              total: album.total || album.items.length,
              albumItem,
              sheetItem: albumItem,
            }
          }
        } catch {}
      }
    }
    if (!methods.length) throw unsupported('该音源不支持专辑详情')
    let failure: unknown
    for (const method of methods) {
      try {
        const result = await request(signal,provider, method, item, page)
        if (result != null) return result
      } catch (error) {
        if (failure === undefined) failure = error
      }
    }
    throw failure ?? Error('列表加载失败')
  }

  // SpaceDJ's search endpoint can deny a request even when its public charts work.
  // Search only the two overview pages and keep the scope explicit in the UI.
  const previews = new Map<string, {until:number; rows:any[]}>()
  async function searchTracks(id:string, query:string, type:string, signal?:AbortSignal) {
    throwIfAborted(signal)
    const space = type === 'music' && /^(dj|spacedj)$/i.test(id)
    const recent = space && previews.get(id)
    let rows = recent && recent.until > Date.now() ? recent.rows : undefined
    if (!rows) {
      try {
        return await request(signal,id, 'search', query, 1, type)
      } catch (e) {
        throwIfAborted(signal)
        if (!space || !/403|forbidden/i.test(String(e))) throw e
        const tiles = (await load(id,true,signal)).filter(t => ['single_all','cycle_all'].includes(String(t.id)))
        const batches = await Promise.allSettled(tiles.map(t=>detail(t,true,1,signal)))
        throwIfAborted(signal)
        rows = batches.flatMap(b=>b.status === 'fulfilled' && Array.isArray(b.value?.musicList) ? b.value.musicList : [])
        if (!rows.length) throw e
        previews.set(id,{until:Date.now()+300000,rows})
      }
    }
    const normalize = (s:string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g,'')
    const needle = normalize(query)
    return {data:rows.filter(r=>normalize(String(r.title||'')+' '+String(r.artist||'')).includes(needle)),
      isEnd:true, previewCount:rows.length}
  }
  return { load, detail, fetchTiles, subsequent, describe, searchTracks }
}
