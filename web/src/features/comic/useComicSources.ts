import { loadSiteConfig } from '@/lib/siteConfig'
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { api } from '@/lib/api'
import { isAbortError, RequestScope } from '@/lib/abort'
import { cacheDelete, cached, TTL } from '@/lib/sessionCache'
import { imagePipeline, loadSources, type LoadedSource } from './comicWorker'
import { levelMap, sourceLabel, type SourceLevels } from '@/lib/sourceSearch'
import type { ComicNavigation } from './navigation'

interface SourceRow {
  preferences?:{settings?:Record<string,string|number|boolean>;search?:(string|null)[]}
  id:number
  source_key: string
  script: string
  has_token?: number | boolean
  has_cookie?: number | boolean
  is_special?: number | boolean
}

export function useComicSources({ err }: ComicNavigation) {
  const sourceIds = new Map<string,number>()
  const sourceLoginHints = reactive(new Map<string,boolean>())
  const bootScope = new RequestScope()
  const sources = ref<LoadedSource[]>([])
  let allSourcesReady: Promise<void> = Promise.resolve()
  /** 空字符串表示不限定书源，全部一起搜 */
  const srcKey = ref('')
  const levels = ref<SourceLevels>(new Map())
  const booting = ref(true)
  /** 各书源的封面要不要走 Worker 管线，按 sourceKey 记；源加载完就一次性问出来 */
  const thumbWorker = reactive<Record<string, boolean>>({})
  const searchDefaults = new Map<string,(string|null)[]>()

  const sourceOptions = computed(() =>
    sources.value.length
      ? [
          { value: '', label: '全部书源（搜索普通源）' },
          ...sources.value.map(s => {
            const special = levels.value.get(sourceIds.get(s.key) ?? 0)
            return { value: s.key, label: sourceLabel(s.name || s.key, special), browseOnly: special || s.canSearch === false }
          }),
        ]
      : [],
  )
  /** 书源名：结果卡片右上角标出处 */
  function sourceName(key: string) {
    return sources.value.find((s) => s.key === key)?.name || key
  }

  function loadSourceRows(signal?: AbortSignal, fresh = false) {
    if (fresh) cacheDelete('comic:sources:v6')
    return cached<SourceRow[]>(
      'comic:sources:v6',
      TTL.sources,
      async (runSignal) => {
        const d = await api<{ sources: SourceRow[] }>('/api/comic/sources?v=6', {
          signal: runSignal, cache: fresh ? 'reload' : 'default',
        })
        return d.sources || []
      },
      signal,
      (rows) => rows.length > 0,
    )
  }

  async function boot(fresh = false) {
    booting.value = true
    err.value = ''
    const signal = bootScope.next()
    let releaseFirst!: () => void
    const first = new Promise<void>(resolve => { releaseFirst = resolve })
    allSourcesReady = (async () => {
      try {
        // 配置和脚本并行获取；默认源先初始化，失败时自然尝试下一个。
        const [rows, cfg] = await Promise.all([loadSourceRows(signal, fresh), loadSiteConfig().catch(()=>null)])
        if (signal.aborted) return
        if (!rows.length) {
          err.value = '还没有添加漫画源。在后台「漫画源」里导入 Venera 的 .js 书源文件。'
          return
        }
        levels.value = levelMap(rows)
        const ids = new Map(rows.map(row => [row.source_key, row.id]))
        const order = new Map(rows.map((row, index) => [row.id, index]))
        const prioritized = [...rows].sort((a,b) => Number(String(b.id)===cfg?.comic_default)-Number(String(a.id)===cfg?.comic_default))
        sourceIds.clear()
        sourceLoginHints.clear()
        searchDefaults.clear()
        async function prepare(source: LoadedSource) {
          const id = ids.get(source.configuredKey ?? source.key)
          if (id != null) {
            sourceIds.set(source.key, id)
            const row=rows.find(row=>row.id===id)
            sourceLoginHints.set(source.key,!(row&&(row.has_token===0||row.has_token===false)&&(row.has_cookie===0||row.has_cookie===false)))
            searchDefaults.set(source.key, row?.preferences?.search??[])
          }
          thumbWorker[source.key] = false
          try { thumbWorker[source.key] = (await imagePipeline(source.key, signal)).thumb } catch { /* 原有直连回退 */ }
        }
        let firstSource: LoadedSource | undefined
        let firstPrepared: Promise<void> | undefined
        const res = await loadSources(
          prioritized.map(s => ({ key:s.source_key, script:s.script, settings:s.preferences?.settings, hasToken:!!s.has_token, hasCookie:!!s.has_cookie,
            ...((s.is_special===0||s.is_special===false) && (s.has_token===0||s.has_token===false) &&
               (s.has_cookie===0||s.has_cookie===false) ? {publicCategoryPresets:true as const} : {}) })),
          signal,
          source => {
            firstSource = source
            firstPrepared = prepare(source).then(() => {
              if (signal.aborted) return
              sources.value = [source]
              srcKey.value = source.key
              releaseFirst()
            })
          },
        )
        await firstPrepared
        if (signal.aborted) return
        // 保证每个源的封面管线已准备好再将它暴露给全源搜索和源切换。
        await Promise.allSettled(res.loaded.filter(s => s.key !== firstSource?.key).map(prepare))
        if (signal.aborted) return
        sources.value = res.loaded.slice().sort((a,b)=>(order.get(sourceIds.get(a.key)??0)??0)-(order.get(sourceIds.get(b.key)??0)??0))
        if (!firstSource) srcKey.value = (sources.value.find(s=>String(sourceIds.get(s.key))===cfg?.comic_default)??sources.value[0])?.key??''
        if (res.failed?.length) console.warn('部分书源加载失败', res.failed)
        if (!sources.value.length) err.value = '书源加载失败'
      } catch (e) {
        if (isAbortError(e) || signal.aborted) return
        if (!sources.value.length) err.value = e instanceof Error ? e.message : '书源加载失败'
        else console.warn('其他书源加载失败', e)
      } finally {
        releaseFirst()
      }
    })()
    await first
    if (!signal.aborted) booting.value = false
  }

  function waitForSources() { return allSourcesReady }
  onBeforeUnmount(() => bootScope.abort())

  return {
    sources, sourceIds, sourceLoginHints, levels, srcKey, thumbWorker, searchDefaults, sourceName,
    sourceOptions, boot, bootScope, booting, waitForSources,
  }
}

export type ComicSourcesModel = ReturnType<typeof useComicSources>
