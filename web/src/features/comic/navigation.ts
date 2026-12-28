import { ref } from 'vue'
import { type Chapter } from '@/lib/comicWorker'

export type Stage = 'home' | 'browse' | 'section' | 'detail' | 'reader' | 'results'
export type ReaderContext = { sourceKey: string; comicId: string }

export function episodeKey(ctx: ReaderContext, ep: Chapter) {
  const key = [ctx.sourceKey, ctx.comicId, ep.id ?? ep.url ?? ep.title]
  if (ep.group) key.push(ep.group)
  return JSON.stringify(key)
}

export function useComicNavigation() {
  const stage = ref<Stage>('home')
  /** 详情是从分区页/结果页进来的，返回时回原列表 */
  const fromStage = ref<Stage>('home')
  const err = ref('')
  return { stage, fromStage, err }
}
export type ComicNavigation = ReturnType<typeof useComicNavigation>
