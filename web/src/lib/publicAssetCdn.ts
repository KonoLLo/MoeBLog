/**
 * 仓库 public/ 静态资源 CDN 地址的纯函数逻辑。
 * CDN 按仓库路径取文件，所以只改写 public/ 里确实存在的文件；
 * dist 打包产物、Worker、iframe 等站内资源一律保持原路径。
 * 后台「扩展服务 → CDN 加速」的 asset_cdn_base 优先于构建时的默认地址。
 */
export function normalizeAssetCdnBase(raw?: string | null): string {
  const s = (raw ?? '').trim()
  if (!s || !/^https?:\/\//i.test(s)) return ''
  return s.replace(/\/+$/, '') + '/'
}

export function mapRepoPublicAssetUrl(
  value: string,
  cdnBase: string,
  repoPublicAssets: ReadonlySet<string>,
): string {
  const s = (value || '').trim()
  if (!s) return ''
  if (/^https?:\/\//i.test(s)) return s
  if (!cdnBase) return s
  if (!s.startsWith('/') || s.startsWith('//') || /[\u0000-\u001f\u007f\\]/.test(s)) return s
  const cut = s.search(/[?#]/)
  const pathname = cut >= 0 ? s.slice(0, cut) : s
  const suffix = cut >= 0 ? s.slice(cut) : ''
  let decoded = pathname
  try {
    decoded = pathname.split('/').map(decodeURIComponent).join('/')
  } catch {
    return s
  }
  const key = 'public' + decoded
  if (!repoPublicAssets.has(key)) return s
  return cdnBase + key.split('/').map(encodeURIComponent).join('/') + suffix
}
