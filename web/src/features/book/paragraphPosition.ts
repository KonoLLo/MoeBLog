import { bounded } from '@/lib/bookPaging'

// A chapter can be rich HTML or plain text separated by BRs. Cache the
// ordered DOM anchors until Vue replaces the rendered source.
const blocks = new WeakMap<HTMLElement, { first: ChildNode | null; last: ChildNode | null; nodes: Element[] }>()
function paragraphs(box: HTMLElement) {
  const cached = blocks.get(box)
  if (cached && cached.first === box.firstChild && cached.last === box.lastChild) return cached.nodes
  let nodes = Array.from(box.querySelectorAll('p,li,h1,h2,h3,h4,blockquote,img')).filter(el =>
    !el.parentElement?.closest('p,li,blockquote'))
  if (!nodes.length) nodes = Array.from(box.querySelectorAll('br'))
  if (!nodes.length) nodes = Array.from(box.querySelectorAll('div')).filter(el=>!el.querySelector('div'))
  blocks.set(box, { first: box.firstChild, last: box.lastChild, nodes })
  return nodes
}

export function readingLine() {
  return (document.querySelector('.b-reader .rd-top') as HTMLElement | null)?.offsetHeight || 60
}

export function paragraphAt(box: HTMLElement, paged: boolean) {
  const nodes = paragraphs(box)
  if (!nodes.length) return
  const bounds = box.getBoundingClientRect()
  const line = paged ? bounds.left + 1 : readingLine() + 1
  // Reading-order blocks are monotonic in the scrolling direction, including
  // paragraphs fragmented into several columns.
  let lo = 0, hi = nodes.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    const rect = nodes[mid].getBoundingClientRect()
    if ((paged ? rect.right : rect.bottom) <= line) lo = mid + 1
    else hi = mid
  }
  const rects = Array.from(nodes[lo].getClientRects())
  if (!rects.length) return
  if (paged) {
    const frag = rects.findIndex(rect => rect.right > line)
    return lo + Math.max(0,frag) / rects.length
  }
  const rect = rects[0]
  // Treat the gap before this paragraph as part of its interval.
  const previous = lo ? nodes[lo-1].getBoundingClientRect().bottom : rect.top
  const start = Math.min(previous,rect.top)
  return lo + Math.min(.999999,bounded((line-start) / Math.max(1,rect.bottom-start)))
}

export function goToParagraph(box: HTMLElement, point: number, paged: boolean) {
  const nodes = paragraphs(box)
  const index = Math.floor(point)
  const node = nodes[index]
  if (!node || !Number.isFinite(point)) return false
  const rects = Array.from(node.getClientRects())
  if (!rects.length) return false
  const fraction = point-index
  if (paged) {
    const rect = rects[Math.min(rects.length-1,Math.floor(rects.length*fraction+.00001))]
    const x = box.scrollLeft + rect.left - box.getBoundingClientRect().left
    box.scrollTo({ left: Math.floor((x+1)/Math.max(1,box.clientWidth))*box.clientWidth, behavior:'instant' })
  } else {
    const rect = rects[0]
    const previous = index ? nodes[index-1].getBoundingClientRect().bottom : rect.top
    const start = Math.min(previous,rect.top)
    window.scrollBy({ top:start+(rect.bottom-start)*fraction-readingLine()-1, behavior:'instant' })
  }
  return true
}
