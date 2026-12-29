/** 只有连续采样才能在本地更新。缺少中间记录、旧版接口等情况由调用者重新拉取。 */
export function appendSample<T extends { ts: number }>(
  records: T[], sample: T & { previous_ts?: number | null }, sampledAt: number, hours: number, step: number,
): T[] | undefined {
  const last = records.at(-1)
  if (!last || !sampledAt || !step || sample.ts > sampledAt) return
  // 首次请求趋势时，节点列表的边缘缓存可能还没更新。
  if (last.ts === sample.ts) return records
  if (last.ts !== sample.previous_ts || last.ts > sample.ts) return
  const since = sampledAt - hours * 3600
  const bucket = Math.floor(sample.ts / step)
  return [...records.filter(r => r.ts >= since && Math.floor(r.ts / step) < bucket), sample]
}
