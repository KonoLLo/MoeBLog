import { isReadableChapter, nextChapterBoundary, readable } from './chapterChoice'
import {
  bookInfo, chapterContent, chapterContentTitle, chapterImageResources, sourceMediaKind, tocResult,
  type BookItem, type BookSource, type Chapter,
} from './source'

export type Candidate = BookItem & { srcIndex: number }
export type Edition = Awaited<ReturnType<typeof loadEdition>> & {
  item: Candidate; source: BookSource; elapsed: number
}
export type PreparedBody = { html: string; title: string; images: string[]; sourceName: string; sourceId?: number }

export async function loadEdition(source: BookSource, url: string, signal: AbortSignal, fresh = false) {
  // 和详情页一致。目录地址从详情解析时串行，其余源并行读取，由底层合并相同页面的在途请求。
  const detail = source.ruleBookInfo ? bookInfo(source, url, {signal, fresh}) : Promise.resolve(null)
  const directory = source.ruleBookInfo?.tocUrl
    ? detail.then(info => tocResult(source, url, info?.tocUrl || undefined, {signal, fresh}))
    : tocResult(source, url, undefined, {signal, fresh})
  const [info, result] = await Promise.all([detail, directory])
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
