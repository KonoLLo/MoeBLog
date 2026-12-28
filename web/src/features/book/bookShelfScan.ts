import { isAbortError } from '@/lib/abort'
import { bookInfo, tocResult, type BookInfo, type BookTocResult } from '@/lib/bookSource'
import { chapterUrls } from '@/lib/chapterChoice'
import { shencouCover } from '@/lib/shencouCover'
import type { Bookmark } from '@/lib/readerLocal'
import type { ShelfScan } from '@/lib/shelfUpdates'
import type { BookSegment } from '../../../../src/lib/bookSegments'
import { useEditionTrail } from './editionTrail'
import type { BookSources } from './useBookSources'

export const bookPositionKey = (source: string, url: string) => JSON.stringify([source, url])

function completion(kind: string | undefined) {
  const labels = (kind || '').normalize('NFKC').split(/[,/|、·;\n]+/)
    .map(label => label.trim().replace(/^(?:小说|小說)?(?:状态|狀態)\s*:\s*/, ''))
  const ended = labels.some(label => /^(?:已)?(?:完[结結]|完[本成])$/.test(label))
  const serial = labels.some(label => /^(?:连载|連載)(?:中)?$|^(?:更新中|未完[结結])$/.test(label))
  return ended === serial ? undefined : ended
}

export function bookShelfMetadata(info: BookInfo | null, url: string): Omit<ShelfScan, 'chapters' | 'warning'> {
  const time = info?.updateTime.trim() || ''
  const updatedAt = /^\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}/.test(time)
    ? Date.parse(time.replace(/年|月/g, '-').replace('日', '')) : NaN
  return {
    title: info?.name.trim() || undefined,
    author: info?.author.trim() || undefined,
    cover: shencouCover(url) || info?.cover || undefined,
    finished: completion(info?.kind),
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : undefined,
  }
}

export function useBookScan(registry: BookSources, history?: (entry: Bookmark) => BookSegment[] | undefined) {
  return async (entry: Bookmark, signal: AbortSignal): Promise<ShelfScan> => {
    signal.throwIfAborted()
    const sources = registry.sources.value.length ? registry.sources.value : await registry.loadSourceList(signal)
    const source = sources.find(item => String(item.sourceId) === entry.source)
    if (!source) throw Error('书源不可用')

    const options = { signal, fresh: true }
    let info: BookInfo | null = null
    let issue: string | undefined
    const segments = history?.(entry)
    try {
      if (source.ruleBookInfo) info = await bookInfo(source, entry.id, options)
    } catch (error) {
      signal.throwIfAborted()
      if (isAbortError(error)) throw error
      issue = '书籍详情刷新失败'
    }
    signal.throwIfAborted()

    const metadata = bookShelfMetadata(info, entry.id)
    if (info?.mediaKind === 'audio') return { ...metadata, chapters: [], warning: '不支持听书源' }
    let directory: BookTocResult
    try {
      directory = await tocResult(source, entry.id, info?.tocUrl || undefined, options)
    } catch (error) {
      signal.throwIfAborted()
      if (isAbortError(error)) throw error
      return { ...metadata, chapters: [], warning: '目录刷新失败' }
    }
    signal.throwIfAborted()

    let list = directory.chapters
    let warning = directory.warning || issue
    if (segments && !warning) {
      try {
        list = await useEditionTrail().restore(source, entry.id, list, sources, signal, segments, false, true)
      } catch (error) {
        signal.throwIfAborted()
        if (isAbortError(error)) throw error
        warning = '分段目录未能完整载入'
      }
    }
    signal.throwIfAborted()

    const chapters = list.flatMap(chapter => {
      const [key, ...aliases] = chapterUrls(chapter).map(url => bookPositionKey(entry.source, url))
      return key ? [{ key, title: chapter.name, ...(aliases.length ? { aliases } : {}) }] : []
    })
    // Some sites silently return only a preview despite advertising a later chapter.
    const advertised = info?.lastChapter?.normalize('NFKC').match(/第\s*(\d+)\s*[章回节]/)?.[1]
    if (!warning && advertised && !segments && !list.some(ch=>ch.isVolume)) {
      const nums=chapters.map(ch=>Number(ch.title.normalize('NFKC').match(/第\s*(\d+)\s*[章回节]/)?.[1])).filter(Number.isFinite)
      if (nums.length && nums.every(n=>n<Number(advertised))) warning='最新章节不在目录中'
    }
    return { ...metadata, chapters, warning: warning || (chapters.length ? undefined : '书源未返回可用章节') }
  }
}
