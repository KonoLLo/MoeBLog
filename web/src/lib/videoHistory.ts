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
