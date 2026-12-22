import { groupResults, searchAlternative, searchKey, type RawVideoItem, type GroupedVideo } from './videoResults'
export type { GroupedVideo } from './videoResults'
import { api } from '@/lib/api'
import { isAbortError } from '@/lib/abort'
import { loadSearchLevels } from './sourceSearch'

/**
 * 视频搜索始终聚合服务器当前启用的源，与浏览选中的站点和旧的默认源设置无关。
 * 只在访客主动勾选时加入特殊源；不依赖可能已经过期的浏览站点列表。
 */
export async function loadVideoSearchScope(includeSpecial = false, signal?: AbortSignal) {
  const levels = await loadSearchLevels('video', signal)
  const ids = [...levels].filter(([, special]) => includeSpecial || !special).map(([id]) => id)
  return { levels, ids, allowSpecial: includeSpecial }
}

/**
 * 免费档「同时 6 条外部连接」的上限是按单次 Worker 请求算的，
 * 所以一批最多 6 个站；要同时跑更多站得由浏览器并发多个请求，而不是在一个请求里分批串行。
 */
const BATCH = 6

/**
 * 聚合搜索：把站按 6 个一组并发请求，哪一组先回来就先渲染哪一组。
 *
 * onBatch 每完成一组回调一次（拿到的是当前已合并的结果），所以首屏不用等最慢的那批。
 * 单批失败只少一批结果，不会把整次搜索判死。
 */
export async function aggregateSearch(
  q: string,
  siteIds: number[],
  onBatch?: (merged: GroupedVideo[], doneBatches: number, totalBatches: number) => void,
  signal?: AbortSignal,
  includeSpecial = false,
): Promise<GroupedVideo[]> {
  const chunks: number[][] = []
  for (let i = 0; i < siteIds.length; i += BATCH) chunks.push(siteIds.slice(i, i + BATCH))

  const acc: RawVideoItem[] = []
  let done = 0

  const alternative = searchAlternative(q)
  const want = searchKey(q)
  const merged = () => groupResults(acc).sort((a, b) =>
    Number(searchKey(b.name) === want) - Number(searchKey(a.name) === want))

  async function round(keyword: string, retry: boolean) {
    await Promise.all(chunks.map(async (ids) => {
      try {
        const r = await api<{ items: RawVideoItem[] }>(
          '/api/video/search?q=' + encodeURIComponent(keyword) + '&ids=' + ids.join(',') + (includeSpecial ? '&includeSpecial=1' : ''),
          { signal },
        )
        const items = r.items || []
        acc.push(...(retry ? items.filter(it => searchKey(it.name) === want) : items))
      } catch (e) {
        if (signal?.aborted || isAbortError(e)) throw e
      }
      if (signal?.aborted) return
      done++
      if (done < chunks.length || retry) onBatch?.(merged(), done, chunks.length * (retry ? 2 : 1))
    }))
  }

  await round(q, false)
  const first = merged()
  if (signal?.aborted) return []
  const retry = alternative && !first.some(it => searchKey(it.name) === want)
  onBatch?.(first, done, chunks.length * (retry ? 2 : 1))
  if (!retry || signal?.aborted) return first
  await round(alternative, true)
  return merged()
}
