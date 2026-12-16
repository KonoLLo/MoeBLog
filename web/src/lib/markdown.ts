// 前端 Markdown 渲染。先转义全部 HTML 再解析语法，源内容里的 <script> 只会变成文本。

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export const escapeHtml = (s: unknown): string => String(s).replace(/[&<>"']/g, (c) => ESC[c])

/** 只放行 http(s)、站内路径、锚点、邮件；javascript:、// 协议相对等一律作废 */
export function safeUrl(u: string): string {
  const s = String(u).trim()
  if (/[\u0000-\u001f\u007f]/.test(s) || /^(?:\/\/|\\|\/\\|\\\/)/.test(s)) return '#'
  if (/^(https?:\/\/|\/(?!\/)|#|mailto:)/i.test(s)) return s.replace(/"/g, '%22')
  return '#'
}

function inline(src: string): string {
  let t = escapeHtml(src)
  const codes: string[] = []
  t = t.replace(/`([^`]+)`/g, (_, c: string) => {
    codes.push(c)
    return '\u0000' + (codes.length - 1) + '\u0000'
  })
  t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt: string, url: string) => `<img src="${safeUrl(url)}" alt="${alt}" loading="lazy">`)
  t = t.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (_, txt: string, url: string) => `<a href="${safeUrl(url)}" target="_blank" rel="noopener noreferrer">${txt}</a>`,
  )
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  t = t.replace(/\*([^*]+)\*/g, '<em>$1</em>')
  t = t.replace(/\u0000(\d+)\u0000/g, (_, n: string) => `<code>${codes[Number(n)]}</code>`)
  return t
}

const isBlockStart = (l: string) =>
  l.startsWith('```') || /^#{1,6}\s/.test(l) || l.startsWith('>') || /^[-*+]\s+/.test(l)

export function render(src: string | null | undefined): string {
  const lines = String(src ?? '').replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    if (line.startsWith('```')) {
      const lang = line.slice(3).trim()
      const buf: string[] = []
      i++
      while (i < lines.length && !lines[i].startsWith('```')) buf.push(lines[i++])
      i++
      out.push(
        // class 是给 Prism 认语言用的，data-lang 是给工具条显示用的
        `<pre><code${lang ? ` class="language-${escapeHtml(lang)}" data-lang="${escapeHtml(lang)}"` : ''}>${escapeHtml(buf.join('\n'))}</code></pre>`,
      )
      continue
    }

    const h = line.match(/^(#{1,6})\s+(.*)$/)
    if (h) {
      const n = h[1].length
      out.push(`<h${n} id="s${i}">${inline(h[2])}</h${n}>`)
      i++
      continue
    }

    if (line.startsWith('>')) {
      const buf: string[] = []
      while (i < lines.length && lines[i].startsWith('>')) buf.push(lines[i++].replace(/^>\s?/, ''))
      out.push(`<blockquote>${inline(buf.join(' '))}</blockquote>`)
      continue
    }

    if (/^[-*+]\s+/.test(line)) {
      const buf: string[] = []
      while (i < lines.length && /^[-*+]\s+/.test(lines[i])) buf.push(lines[i++].replace(/^[-*+]\s+/, ''))
      out.push(`<ul>${buf.map((x) => `<li>${inline(x)}</li>`).join('')}</ul>`)
      continue
    }

    if (!line.trim()) {
      i++
      continue
    }

    const buf: string[] = []
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++])
    out.push(`<p>${inline(buf.join(' '))}</p>`)
  }

  return out.join('\n')
}

export interface TocItem {
  level: number
  text: string
  id: string
}

/** 提取目录 */
export function toc(src: string | null | undefined): TocItem[] {
  const out: TocItem[] = []
  const lines = String(src ?? '').replace(/\r\n/g, '\n').split('\n')
  let inCode = false
  lines.forEach((l, i) => {
    if (l.startsWith('```')) {
      inCode = !inCode
      return
    }
    if (inCode) return
    const h = l.match(/^(#{1,3})\s+(.*)$/)
    if (h) out.push({ level: h[1].length, text: h[2].replace(/[*`]/g, '').trim(), id: 's' + i })
  })
  return out
}
