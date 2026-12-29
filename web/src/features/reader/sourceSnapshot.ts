export const originals = {
  comicabc: 'https://www.8comic.com/rank/',
  ixdzs8: 'https://ixdzs8.com/hot/',
  shencou: 'https://www.wowenku.com/top/',
}
export type SnapshotKind = keyof typeof originals
export function bookKind(url?: string): SnapshotKind | undefined {
  if (/^https?:\/\/(?:m\.|www\.)?(?:wowenku|shencou)\.com(?:\/|$)/i.test(url || '')) return 'shencou'
  if (/^https?:\/\/ixdzs8\.com(?:\/|$)/i.test(url || '')) return 'ixdzs8'
}
// Only keep the public preview, never an entire source definition or chapter.
export function snapshot(kind:SnapshotKind, source:string|number, rows:any[], storage:Storage, sourceId?:number) {
  // 小说下标可能随后台排序变化；不将无法归属的旧站点缓存挂到另一书源。
  if (kind !== 'comicabc' && !Number.isSafeInteger(sourceId)) return []
  const key = kind === 'comicabc' ? 'moe.lastShelves.v1.' + kind : 'moe.lastShelves.v2.' + kind + '.' + sourceId
  const saving=rows.length>0
  if (saving && rows.some(row=>row.items.some((b:any)=>b.sourceKey!==source))) return []
  if (!saving) {
    const saved=JSON.parse(storage.getItem(key)||'null')
    if (!saved || !Number.isFinite(saved.at) || Date.now()-saved.at>7*86400000) return []
    rows=saved.rows
  }
  const clean=rows.slice(0,2).map((row,index) => {
    const items = row.items.slice(0,6).flatMap((b:any) => {
      const id = String(b?.id || '')
      if (kind === 'comicabc' ? !/^\d{1,14}$/.test(id) : bookKind(id) !== kind) return []
      if (typeof b.title !== 'string' || !b.title.trim()) return []
      const cover = /^https:\/\/[^?#]+$/i.test(b.cover || '') ? b.cover : ''
      return [{ id, sourceKey:source, title:b.title.slice(0,160), cover,
        subTitle:String(b.subTitle || b.author || '').slice(0,80) }]
    })
    return { key:'last-'+index, title:String(row.title || '').slice(0,60), ranked:!!row.ranked, items }
  }).filter(row=>row.items.length)
  if (!saving) return clean
  if (clean.length) storage.setItem(key,JSON.stringify({at:Date.now(),rows:clean}))
  return []
}
