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
  const sources = catalog.filter((p) => p.id !== 'kwting' && enabled(p.id))
  const listening = catalog.some((p) => p.id === 'kwting') && enabled('kwting')
  if (!sources.length)
    return { sources, listening, source: ALL_SOURCES, notice: '', fallback: false }
  const preferred = sources.find((p) => p.id === cfg?.music_default) ?? sources[0]
  const stored = (saved || '').trim()
  if (!stored) return { sources, listening, source: preferred.id, notice: '', fallback: false }
  if (stored === ALL_SOURCES)
    return { sources, listening, source: ALL_SOURCES, notice: '', fallback: false }
  if (sources.some((p) => p.id === stored))
    return { sources, listening, source: stored, notice: '', fallback: false }
  const label = catalog.find((p) => p.id === stored)?.name || stored
  return {
    sources,
    listening,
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
