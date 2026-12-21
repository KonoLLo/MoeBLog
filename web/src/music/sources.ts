export const MUSIC_SOURCE_KEY = 'music.source'
export const ALL_SOURCES = 'all'

export type MusicSource = { id: string; name: string }

type SourceConfig = {
  music_sources?: string
  music_default?: string
}

export function resolveMusicSources(
  catalog: MusicSource[],
  cfg: SourceConfig | null | undefined,
  saved?: string | null,
) {
  const allowed =
    cfg?.music_sources === undefined
      ? null
      : new Set(
          (cfg?.music_sources || '')
            .split(',')
            .map((id) => id.trim())
            .filter(Boolean),
        )
  const enabled = (id: string) => !!cfg && (allowed === null || allowed.has(id))
  const sources = catalog.filter((p) => enabled(p.id))
  if (!sources.length)
    return { sources, source: ALL_SOURCES, notice: '', fallback: false }
  const preferred = sources.find((p) => p.id === cfg?.music_default) ?? sources[0]
  const stored = (saved || '').trim()
  if (!stored) return { sources, source: preferred.id, notice: '', fallback: false }
  if (stored === ALL_SOURCES)
    return { sources, source: ALL_SOURCES, notice: '', fallback: false }
  if (sources.some((p) => p.id === stored))
    return { sources, source: stored, notice: '', fallback: false }
  const label = catalog.find((p) => p.id === stored)?.name || stored
  return {
    sources,
    source: preferred.id,
    notice: `所选音源「${label}」不可用，已切换到「${preferred.name}」`,
    fallback: true,
  }
}

export function musicSourceOptions(sources: MusicSource[]) {
  if (!sources.length) return []
  return [
    { value: ALL_SOURCES, label: '全部音源' },
    ...sources.map((p) => ({ value: p.id, label: p.name })),
  ]
}

export function pickMusicSources(sources: MusicSource[], source: string) {
  if (!sources.length) return []
  return source === ALL_SOURCES ? sources : sources.filter((p) => p.id === source)
}

export type SourceKind = 'song' | 'book'
export function sourceKinds(catalog: MusicSource[], raw?: string): Record<string, SourceKind> {
  let overrides: Record<string, unknown> = {}
  try { overrides = JSON.parse(raw || '{}') || {} } catch {}
  return Object.fromEntries(catalog.map(p => {
    const kind = overrides[p.id]
    const fallback = /^(kws|kwting|ximalaya-sourceplugin)$/.test(p.id) || /听书|聽書|有声书|喜马拉雅/.test(p.name)
    return [p.id, kind === 'song' || kind === 'book' ? kind : fallback ? 'book' : 'song']
  }))
}
