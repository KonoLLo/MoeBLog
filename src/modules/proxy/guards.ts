const IMAGE_URL_RE = /\.(?:jpe?g|png|gif|webp|avif|bmp)$/i

export function isImageLikeUrl(url: string): boolean {
  try {
    return IMAGE_URL_RE.test(new URL(url).pathname)
  } catch {
    return IMAGE_URL_RE.test(url.split(/[?#]/, 1)[0] ?? url)
  }
}

/** 源站用错 Content-Type（如 application/octet-stream）时，按文件头还原真实图片类型 */
export function sniffImageMime(buf: ArrayBuffer): string | null {
  const b = new Uint8Array(buf, 0, Math.min(buf.byteLength, 64))
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to))
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (
    b.length >= 8 &&
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  ) return 'image/png'
  if (b.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return 'image/gif'
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp'
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (b.length >= 12 && ascii(4, 8) === 'ftyp') {
    const boxSize = b[0] * 0x1000000 + (b[1] << 16) + (b[2] << 8) + b[3]
    const end = Math.min(b.length, boxSize >= 16 ? boxSize : b.length)
    const brands = [ascii(8, 12)]
    for (let off = 16; off + 4 <= end; off += 4) brands.push(ascii(off, off + 4))
    if (brands.some((brand) => /^(?:avif|avis)$/.test(brand))) return 'image/avif'
    if (brands.some((brand) => /^(?:heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1)$/.test(brand))) return 'image/heic'
  }
  return null
}

const POLLUTED_HTML_RE =
  /您看到的并非完整原文|准确版本收录于九霄中文网|读到这里如觉混乱|本章内容有缺有错|此转载版本与原文出入较多|阅读完整原文请在|本章下文会出现|您正在阅读的是转载版本|本章字句[、，,\s]*人名和段落顺序|本章为转载版本|本章出现的提示仅针对程序抓取|此处正文与原著出入较大|原文请在[^。！!\n]{0,60}搜索|完整准确的原文请到|正文有缺字[、，,]?错字|字句和人名多有错乱|九霄中文网\s*jiuxiaozw|jiuxiaozw\s*点\s*com/i

const READER_PARAGRAPH_RE =
  /<p\b[^>]*\bclass\s*=\s*["'][^"']*\breader-paragraph\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/gi

/** 九霄中文网等站点会按请求返回夹带推广句/改字的污染正文，不能进任何缓存 */
export function looksLikePollutedHtml(buf: ArrayBuffer, contentType: string): boolean {
  if (!/text\/html/i.test(contentType) || !buf.byteLength) return false
  const html = new TextDecoder('utf-8').decode(
    new Uint8Array(buf, 0, Math.min(buf.byteLength, 1024 * 1024)),
  )
  if (POLLUTED_HTML_RE.test(html)) return true
  // 正常页面页头页脚本来就有站名/域名，只检查真正的正文段落
  READER_PARAGRAPH_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = READER_PARAGRAPH_RE.exec(html))) {
    const text = m[1].replace(/<[^>]*>/g, '')
    if (/九霄中文网|jiuxiaozw/i.test(text)) return true
  }
  return false
}

/** 源站返回的盾页/验证页/限流页/空页不是真正内容，不能写进共享缓存 */
export function looksLikeChallengeHtml(buf: ArrayBuffer, contentType: string): boolean {
  if (!/text\/html/i.test(contentType)) return false
  if (buf.byteLength < 128) return true
  const head = new TextDecoder('utf-8').decode(new Uint8Array(buf, 0, Math.min(buf.byteLength, 32768)))
  if (
    /cf-browser-verification|cf-chl-|__cf_chl|Enable JavaScript and cookies to continue|Checking your browser before accessing/i.test(
      head,
    )
  ) {
    return true
  }
  const title = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ''
  if (
    /Just a moment|Attention Required|Too Many Requests|Access Denied|Request blocked|You have been blocked|安全验证|安全驗證|請稍候|请稍候|請求過於頻繁|请求过于频繁|\b(?:429|403)\b/i.test(
      title,
    )
  ) {
    return true
  }
  // 有些盾页没有标准标题，或只返回一小段错误说明；正常页面体积远大于这一档
  if (
    buf.byteLength < 20000 &&
    /Just a moment|Too Many Requests|Access Denied|You have been blocked|請稍候|请稍候|安全验证|安全驗證|請求過於頻繁|请求过于频繁/i.test(
      head,
    )
  ) {
    return true
  }
  return false
}
