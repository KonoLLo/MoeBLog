/** Validate public image paths used by the image administrator. */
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
