export interface ProgressItem {
  title: string
  episode: string
  position_sec: number
  duration_sec: number
  video_id: string
  site_name: string
  cover?: string
}

export const historyKey = (item: ProgressItem) => JSON.stringify([item.site_name,item.video_id,item.episode])

export function sameVideoProgress(latest: ProgressItem | undefined, item: ProgressItem) {
  return !!latest && historyKey(latest) === historyKey(item)
    && latest.position_sec === item.position_sec && latest.duration_sec === item.duration_sec
    && latest.title === item.title && latest.cover === item.cover
}

export function videoPoster(value?: string | null) {
  if (typeof value !== 'string' || !value || value.length > 4096) return
  try {
    const url = new URL(value.replace(/^\/\//, 'https://'))
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch { /* The source did not supply a usable poster. */ }
}

// 与 watch_progress 的唯一键一致。保留本次播放的位置，包括用户主动回退的情况。
export function mergeHistory(latest: ProgressItem[], older: ProgressItem[]) {
  const rows = new Map<string, ProgressItem>()
  for (const row of [...latest, ...older]) {
    const id = historyKey(row)
    if (!rows.has(id)) rows.set(id, row)
    if (rows.size === 20) break
  }
  return [...rows.values()]
}


const HISTORY_KEY = 'moehub_video_history_v1'

export function readVideoSetting(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}
export function writeVideoSetting(key: string, value: string): boolean {
  try { localStorage.setItem(key, value); return true } catch { return false }
}
export function readLocalHistory(): ProgressItem[] {
  try {
    const rows: unknown = JSON.parse(readVideoSetting(HISTORY_KEY) || '[]')
    if (!Array.isArray(rows)) return []
    return rows.filter(row => row && typeof row.site_name === 'string' &&
      typeof row.video_id === 'string' && typeof row.episode === 'string' &&
      Number.isFinite(row.position_sec) && Number.isFinite(row.duration_sec)).slice(0, 20)
  } catch { return [] }
}
export function saveLocalHistory(rows: ProgressItem[]): boolean {
  return writeVideoSetting(HISTORY_KEY, JSON.stringify(rows.slice(0, 20)))
}
