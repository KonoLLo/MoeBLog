import { publicAssetUrl } from './assets'

// 字体清单使用相对路径和 unicode-range。浏览器只会请求页面用到的字形分包。
const local = '/fonts/wenkai-1.7.0/lxgwwenkaigbscreen.css'
const titles = '/fonts/moe-titles-v1/moe-titles.woff2'
let sheet: HTMLLinkElement | undefined

export function loadDisplayFont() {
  if (sheet) return
  const link = document.createElement('link')
  sheet = link
  link.rel = 'stylesheet'
  link.href = publicAssetUrl(local)
  if (link.href !== new URL(local, location.origin).href) {
    const fallback = () => {
      link.onerror = null
      document.fonts.removeEventListener('loadingerror', onFontError)
      link.href = local
    }
    // CDN 可能返回了样式表，但字体文件缺少跨域响应头。
    function onFontError(event: FontFaceSetLoadEvent) {
      if (event.fontfaces.some(font => font.family.includes('LXGW WenKai Screen'))) fallback()
    }
    link.onerror = fallback
    document.fonts.addEventListener('loadingerror', onFontError)
  }
  document.head.append(link)

  // 仅在有栏目大标题时下载这份精简字库。CDN 失效就尝试站内文件。
  const url = publicAssetUrl(titles)
  const sources = [...new Set([url, titles])].map(path => 'url(' + JSON.stringify(path) + ') format("woff2")')
  document.fonts.add(new FontFace('MoeBlog Titles', sources.join(', '), { display: 'swap' }))
}
