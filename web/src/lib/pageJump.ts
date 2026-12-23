export type PageJumpResult = { ok: true; page: number } | { ok: false; message: string }

export function parsePageJump(raw: string, pages: number): PageJumpResult {
  const text = String(raw ?? '').normalize('NFKC').trim()
  const total = Number.isFinite(pages) ? Math.max(0, Math.floor(pages)) : 0
  if (!text) return { ok: false, message: '请输入页码' }
  if (!/^-?\d+$/.test(text)) return { ok: false, message: '请输入数字页码' }
  if (total <= 1) return { ok: false, message: '暂无可跳转的页码' }
  const page = Number(text)
  if (!Number.isSafeInteger(page) || page < 1 || page > total)
    return { ok: false, message: `请输入 1–${total} 之间的页码` }
  return { ok: true, page }
}

/** Match the blog API's integer range, including old or malformed bookmarks. */
export function blogPage(raw: unknown): number {
  const n = typeof raw === 'string' || typeof raw === 'number' ? Number(raw) : NaN
  return Number.isFinite(n) ? Math.min(1000, Math.max(1, Math.trunc(n))) : 1
}

export function blogPageCount(total: number, size: number): number {
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(size) || size <= 0) return 0
  return Math.min(1000, Math.ceil(total / size))
}
