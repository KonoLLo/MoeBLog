export interface ProgressItem {
  title: string
  episode: string
  position_sec: number
  duration_sec: number
  video_id: string
  site_name: string
}

// 与 watch_progress 的唯一键一致。保留本次播放的位置，包括用户主动回退的情况。
export function mergeHistory(latest: ProgressItem[], older: ProgressItem[]) {
  const rows = new Map<string, ProgressItem>()
  for (const row of [...latest, ...older]) {
    const id = JSON.stringify([row.site_name, row.video_id, row.episode])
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
