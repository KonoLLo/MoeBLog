import { PUBLIC_SITE_CONFIG_KEYS, sanitizeSiteConfig } from './site'

/** 启动数据只允许前台字段。过大的配置仍由原 JSON 接口分开传输。 */
export function siteBootstrap(config: Record<string, string>, firstPage: boolean): string {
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
  return posts + '<script type="application/json" id="moe-site-config">' + json + '</script>'
}
