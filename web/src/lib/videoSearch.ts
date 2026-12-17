import { api } from '@/lib/api'
import { isAbortError } from '@/lib/abort'

/** 采集站返回的原始条目，一个站一条 */
export interface RawVideoItem {
  siteId: number
  siteName: string
  vodId: string
  name: string
  pic: string | null
  remarks: string | null
  year: string | null
  category: string | null
}

/** 聚合后的一条：同一个片子在多个采集站上的入口 */
export interface GroupedVideo {
  name: string
  pic: string | null
  remarks: string | null
  year: string | null
  category: string | null
  sources: { siteId: number; siteName: string; vodId: string }[]
}

/**
 * 免费档「同时 6 条外部连接」的上限是按单次 Worker 请求算的，
 * 所以一批最多 6 个站；要同时跑更多站得由浏览器并发多个请求，而不是在一个请求里分批串行。
 */
const BATCH = 6

/**
 * 片名标准化，让不同采集站的同一个片子能对上。
 * 去掉空格、标点，以及「国语版」「高清」「更新至xx集」这类各站写法不一的后缀。
 */
function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\s\-_·・:：,，.。!！?？'"“”‘’()（）【】[\]「」《》]/g, '')
    .replace(/(国语版?|粤语版?|日语版?|中文字幕|中字|高清版?|蓝光|超清|全集|完结|更新至.+?集)/g, '')
}

/** 同名结果合并成一条，源多的排前面（能播的概率更高） */
export function groupResults(items: RawVideoItem[]): GroupedVideo[] {
  const map = new Map<string, GroupedVideo>()

  for (const it of items) {
    const title = normalizeName(it.name)
    const key = title && JSON.stringify([title, it.year || ''])
    if (!key) continue

    const src = { siteId: it.siteId, siteName: it.siteName, vodId: it.vodId }
    const hit = map.get(key)

    if (hit) {
      // 同一个站可能返回多条同名结果，播放时只需要一个入口
      if (!hit.sources.some((s) => s.siteId === src.siteId)) hit.sources.push(src)
      if (!hit.pic && it.pic) hit.pic = it.pic
      if (!hit.remarks && it.remarks) hit.remarks = it.remarks
      if (!hit.year && it.year) hit.year = it.year
      if (!hit.category && it.category) hit.category = it.category
    } else {
      map.set(key, {
        name: it.name,
        pic: it.pic,
        remarks: it.remarks,
        year: it.year,
        category: it.category,
        sources: [src],
      })
    }
  }

  return [...map.values()].sort((a, b) => b.sources.length - a.sources.length)
}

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
): Promise<GroupedVideo[]> {
  const chunks: number[][] = []
  for (let i = 0; i < siteIds.length; i += BATCH) chunks.push(siteIds.slice(i, i + BATCH))

  const acc: RawVideoItem[] = []
  let done = 0

  await Promise.all(
    chunks.map(async (ids) => {
      try {
        const r = await api<{ items: RawVideoItem[] }>(
          '/api/video/search?q=' + encodeURIComponent(q) + '&ids=' + ids.join(','),
          { signal },
        )
        if (signal?.aborted) throw new DOMException('请求已取消', 'AbortError')
        acc.push(...(r.items || []))
      } catch (e) {
        if (signal?.aborted || isAbortError(e)) throw e
        /* 这批站全挂了也照常回调，剩下的批不受影响 */
      }
      if (signal?.aborted) return
      onBatch?.(groupResults(acc), ++done, chunks.length)
    }),
  )

  return groupResults(acc)
}
