// 异常正文识别和可显示 HTML 的净化。
import { looksLikeJson } from '../sigmaPage'

const POLLUTED_BOOK_RE =
  /您看到的并非完整原文|准确版本收录于九霄中文网|读到这里如觉混乱|本章内容有缺有错|此转载版本与原文出入较多|阅读完整原文请在|本章下文会出现|您正在阅读的是转载版本|本章字句[、，,\s]*人名和段落顺序|本章为转载版本|本章出现的提示仅针对程序抓取|此处正文与原著出入较大|原文请在[^。！!\n]{0,60}搜索|完整准确的原文请到|正文有缺字[、，,]?错字|字句和人名多有错乱|九霄中文网\s*jiuxiaozw|jiuxiaozw\s*点\s*com/i

const POLLUTED_BOOK_SITE_RE = /九霄中文网|jiuxiaozw/i

const READER_PARAGRAPH_RE =
  /<p\b[^>]*\bclass\s*=\s*["'][^"']*\breader-paragraph\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/gi

export const POLLUTED_BOOK_ERROR = '源站返回的正文异常，请稍后重试或切换书源。'

export function pollutedBookText(text: string): boolean {
  const s = String(text || '')
  return POLLUTED_BOOK_RE.test(s) || POLLUTED_BOOK_SITE_RE.test(s)
}

/** 原始响应里正常页头页尾本来就有站名/域名，只检查已知推广句和正文段落 */
export function pollutedBookRaw(text: string): boolean {
  const s = String(text || '')
  if (!s) return false
  if (POLLUTED_BOOK_RE.test(s)) return true
  if (looksLikeJson(s)) return false
  READER_PARAGRAPH_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = READER_PARAGRAPH_RE.exec(s))) {
    if (POLLUTED_BOOK_SITE_RE.test(m[1].replace(/<[^>]*>/g, ''))) return true
  }
  if (/<(?:!doctype\s+html|html|head|body)\b/i.test(s)) return false
  return POLLUTED_BOOK_SITE_RE.test(s)
}

/** 只保留白名单标签和属性，绝不直接渲染源站原始 HTML */
const ALLOWED_TAGS = new Set([
  'P', 'DIV', 'SPAN', 'BR', 'IMG', 'H1', 'H2', 'H3', 'H4',
  'STRONG', 'EM', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'A',
])

const ALLOWED_ATTRS = new Set(['src', 'alt', 'href', 'class'])

function isSafeContentUrl(raw: string): boolean {
  const s = String(raw ?? '').trim()
  if (!s || /[\u0000-\u001f\u007f\\]/.test(s)) return false
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return /^(https?:\/\/|mailto:)/i.test(s)
  return !s.startsWith('//')
}

export function sanitize(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('script,style,iframe,object,embed,link,meta,noscript,template,[hidden]').forEach((e) => e.remove())

  // 只处理 body 内部。html / head / body 本身不能被替换掉。
  for (const el of [...doc.body.querySelectorAll('*')]) {
    if (!el.isConnected) continue
    if (!ALLOWED_TAGS.has(el.tagName)) {
      el.replaceWith(...el.childNodes)
      continue
    }
    for (const a of [...el.attributes]) {
      if (!ALLOWED_ATTRS.has(a.name)) el.removeAttribute(a.name)
      else if ((a.name === 'src' || a.name === 'href') && !isSafeContentUrl(a.value))
        el.removeAttribute(a.name)
    }
  }
  for (const p of doc.body.querySelectorAll('p')) {
    if (!p.textContent?.replace(/[\s\u200b\ufeff]/g, '') && !p.querySelector('img')) p.remove()
  }
  return doc.body.innerHTML
}
