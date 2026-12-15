/**
 * 仓库 public/ 静态资源 CDN 地址的纯函数逻辑，Vite 配置与前端 helper 共用。
 * CDN 按仓库路径取文件，所以只改写 public/ 里确实存在的文件；
 * dist 打包产物、Worker、iframe 等站内资源一律保持原路径。
 */
export const DEFAULT_ASSET_CDN_BASE = 'https://cdn.jsdmirror.cn/gh/KonoLLo/MoeBLog@main/'

export function normalizeAssetCdnBase(raw?: string | null): string {
  const s = (raw ?? '').trim()
  if (!s || !/^https?:\/\//i.test(s)) return ''
  return s.replace(/\/+$/, '') + '/'
}

/**
 * 把 jsDelivr 风格基址（`.../gh/<owner>/<repo>@<ref>/`）固定到指定 commit/tag。
 * 实测 cdn.jsdmirror.cn 忽略查询串并按 4h 缓存 @main，只有换 ref 路径才能绕过旧缓存；
 * 不是这种路径的 CDN 基址保持原样。
 */
export function pinAssetCdnBase(raw?: string | null, ref?: string | null): string {
  const s = normalizeAssetCdnBase(raw)
  const r = (ref ?? '').trim()
  if (!s || !/^[A-Za-z0-9._-]{1,64}$/.test(r)) return s
  return s.replace(/\/gh\/([^/]+)\/([^/@]+)@[^/]+\//i, (_, owner: string, repo: string) => `/gh/${owner}/${repo}@${r}/`)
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
    decoded = decodeURI(pathname)
  } catch {
    return s
  }
  const key = 'public' + decoded
  if (!repoPublicAssets.has(key)) return s
  return cdnBase + encodeURI(key) + suffix
}
