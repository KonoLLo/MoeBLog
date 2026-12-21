type Request = (id: string, method: string, ...args: any[]) => Promise<any>
type Tile = { id: string | number; title: string; provider: string; [key: string]: any }

// The same numeric list ID can represent different content on each platform.
export function createDiscovery(call: Request) {
  const cache = new Map<string, { expires: number; items: Tile[] }>()
  const inflight = new Map<string, Promise<Tile[]>>()
  const subsequent = new WeakMap<Tile[],number>()
  async function fetchTiles(id: string, top: boolean, page=1) {
    const tag = id === 'mg' ? { id: '1001076096' } : {}
    const data = top ? await call(id, 'getTopLists') : await call(id, 'getRecommendSheetsByTag', tag, page)
    const rows = top ? data.flatMap((group: any) => group.data || []) : data.data
    const seen = new Set<string>()
    const result = rows
      .filter((row: any) => {
        if (!row?.title || row.id == null || seen.has(String(row.id))) return false
        seen.add(String(row.id))
        return true
      })

      .map((row: any) => ({ ...row, provider: id })) as Tile[]
    if(!top&&result.length&&data.isEnd!==true)subsequent.set(result,page+1)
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
    const { provider, ...item } = tile
    return call(provider, top ? 'getTopListDetail' : 'getMusicSheetInfo', item, page)
  }
  return { load, detail, fetchTiles, subsequent }
}
