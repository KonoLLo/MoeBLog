import { plainChapterBoundary } from '../chapterChoice'
import { abs } from './request'

export const PAGE_LIMIT = 20

/** A single next link forms a chain. A list enumerates the remaining pages. */
export class PageLinks {
  private seen: Set<string>
  private pending: string[] = []
  follow = true

  constructor(visited: string[], private boundary: readonly string[] = []) {
    this.seen = new Set(visited.map(url => plainChapterBoundary(url) || url))
  }

  add(value: string, base: string) {
    if (!this.follow || !value) return
    const lines = value.trim().split(/\r?\n/)
    if (lines.length > 1) this.follow = false
    for (const line of lines) {
      const url = abs(line.trim(), base)
      const key = plainChapterBoundary(url) || url
      if (this.boundary.includes(key)) break
      if (!key || this.seen.has(key)) continue
      this.pending.push(url)
      this.seen.add(key)
      // One extra candidate suffices to report overflow without fetching it.
      if (this.pending.length >= PAGE_LIMIT) break
    }
  }

  take() { return this.pending.shift() }
  get remaining() { return this.pending.length > 0 }
}

/** Only remove substantial verbatim page overlap. Preserve dialogue, explicit
 * block markup, and paragraph breaks when the continuation is ambiguous. */
export function joinContentPages(parts: string[]): string {
  if (parts.length < 2) return parts[0] ?? ''
  let joined = ''
  const seen = new Set<string>()
  for (const part of parts) {
    let page = part.trim()
    if (!page || seen.has(page)) continue
    // A short line of dialogue may repeat verbatim, even in a long HTML tag.
    if (page.replace(/<[^<>]*>|\s/g, '').length >= 32) seen.add(page)
    if (!joined) { joined = page; continue }
    // Remove complete paragraphs copied across the seam only with substantial
    // text evidence. Inspect at most 2 KiB and eight paragraphs on either end.
    const tail = joined.slice(-2048).split('\n').slice(-8)
    const head = page.slice(0, 2048).split('\n').slice(0, 8)
    for (let count = Math.min(tail.length, head.length); count > 0; count--) {
      const repeated = head.slice(0, count).join('\n')
      if (repeated.replace(/<[^<>]*>|\s/g, '').length < 32) continue
      if (tail.slice(-count).join('\n') !== repeated) continue
      if (!(joined === repeated || joined.endsWith('\n' + repeated))) continue
      if (!(page === repeated || page.startsWith(repeated + '\n'))) continue
      page = page.slice(repeated.length).trimStart()
      break
    }
    if (!page) continue
    const left = joined.slice(-128).split('\n').pop()!
    const right = page.slice(0, 128).split('\n')[0]!
    if (!/[<>]/.test(left + right)) {
      // Some sources repeat the tail of a sentence before continuing it.
      let overlap = Math.min(left.length, right.length)
      while (overlap >= 12 && !left.endsWith(right.slice(0, overlap))) overlap--
      if (overlap >= 12 && overlap < right.length && !/[。！？.!?」”]$/.test(right.slice(0, overlap))) {
        joined += page.slice(overlap)
        continue
      }
      if (/[，、]$/.test(left) && /^[\p{Script=Han}]/u.test(right)) {
        joined += page
        continue
      }
    }
    joined += '\n' + page
  }
  return joined
}
