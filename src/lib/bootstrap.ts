import { PUBLIC_SITE_CONFIG_KEYS, sanitizeSiteConfig } from './site'

/** 启动数据只允许前台字段。过大的配置仍由原 JSON 接口分开传输。 */
export function siteBootstrap(config: Record<string, string>, firstPage: boolean, guest = false): string {
  const fields: Record<string, string> = {}
  for (const key of PUBLIC_SITE_CONFIG_KEYS) {
    if (typeof config[key] === 'string') fields[key] = config[key]
  }
  // JSON 数据块也会被 HTML 解析器识别结束标签，转义所有左尖括号。
  const json = JSON.stringify(sanitizeSiteConfig(fields)).replace(/</g, '\\u003c')
  if (json.length > 24576 || new TextEncoder().encode(json).length > 24576) return ''
  const posts = firstPage
    ? '<link rel="preload" href="/api/blog/posts?page=1" as="fetch" crossorigin="anonymous">'
    : ''
  const hint = guest ? '<meta name="moe-guest" content="1">' : ''
  const cover = firstPage && !fields.cover_album && fields.cover_urls ? coverHint : ''
  return posts + hint + '<script type="application/json" id="moe-site-config">' + json + '</script>' + cover
}

// 仅提前取首页实际显示的第一张图床图片，仓库资源的 CDN 和响应式选图仍由 HeroBanner 处理。
// URL 从已经转义的配置块读取，不拼进 JS。读取偏好失败或数据异常时交给正常渲染路径。
const coverHint = `<script>(function(){
  try {
    if (JSON.parse(localStorage.getItem('moehub_prefs') || '{}').wallpaper === 'solid') return
    const config = JSON.parse(document.getElementById('moe-site-config').textContent)
    const url = JSON.parse(config.cover_urls)[0].trim()
    if (!url.startsWith('/api/img/r2/') && !url.startsWith('/api/img/tg/')) return
    const link = document.createElement('link')
    link.rel = 'preload'
    link.as = 'image'
    link.referrerPolicy = 'no-referrer'
    link.fetchPriority = 'high'
    link.href = url
    document.head.appendChild(link)
  } catch {}
})()</script>`
