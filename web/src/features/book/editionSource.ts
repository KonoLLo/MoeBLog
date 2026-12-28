import { isReadableChapter, nextChapterBoundary, readable } from '@/lib/chapterChoice'
import {
  bookInfo, chapterContent, chapterContentTitle, chapterImageResources, sourceMediaKind, tocResult,
  type BookItem, type BookSource, type Chapter,
} from '@/lib/bookSource'

export type Candidate = BookItem & { srcIndex: number }
export type Edition = Awaited<ReturnType<typeof loadEdition>> & {
  item: Candidate; source: BookSource; elapsed: number
}
export type PreparedBody = { html: string; title: string; images: string[]; sourceName: string; sourceId?: number }

export async function loadEdition(source: BookSource, url: string, signal: AbortSignal, fresh = false) {
  const info = source.ruleBookInfo ? await bookInfo(source,url,{signal,fresh}) : null
  const result = await tocResult(source,url,info?.tocUrl || undefined,{signal,fresh})
  if (result.warning || !result.chapters.some(isReadableChapter)) throw Error('目录未能完整载入')
  const list = result.chapters
  const latest = info?.lastChapter || list.slice().reverse().find(isReadableChapter)?.name
  return { info, list, latest }
}

export function editionKind(edition: Edition, chapter: Chapter) {
  return chapter.mediaKind ?? edition.info?.mediaKind ?? edition.item.mediaKind ?? sourceMediaKind(edition.source)
}

export async function prepareBody(edition: Edition, chapter: Chapter, signal: AbortSignal, fresh: boolean): Promise<PreparedBody> {
  const { source, list } = edition
  const sourceName = source.bookSourceName || source.name || '其他书源'
  if (editionKind(edition,chapter)==='image') {
    const { urls } = await chapterImageResources(source,chapter,{signal,fresh})
    if (!urls.length) throw Error('图片为空')
    return { html:'', images:urls, title:chapter.name, sourceName, sourceId:source.sourceId }
  }
  const nextChapterUrls = source.ruleContent?.nextContentUrl ? nextChapterBoundary(list,chapter) : []
  const html = await chapterContent(source,chapter,{signal,fresh,nextChapterUrls})
  if (!readable(html)) throw Error('正文为空')
  const title = chapterContentTitle(source,chapter,html,nextChapterUrls) || chapter.name
  return { html, images:[], title, sourceName, sourceId:source.sourceId }
}
