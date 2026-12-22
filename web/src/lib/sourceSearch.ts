import { api } from './api'

export interface SourceLevel { id: number; is_special?: number | boolean }
export type SourceLevels = Map<number, boolean>

export function levelMap(rows: readonly SourceLevel[]): SourceLevels {
  return new Map(rows.map(row => [row.id, row.is_special === true || row.is_special === 1]))
}

/** 搜索前只重取很小的开启状态/分级清单，避免老脚本缓存参与错误的搜索范围。 */
export async function loadSearchLevels(kind: 'video' | 'comic' | 'read', signal?: AbortSignal): Promise<SourceLevels> {
  const data = await api<{ sources: SourceLevel[] }>('/api/' + kind + '/source-levels', { signal, cache: 'no-store' })
  return levelMap(data.sources || [])
}

export function sourceLabel(name: string, special: boolean | undefined): string {
  return special ? name + ' · 特殊源' : name
}

export function chooseSearchSources<T>(
  sources: readonly T[],
  idOf: (item: T) => number | undefined,
  levels: SourceLevels,
  selected: number | undefined,
  options: { includeSpecial?: boolean; explicitSpecial?: number; exclude?: number } = {},
): T[] {
  // Only enabled IDs returned by the server may take part. Explicit choice may
  // select one special source; it never implicitly enables other special sources.
  const available = sources.filter(s => {
    const id = idOf(s)
    return id != null && levels.has(id)
  })
  const ordinary = (s: T) => options.includeSpecial || !levels.get(idOf(s)!)
  if (options.exclude != null) return available.filter(s => idOf(s) !== options.exclude && ordinary(s))
  const current = available.find(s => idOf(s) === selected)
  if (current && (ordinary(current) || options.explicitSpecial === selected)) return [current]
  return available.filter(ordinary)
}
