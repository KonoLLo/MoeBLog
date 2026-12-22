/** Explicit public image variants. No proxy, resizing service or extra requests are introduced. */
export type ImageVariant = { url: string; width: number }
export type ImageVariantMap = Record<string, ImageVariant[]>

export function publicImageUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 500 || /[\s,\\?#\x00-\x1f\x7f]/.test(value)) return ''
  if (!/^https?:\/\//i.test(value) && !(value.startsWith('/') && !value.startsWith('//'))) return ''
  try {
    const url = new URL(value, 'https://example.invalid')
    if (url.username || url.password || !['http:', 'https:'].includes(url.protocol)) return ''
    // Only public image paths: user info and query strings may contain credentials or signed URLs.
    return value
  } catch { return '' }
}

export function parseImageVariants(raw: unknown): ImageVariantMap {
  const out: ImageVariantMap = Object.create(null)
  if (typeof raw !== 'string' || raw.length > 8000 || !raw.trim()) return out
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return out
    for (const [original, rows] of Object.entries(value)) {
      if (Object.keys(out).length >= 24) break
      if (!publicImageUrl(original) || !Array.isArray(rows)) continue
      const variants: ImageVariant[] = []
      for (const row of rows.slice(0, 4)) {
        const url = publicImageUrl(row?.url)
        const width = row?.width
        if (!url || !Number.isInteger(width) || width < 64 || width > 8192 ||
            variants.some(v => v.width === width || v.url === url)) continue
        variants.push({ url, width })
      }
      if (variants.length) out[original] = variants.sort((a,b) => a.width-b.width)
    }
  } catch { /* malformed configuration falls back to original */ }
  return out
}

export function compactImageVariants(raw: unknown): string {
  const result = JSON.stringify(parseImageVariants(raw))
  return result.length <= 8000 && result !== '{}' ? result : ''
}
