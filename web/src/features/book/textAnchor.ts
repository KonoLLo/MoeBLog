export type TextAnchor = { quote: string; start: number; before: string; after: string }

type TextRun = { node: Text; offset: number; start: number; end: number }
type TextGroup = { node: Text; start: number; runs: TextRun[] }

const BLOCKS = new Set(['P', 'DIV', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'])
const OMIT = 'script,style,template,noscript,[hidden]'
const CONTEXT = 48
const EXCERPT = 60

function firstAfter(length: number, after: (index: number) => boolean) {
  let low = 0
  let high = length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (after(middle)) high = middle
    else low = middle + 1
  }
  return low
}

function matchingContext(text: string, quoteStart: number, anchor: TextAnchor) {
  const end = quoteStart + anchor.quote.length
  let left = 0
  let right = 0
  while (left < anchor.before.length && text[quoteStart - left - 1] === anchor.before[anchor.before.length - left - 1]) left++
  while (right < anchor.after.length && text[end + right] === anchor.after[right]) right++
  const sameLeft = anchor.before ? left === anchor.before.length : quoteStart === 0
  const sameRight = anchor.after ? right === anchor.after.length : end === text.length
  if (sameLeft && sameRight) return 2

  // A changed neighbor can still leave enough matching context. The old
  // offset is never enough to distinguish two copies of an excerpt.
  if (left + right < 12) return 0
  const before = text.slice(quoteStart - left, quoteStart).replace(/\s/g, '').length
  const after = text.slice(end, end + right).replace(/\s/g, '').length
  return before >= 12 || after >= 12 || (before >= 6 && after >= 6) ? 1 : 0
}

function findQuote(text: string, anchor: TextAnchor): number | 'ambiguous' | undefined {
  let score = 0
  let start: number | 'ambiguous' | undefined
  for (let found = text.indexOf(anchor.quote); found >= 0; found = text.indexOf(anchor.quote, found + 1)) {
    const match = matchingContext(text, found, anchor)
    if (!match) continue
    if (match > score) {
      score = match
      start = found
    } else if (match === score) {
      if (score === 2) return 'ambiguous'
      start = 'ambiguous'
    }
  }
  return start
}

function withoutBreaks(value: string) {
  return value.replaceAll('\n', '')
}

/** Index the rendered prose once for its current DOM. Rebuild after replacing the body. */
export function indexText(box: HTMLElement) {
  const parts: string[] = []
  const runs: TextRun[] = []
  const groups: TextGroup[] = []
  const textNodes = new WeakMap<Node, TextGroup>()
  const elements = new WeakMap<Node, number[]>()
  let length = 0
  let separator = ''
  let compact: { text: string; breaks: number[] } | undefined

  function visit(node: Node) {
    if (node.nodeType === 3) {
      const current = node as Text
      const group: TextGroup = { node: current, start: length, runs: [] }
      textNodes.set(node, group)
      for (const part of current.data.matchAll(/[\t\n\f\r ]+|[^\t\n\f\r ]+/g)) {
        const value = part[0]
        if (/^[\t\n\f\r ]/.test(value)) {
          if (!separator) separator = ' '
          continue
        }
        if (length && separator) {
          parts.push(separator)
          length += separator.length
        }
        separator = ''
        const run = { node: current, offset: part.index, start: length, end: length + value.length }
        group.runs.push(run)
        runs.push(run)
        parts.push(value)
        length = run.end
      }
      if (group.runs.length) groups.push(group)
      return
    }
    if (node.nodeType !== 1) return
    const element = node as Element
    if (element.matches(OMIT)) return

    const block = node !== box && BLOCKS.has(element.tagName)
    if (block || element.tagName === 'BR') separator = '\n'
    const offsets = [length]
    for (const child of node.childNodes) {
      visit(child)
      offsets.push(length)
    }
    elements.set(node, offsets)
    if (block) separator = '\n'
  }

  visit(box)
  const text = parts.join('')

  function point(node: Node, offset: number) {
    const group = textNodes.get(node)
    if (!group) return elements.get(node)?.[offset]
    const index = firstAfter(group.runs.length, i => group.runs[i].offset > offset)
    const run = group.runs[index - 1]
    if (run) return Math.min(run.end, run.start + offset - run.offset)
    return group.runs[0]?.start ?? group.start
  }

  function lowSurrogate(offset: number) {
    const code = text.charCodeAt(offset)
    return code >= 0xdc00 && code <= 0xdfff
  }

  function at(start: number, size: number): TextAnchor | undefined {
    if (!Number.isInteger(start) || !Number.isInteger(size) || start < 0 || size < 1 || start + size > text.length) return
    const raw = text.slice(start, start + size)
    const quote = raw.trim()
    if (!quote) return
    start += raw.length - raw.trimStart().length
    const end = start + quote.length
    if (lowSurrogate(start) || lowSurrogate(end)) return
    let before = Math.max(0, start - CONTEXT)
    let after = Math.min(text.length, end + CONTEXT)
    if (lowSurrogate(before)) before++
    if (lowSurrogate(after)) after--
    return { quote, start, before: text.slice(before, start), after: text.slice(end, after) }
  }

  function fromRange(range: Range) {
    if (range.collapsed) return
    const start = point(range.startContainer, range.startOffset)
    const end = point(range.endContainer, range.endOffset)
    if (start !== undefined && end !== undefined) return at(start, end - start)
  }

  function rangeAt(start: number, size: number) {
    const anchor = at(start, size)
    if (!anchor) return
    start = anchor.start
    const end = start + anchor.quote.length
    const first = runs[firstAfter(runs.length, i => runs[i].end > start)]
    const last = runs[firstAfter(runs.length, i => runs[i].end >= end)]
    if (!first || !last || first.start > start || last.start >= end) return
    const range = box.ownerDocument.createRange()
    range.setStart(first.node, first.offset + start - first.start)
    range.setEnd(last.node, last.offset + end - last.start)
    return range
  }

  function locate(anchor: TextAnchor) {
    if (!anchor.quote.trim()) return
    const exact = findQuote(text, anchor)
    if (typeof exact === 'number') return rangeAt(exact, anchor.quote.length)
    if (exact === 'ambiguous') return

    // The chapter cleanup can split or join paragraphs without editing the prose.
    // Only the index's own block/BR separators are removed for this retry.
    const quote = withoutBreaks(anchor.quote)
    const before = withoutBreaks(anchor.before)
    const after = withoutBreaks(anchor.after)
    if (!quote.trim() || (quote === anchor.quote && before === anchor.before &&
        after === anchor.after && !text.includes('\n'))) return
    if (!compact) {
      const breaks: number[] = []
      for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) breaks.push(at - breaks.length)
      compact = { text: withoutBreaks(text), breaks }
    }
    const { text: joined, breaks } = compact
    const found = findQuote(joined, { ...anchor, quote, before, after })
    if (typeof found !== 'number') return
    const originalOffset = (at: number) => at + firstAfter(breaks.length, i => breaks[i] > at)
    const start = originalOffset(found)
    const end = originalOffset(found + quote.length - 1) + 1
    return rangeAt(start, end - start)
  }

  function visible(paged: boolean, top: number) {
    if (!groups.length) return
    const range = box.ownerDocument.createRange()
    if (typeof range.getBoundingClientRect !== 'function') return
    const bounds = box.getBoundingClientRect()
    const line = paged ? bounds.left + box.clientLeft : top
    const edge = paged ? line + box.clientWidth : box.ownerDocument.defaultView?.innerHeight ?? Infinity

    function reaches(group: TextGroup, end: number) {
      range.setStart(group.node, group.runs[0].offset)
      range.setEnd(group.node, end)
      const rect = range.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0 && (paged ? rect.right > line : rect.bottom > line)
    }

    function groupEnd(group: TextGroup) {
      const run = group.runs[group.runs.length - 1]
      return run.offset + run.end - run.start
    }

    // Range geometry follows each text fragment across line and column breaks.
    const index = firstAfter(groups.length, i => reaches(groups[i], groupEnd(groups[i])))
    const group = groups[index]
    if (!group) return
    const offset = group.runs[0].offset
    const first = offset + firstAfter(groupEnd(group) - offset, i => reaches(group, offset + i + 1))
    let start = point(group.node, first)
    if (start === undefined) return
    if (lowSurrogate(start)) start--
    range.setStart(group.node, first)
    range.setEnd(group.node, first + 1)
    const rect = range.getBoundingClientRect()
    if ((paged ? rect.left : rect.top) >= edge) return
    let end = Math.min(start + EXCERPT, text.length)
    if (lowSurrogate(end)) end--
    return at(start, end - start)
  }

  return { text, fromRange, at, rangeAt, locate, visible }
}
