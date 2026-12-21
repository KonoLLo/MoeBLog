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

// The same numeric list ID can represent different content on each platform.
export function createDiscovery(call: Request) {
  const cache = new Map<string, { expires: number; items: Tile[] }>()
  const inflight = new Map<string, Promise<Tile[]>>()
  const metas = new Map<string, SourceMeta | null>()
  const metaTasks = new Map<string, Promise<SourceMeta | null>>()
  const subsequent = new WeakMap<Tile[], number>()

  async function describe(id: string): Promise<SourceMeta | null> {
    if (metas.has(id)) return metas.get(id) ?? null
    const waiting = metaTasks.get(id)
    if (waiting) return waiting
    const task = Promise.resolve()
      .then(() => call(id, '__meta'))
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
      .finally(() => metaTasks.delete(id))
    metaTasks.set(id, task)
    return task
  }

  async function fetchTiles(id: string, top: boolean, page = 1) {
    const meta = await describe(id)
    let rows: any[] = []
    let effectiveTop = top
    let fromRecommend = false
    let data: any
    if (!meta) {
      data = top ? await call(id, 'getTopLists') : await call(id, 'getRecommendSheetsByTag', {}, page)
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
        data = await call(id, 'getTopLists')
        rows = Array.isArray(data)
          ? data.flatMap((group: any) => group?.data || [])
          : []
      } else if (has('getRecommendSheetsByTag')) {
        data = await call(id, 'getRecommendSheetsByTag', {}, page)
        rows = Array.isArray(data?.data)
          ? data.data
          : Array.isArray(data)
            ? data
            : []
        fromRecommend = true
      } else if (has('getTopLists')) {
        data = await call(id, 'getTopLists')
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

  function load(id: string, top: boolean) {
    const key = id + (top ? ':top' : ':sheets')
    const recent = cache.get(key)
    if (recent && recent.expires > Date.now()) return Promise.resolve(recent.items)
    const existing = inflight.get(key)
    if (existing) return existing
    const task = fetchTiles(id, top)
      .then((items) => {
        if (items.length) cache.set(key, { expires: Date.now() + 600000, items })
        return items
      })
      .finally(() => inflight.delete(key))
    inflight.set(key, task)
    return task
  }

  async function detail(tile: Tile, top: boolean, page: number) {
    const { provider, _top, ...item } = tile
    const isTop = top || _top === true
    const meta = await describe(provider)
    if (!meta) return call(provider, isTop ? 'getTopListDetail' : 'getMusicSheetInfo', item, page)
    const has = (method: string) => meta.methods.includes(method)
    if (isTop) {
      if (!has('getTopListDetail')) throw unsupported('该音源不支持榜单详情')
      return call(provider, 'getTopListDetail', item, page)
    }
    const methods = ['getMusicSheetInfo', 'getAlbumInfo'].filter(has)
    if (!methods.length) throw unsupported('该音源不支持专辑详情')
    let failure: unknown
    for (const method of methods) {
      try {
        const result = await call(provider, method, item, page)
        if (result != null) return result
      } catch (error) {
        if (failure === undefined) failure = error
      }
    }
    throw failure ?? Error('列表加载失败')
  }

  return { load, detail, fetchTiles, subsequent, describe }
}
