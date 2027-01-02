import { matchesVideoTitle } from '@shared/media/videoTitle'
import { groupResults, searchAlternative, searchKey, type RawVideoItem, type GroupedVideo } from './videoResults'
export type { GroupedVideo } from './videoResults'
import { api } from '@/lib/api'
import { throwIfAborted } from '@/lib/abort'
import { levelMap, type SourceLevel } from '@/lib/sourceSearch'

export interface VideoSearchIssue {
  siteId: number
  siteName: string
  reason: 'timeout' | 'unavailable' | 'empty'
}

interface SearchOptions {
  version?: string
  retry?: boolean
  onIssues?: (issues: VideoSearchIssue[]) => void
  onRows?: (rows: RawVideoItem[], done: number, total: number) => void
}

interface SiteResult {
  siteId: number
  site: string
  ok: boolean
  reason?: VideoSearchIssue['reason']
  items: RawVideoItem[]
}

/** 搜索前始终重取启用状态、分级与普通源配置摘要。旧服务器没有摘要时禁用会话缓存。 */
export async function loadVideoSearchScope(signal?: AbortSignal) {
  const data = await api<{ sources: SourceLevel[]; version?: string }>(
    '/api/video/source-levels', { signal, cache: 'no-store' })
  const levels = levelMap(data.sources || [])
  const ids = [...levels].filter(([, special]) => !special).map(([id]) => id)
  return { levels, ids, version: data.version || '' }
}

const BATCH = 6
const STORAGE = 'video.search.v1'
const TTL = 120_000
type SavedResult = SiteResult & { keyword: string; expires: number }

// 只保存最近的成功响应。版本覆盖完整普通源集合，实际读取还须命中本轮指定的站点 ID。
function readCache(version: string): SavedResult[] {
  if (!version) return []
  try {
    const data = JSON.parse(sessionStorage.getItem(STORAGE) || 'null')
    if (data?.version === version) {
      return data.rows.filter((row: SavedResult) => row.ok && row.expires > Date.now()
        && Array.isArray(row.items) && row.items.every(item => item.siteId === row.siteId && typeof item.name === 'string'))
    }
  } catch { /* 隐私模式或数据损坏时直接请求 */ }
  return []
}

function saveCache(version: string, keyword: string, fresh: SiteResult[]) {
  if (!version || !fresh.length) return
  const ids = new Set(fresh.map(row => row.siteId))
  const rows = readCache(version).filter(row => row.keyword !== keyword || !ids.has(row.siteId))
  const expires = Date.now() + TTL
  rows.push(...fresh.map(row => ({ ...row, keyword, expires })))
  try {
    sessionStorage.setItem(STORAGE, JSON.stringify({ version, rows: rows.slice(-100) }))
  } catch { /* 超出会话存储额度不影响搜索 */ }
}

async function* responses(keyword: string, ids: number[], signal?: AbortSignal): AsyncGenerator<SiteResult> {
  const url = '/api/video/search?q=' + encodeURIComponent(keyword) + '&ids=' + ids.join(',') + '&stream=1'
  const res = await fetch(url, { signal, cache: 'no-store' })
  if (!res.ok) throw new Error('搜索请求失败')
  if (!res.headers.get('content-type')?.includes('application/x-ndjson')) {
    const data: { items: RawVideoItem[]; sites?: Partial<SiteResult>[] } = await res.json()
    // 旧批量响应只有站名，没有 ID。优先按条目归属，无法定位的错误不当作成功空列表缓存。
    for (const siteId of ids) {
      const items = data.items.filter(item => item.siteId === siteId)
      const status = data.sites?.find(row => row.siteId === siteId)
      const ok = status?.ok ?? (items.length > 0 || !data.sites?.some(row => row.ok === false))
      yield { siteId, site: status?.site || items[0]?.siteName || '', items, ok, reason: status?.reason }
    }
    return
  }

  if (!res.body) return
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      const lines = (pending + decoder.decode(value, { stream: !done })).split('\n')
      pending = done ? '' : lines.pop()!
      for (const line of lines) {
        if (!line.trim()) continue
        let row: SiteResult
        try { row = JSON.parse(line) } catch { continue }
        if (row && typeof row.ok === 'boolean' && Array.isArray(row.items)
          && row.items.every(item => item?.siteId === row.siteId && typeof item.name === 'string')) yield row
      }
      if (done) return
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

async function* readChunk(keyword: string, ids: number[], signal?: AbortSignal) {
  try {
    yield* responses(keyword, ids, signal)
  } catch {
    // 网络错误由调用方对缺失站点补报，取消则终止整个搜索。
    throwIfAborted(signal)
  }
}

/** 每批最多六站，流式响应逐站回调。进度含去掉标点后的补搜，失败站只在用户重试时再查。 */
export async function aggregateSearch(
  q: string,
  siteIds: number[],
  onBatch?: (merged: GroupedVideo[], done: number, total: number, raw: RawVideoItem[]) => void,
  signal?: AbortSignal,
  options: SearchOptions = {},
): Promise<GroupedVideo[]> {
  throwIfAborted(signal)
  const ids = [...new Set(siteIds)]
  const { version = '', retry, onIssues, onRows } = options
  const issues = new Map<number, VideoSearchIssue>()
  const acc: RawVideoItem[] = []
  const want = searchKey(q)
  const alternative = searchAlternative(q)
  let extra: number[] = []
  const merged = () => groupResults(acc).sort((a, b) =>
    Number(searchKey(b.name) === want) - Number(searchKey(a.name) === want))
  let done = 0
  let total = ids.length

  async function round(keyword: string, targets: number[], supplement: boolean) {
    const pending = new Set(targets)
    const fresh: SiteResult[] = []
    function accept(row: SiteResult) {
      throwIfAborted(signal)
      if (!pending.has(row.siteId)) return
      const items = row.ok ? row.items.filter(item => item.siteId === row.siteId && item.vodId
        && item.name && item.name !== '未命名' && matchesVideoTitle(item.name, want, supplement)) : []
      pending.delete(row.siteId)
      acc.push(...items)
      if (items.length) issues.delete(row.siteId)
      else if (!row.ok || !supplement || issues.has(row.siteId)) {
        issues.set(row.siteId, { siteId: row.siteId, siteName: row.site || issues.get(row.siteId)?.siteName || '',
          reason: row.ok ? 'empty' : row.reason === 'timeout' ? 'timeout' : 'unavailable' })
      }
      done++
      if (!pending.size && !supplement && alternative && !acc.some(it => searchKey(it.name) === want)) {
        extra = ids.filter(id => !issues.has(id) || issues.get(id)?.reason === 'empty')
        total += extra.length
      }
      onIssues?.([...issues.values()])
      onRows?.(acc.slice(), done, total)
      onBatch?.(merged(), done, total, acc.slice())
    }

    if (!retry) {
      for (const row of readCache(version)) if (row.keyword === keyword) accept(row)
    }
    const remaining = [...pending]
    const chunks: number[][] = []
    for (let i = 0; i < remaining.length; i += BATCH) chunks.push(remaining.slice(i, i + BATCH))
    // 大型订阅也只并发三批，取消后不再启动排队中的 Worker 请求。
    let next = 0
    async function worker() {
      while (next < chunks.length) {
        throwIfAborted(signal)
        const chunk = chunks[next++]
        for await (const row of readChunk(keyword, chunk, signal)) {
          if (!chunk.includes(row.siteId) || !pending.has(row.siteId)) continue
          accept(row)
          if (row.ok) fresh.push(row)
        }
        // HTTP 失败、断流和缺行只影响尚未收到响应的站点。
        for (const siteId of chunk) if (pending.has(siteId)) accept({ siteId, site: '', ok: false, items: [] })
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, chunks.length) }, worker))
    throwIfAborted(signal)
    saveCache(version, keyword, fresh)
  }

  await round(q, ids, false)
  if (extra.length) await round(alternative, extra, true)
  return merged()
}
