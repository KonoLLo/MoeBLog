// Optional source boundaries on a recent-book record. No rule code, request
// options, bodies, credentials or image lists belong in these bookmarks.
export type BookSegment = { id: number; book: string; start: string; stop: string }

function address(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 2048 || /[\s\\{}\x00-\x1f\x7f]|,\[/u.test(raw)) return false
  try {
    const url = new URL(raw)
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return false
    for (const name of url.searchParams.keys()) {
      if (/token|auth|cookie|password|secret|sign(?:ature)?|api[_-]?key|session/i.test(name)) return false
    }
    return true
  } catch { return false }
}

export function bookSegments(raw: unknown, sourceId: number, bookUrl: string): BookSegment[] | undefined {
  if (!Array.isArray(raw) || !raw.length || raw.length > 16) return
  const result: BookSegment[] = []
  for (const [i,row] of raw.entries()) {
    if (!row || typeof row !== 'object') return
    const { id, book, start, stop } = row
    if (!Number.isSafeInteger(id) || id <= 0 || !address(book)) return
    if ((i !== 0 || start !== '') && !address(start)) return
    if (i === raw.length-1) {
      if (id !== sourceId || book !== bookUrl || stop !== '' || !start) return
    } else if (!address(stop)) return
    result.push({ id, book, start, stop })
  }
  return new TextEncoder().encode(JSON.stringify(result)).length <= 8192 ? result : undefined
}
