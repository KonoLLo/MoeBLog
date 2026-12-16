const IMAGE_URL_RE = /\.(?:jpe?g|png|gif|webp|avif|bmp)$/i

export function isImageLikeUrl(url: string): boolean {
  try {
    return IMAGE_URL_RE.test(new URL(url).pathname)
  } catch {
    return IMAGE_URL_RE.test(url.split(/[?#]/, 1)[0] ?? url)
  }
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
