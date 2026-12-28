import { NextChapter } from '@/lib/mediaTasks'
import { onBeforeUnmount, ref } from 'vue'
import { isAbortError, RequestScope } from '@/lib/abort'
import { callSource, imagePipeline, type Chapter } from '@/lib/comicWorker'
import { ComicPageCache } from '@/lib/comicPageCache'
import { episodeKey, type ReaderContext } from './navigation'

/**
 * 每个源的图片管线要不要走 Worker，整场阅读都不会变。
 * comicWorker 里有按源的会话缓存，这里不再额外缓存 Promise，免得中止时把失败态留住。
 */
async function imagePipelineFor(sourceKey: string, signal?: AbortSignal) {
  // Bilimanga needs the chapter Referer and AVIF validation even for the first image.
  if (sourceKey === 'bilimanga') return true
  // GoDa 图床不带站内 Referer 会返回 200 的防盗链占位图，必须走 Worker 带源请求头
  if (sourceKey === 'goda') return true
  try {
    return (await imagePipeline(sourceKey, signal)).image
  } catch (e) {
    if (signal?.aborted || isAbortError(e)) throw e
    // Unknown is not a source declaration of no image hook. Do not fall back
    // to an unprocessed URL or use an unverified static preview as a reader.
    throw new Error('无法确认漫画图片处理方式，请重试。')
  }
}
function fetchEpisode(ctx: ReaderContext, ep: Chapter, signal: AbortSignal) {
  return callSource<{ images: string[] }>(
    ctx.sourceKey, 'loadImages', [ctx.comicId, ep.single ? null : ep.id ?? ep.url ?? ep.title], undefined, signal,
  )
}

export function useComicImages() {
  const readerScope = new RequestScope()
  const prefetchScope = new NextChapter<{ images: string[] }>()
  const images = ref<string[]>([])
  const pageCache = new ComicPageCache(((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4) <= 2)
  /** 这个源的图要不要走 Worker 管线（加密、重组、强制请求头的源才要） */
  const imageWorker = ref(false)
  const loadingEp = ref(false)

  function beginEpisode() {
    pageCache.clear()
    const signal = readerScope.next()
    loadingEp.value = true
    return signal
  }

  function discardPrefetch() {
    prefetchScope.abort()
  }

  function cancelImages() {
    readerScope.abort()
    prefetchScope.abort()
    loadingEp.value = false
  }

  onBeforeUnmount(() => {
    cancelImages()
    pageCache.clear()
  })

  function loadImages(ctx: ReaderContext, ep: Chapter, signal: AbortSignal) {
    return Promise.all([
      prefetchScope.take(episodeKey(ctx, ep), signal, active => fetchEpisode(ctx, ep, active)),
      imagePipelineFor(ctx.sourceKey, signal),
    ])
  }

  function prefetchNextEp(ctx: ReaderContext, ep: Chapter, episodes: Chapter[]) {
    const index = episodes.findIndex((item) => episodeKey(ctx, item) === episodeKey(ctx, ep))
    const next = index >= 0 ? episodes[index + 1] : undefined
    if (!next) return
    prefetchScope.prepare(episodeKey(ctx, next), async (signal) => {
      const result = await fetchEpisode(ctx, next, signal)
      if (!result?.images?.length) throw new Error('空章节')
      return result
    })
  }

  return {
    images, imageWorker, pageCache, loadingEp, beginEpisode, discardPrefetch, cancelImages, loadImages,
    prefetchNextEp, fetchEpisode,
  }
}

export type ComicImagesModel = ReturnType<typeof useComicImages>
