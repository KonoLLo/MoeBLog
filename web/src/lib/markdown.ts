// 前端 Markdown 渲染。与后台 md-editor-v3 预览保持一致，均使用 markdown-it；禁用原生 HTML，源内容里的标签只会变成文本。
import MarkdownIt from 'markdown-it'

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export const escapeHtml = (s: unknown): string => String(s).replace(/[&<>"']/g, (c) => ESC[c])

/** 只放行 http(s)、站内路径、锚点、邮件；javascript:、// 协议相对等一律作废 */
export function safeUrl(u: string): string {
  const s = String(u).trim()
  if (/[\u0000-\u001f\u007f]/.test(s) || /^(?:\/\/|\\|\/\\|\\\/)/.test(s)) return '#'
  if (/^(https?:\/\/|\/(?!\/)|#|mailto:)/i.test(s)) return s.replace(/"/g, '%22')
  return '#'
}

const md = new MarkdownIt({ html: false, breaks: true, linkify: true })

// 标题锚点沿用源码行号，目录 toc() 用同一规则定位
md.core.ruler.push('heading-line-id', (state) => {
  for (const token of state.tokens) {
    if (token.type === 'heading_open' && token.map) token.attrSet('id', 's' + token.map[0])
  }
  return true
})

md.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx]
  const lang = token.info.trim().split(/\s+/)[0] || ''
  const escapedLang = escapeHtml(lang)
  const code = escapeHtml(token.content.replace(/\n$/, ''))
  return `<pre><code${lang ? ` class="language-${escapedLang}" data-lang="${escapedLang}"` : ''}>${code}</code></pre>\n`
}

md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
  const token = tokens[idx]
  token.attrSet('href', safeUrl(token.attrGet('href') || ''))
  token.attrSet('target', '_blank')
  token.attrSet('rel', 'noopener noreferrer')
  return self.renderToken(tokens, idx, options)
}

const renderImage = md.renderer.rules.image!
md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const token = tokens[idx]
  token.attrSet('src', safeUrl(token.attrGet('src') || ''))
  token.attrSet('loading', 'lazy')
  return renderImage(tokens, idx, options, env, self)
}

export function render(src: string | null | undefined): string {
  return md.render(String(src ?? '').replace(/\r\n/g, '\n'))
}

export interface TocItem {
  level: number
  text: string
  id: string
}

/** 提取目录 */
export function toc(src: string | null | undefined): TocItem[] {
  const out: TocItem[] = []
  const tokens = md.parse(String(src ?? '').replace(/\r\n/g, '\n'), {})
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.type !== 'heading_open') continue
    const level = Number(token.tag.slice(1))
    if (level < 1 || level > 3) continue
    const inline = tokens[i + 1]
    const text = (inline?.children ?? [])
      .filter((child) => child.type === 'text' || child.type === 'code_inline')
      .map((child) => child.content)
      .join('')
      .replace(/[*`]/g, '')
      .trim()
    out.push({ level, text, id: 's' + (token.map?.[0] ?? 0) })
  }
  return out
}
