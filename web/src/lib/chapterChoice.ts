import type { BookMediaKind } from './legadoAddress'

export interface Chapter {
  name: string
  url: string
  alternate?: string
  bookUrl?: string
  /** Zero-based index in the resolved directory. */
  index?: number
  mediaKind?: BookMediaKind
  isVip?: boolean
  isPay?: boolean
  isVolume?: boolean
}

export function chapterUrls(ch: Chapter) {
  return ch.alternate ? [ch.url, ch.alternate] : [ch.url]
}

// 只在源站的原始顺序里配对，避免排序后把不同分卷的同名章节合并。
function adjacent(a: Chapter, b: Chapter) {
  const name = a.name.trim()
  if (a.mediaKind && a.mediaKind !== 'text' || b.mediaKind && b.mediaKind !== 'text' || a.isVolume || b.isVolume || a.isVip || b.isVip || a.isPay || b.isPay) return false
  if (name !== b.name.trim() || !/^第\s*\d+\s*章\s*\S/.test(name)) return false
  const left = a.url.match(/^(.*\/)(\d+)(\.\w+)?$/)
  const right = b.url.match(/^(.*\/)(\d+)(\.\w+)?$/)
  return !!left && !!right && left[1] === right[1] && left[3] === right[3] &&
    Math.abs(Number(left[2]) - Number(right[2])) === 1
}

export function pairChapters(list: Chapter[]) {
  const result: Chapter[] = []
  for (const chapter of list) {
    const prev = result[result.length - 1]
    if (prev && !prev.alternate && adjacent(prev, chapter)) {
      result[result.length - 1] = { ...prev, alternate: chapter.url }
    } else result.push(chapter)
  }
  return result
}

export function findChapter(list: Chapter[], name: string, url?: string) {
  if (url) {
    const exact = list.find(item => item.url === url || item.alternate === url)
    if (exact) return exact
  }
  const matches = list.filter(item => item.name.trim() === name.trim())
  return matches.length === 1 ? matches[0] : null
}

export function readable(html: string) {
  return !!html.replace(/<[^>]*>|&(?:nbsp|#160|#xa0);|[\s\u200b\ufeff]/gi, '') ||
    /<img\b[^>]*\bsrc=["'][^"']+["']/i.test(html)
}

export async function loadChapter(ch: Chapter, load: (url: string) => Promise<string>, signal?: AbortSignal) {
  for (const url of chapterUrls(ch)) {
    signal?.throwIfAborted()
    try {
      const html = await load(url)
      signal?.throwIfAborted()
      if (readable(html)) return html
    } catch (error) {
      signal?.throwIfAborted()
      if ((error as Error)?.name === 'AbortError' || !ch.alternate || url === ch.alternate) throw error
    }
  }
  return ''
}
