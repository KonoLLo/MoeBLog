export type Plugin = { id: string; name: string; hash: string; custom?: boolean; authHost?: string }

export function musicCatalog(raw?: string, order?: string): Plugin[] {
  const map = new Map<string, Plugin>()
  try {
    const rows = JSON.parse(raw || '[]')
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (!row || row.custom !== true) continue
        if (typeof row.id !== 'string' || !/^[a-z0-9_-]{1,48}$/.test(row.id)) continue
        if (typeof row.hash !== 'string' || !/^[a-f0-9]{64}$/.test(row.hash)) continue
        const item: Plugin = {
          id: row.id,
          name: String(row.name || row.id).trim().slice(0, 48) || row.id,
          hash: row.hash,
          custom: true,
        }
        if (typeof row.authHost === 'string' && row.authHost) item.authHost = row.authHost
        map.set(row.id, item)
      }
    }
  } catch {}
  const list = [...map.values()]
  if (!order) return list
  const ids = order.split(',')
  const pos = (p: Plugin) => (ids.includes(p.id) ? ids.indexOf(p.id) : ids.length)
  return list.sort((a, b) => pos(a) - pos(b))
}
