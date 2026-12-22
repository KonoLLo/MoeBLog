/** 当前话内复用最近解码成功的压缩图片，不持有 DOM、像素画布或临时 URL。 */
export class ComicPageCache {
  private readonly pages = new Map<string, Blob>()
  private bytes = 0
  private readonly maxPages: number
  private readonly maxBytes: number

  constructor(lowMemory = false) {
    this.maxPages = lowMemory ? 4 : 8
    this.maxBytes = (lowMemory ? 4 : 12) * 1024 * 1024
  }

  // Retain compressed bytes until eviction even when a new decode is cancelled.
  get(key: string) {
    const blob = this.pages.get(key)
    if (blob) {
      this.pages.delete(key)
      this.pages.set(key, blob)
    }
    return blob
  }

  take(key: string) {
    const blob = this.pages.get(key)
    if (blob) {
      this.pages.delete(key)
      this.bytes -= blob.size
    }
    return blob
  }

  put(key: string, blob: Blob) {
    this.take(key)
    if (!blob.size || blob.size > this.maxBytes) return
    while (this.pages.size >= this.maxPages || this.bytes + blob.size > this.maxBytes) {
      const oldest = this.pages.keys().next()
      if (oldest.done) break
      this.take(oldest.value)
    }
    this.pages.set(key, blob)
    this.bytes += blob.size
  }

  clear() {
    this.pages.clear()
    this.bytes = 0
  }
}
