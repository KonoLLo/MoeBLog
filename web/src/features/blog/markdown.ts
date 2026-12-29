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

md.renderer.rules.code_block = md.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx]
  const lang = token.info.trim().split(/\s+/)[0] || ''
  const escapedLang = escapeHtml(lang)
  const code = escapeHtml(token.content.replace(/\n$/, ''))
  const language = lang ? ` class="language-${escapedLang}" data-lang="${escapedLang}"` : ''
  return `<div class="codeblock"><div class="cb-head"><span class="cb-lang">${escapedLang || 'text'}</span>` +
    '<button type="button" class="cb-copy">复制</button></div>' +
    `<pre><code${language}>${code}</code></pre></div>\n`
}

md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
  const token = tokens[idx]
  const href = safeUrl(token.attrGet('href') || '')
  token.attrSet('href', href)
  if (!href.startsWith('#')) {
    token.attrSet('target', '_blank')
    token.attrSet('rel', 'noopener noreferrer')
  }
  return self.renderToken(tokens, idx, options)
}

const renderImage = md.renderer.rules.image!
md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const token = tokens[idx]
  token.attrSet('src', safeUrl(token.attrGet('src') || ''))
  token.attrSet('loading', 'lazy')
  return renderImage(tokens, idx, options, env, self)
}

export interface TocItem {
  level: number
  text: string
  id: string
}

/** 全文只解析一次。标题、阅读时间和渲染结果取自同一批 Markdown 标记。 */
export function renderPost(src: string | null | undefined) {
  const env = {}
  const tokens = md.parse(src ?? '', env)
  const outline: TocItem[] = []
  let cjk = 0, words = 0
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    // 所有标题沿用源码行号锚点，保留旧文章分享链接中的 #s12 等片段。
    if (token.type === 'heading_open' && token.map) token.attrSet('id', 's' + token.map[0])
    if (token.type !== 'inline') continue

    let text = ''
    for (const child of token.children ?? []) {
      if (child.type === 'softbreak' || child.type === 'hardbreak') text += ' '
      if (child.type === 'text' || child.type === 'code_inline' || child.type === 'image') text += child.content
    }
    const heading = tokens[i - 1]
    if (heading?.type === 'heading_open') {
      const level = Number(heading.tag.slice(1))
      const id = heading.attrGet('id')
      if (level <= 3 && id && text.trim()) outline.push({ level, text: text.trim(), id })
    }

    // 中日韩文字按字计，其余按词计。围栏和缩进代码块不属于 inline。
    const rest = text.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu, run => {
      cjk += Array.from(run).length
      return ' '
    })
    words += rest.match(/[\p{L}\p{N}]+/gu)?.length ?? 0
  }
  const minutes = Math.max(1, Math.ceil(cjk / 350 + words / 200))
  return { html: md.renderer.render(tokens, md.options, env), outline, minutes }
}
