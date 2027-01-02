import { mapRepoPublicAssetUrl, normalizeAssetCdnBase } from '@/lib/publicAssetCdn'

declare const __REPO_PUBLIC_ASSETS__: readonly string[]
declare const __BUILD_REV__: string
declare const __PUBLIC_CDN__: string

const repoPublicAssets = new Set<string>(
  typeof __REPO_PUBLIC_ASSETS__ === 'undefined' ? [] : __REPO_PUBLIC_ASSETS__,
)

const defaultBase = typeof __PUBLIC_CDN__ === 'string' ? __PUBLIC_CDN__ : ''
let runtimeCdnBase = defaultBase
let cdnHintLinks: HTMLLinkElement[] = []

function syncCdnHints(base: string): void {
  if (typeof document === 'undefined' || !document.head) return
  for (const el of cdnHintLinks) el.remove()
  cdnHintLinks = []
  if (!base) return
  let origin = ''
  try {
    origin = new URL(base).origin
  } catch {
    return
  }
  if (!origin || (typeof window !== 'undefined' && origin === window.location.origin)) return
  const add = (rel: string, cross: boolean) => {
    const link = document.createElement('link')
    link.rel = rel
    link.href = origin
    link.setAttribute('data-moe-asset-cdn', '1')
    if (cross) link.crossOrigin = 'anonymous'
    document.head.appendChild(link)
    cdnHintLinks.push(link)
  }
  add('dns-prefetch', false)
  add('preconnect', true)
}

/** 后台的「资源 CDN 基址」留空或非法时使用构建默认值 */
export function setAssetCdnBase(raw?: string | null): void {
  runtimeCdnBase = normalizeAssetCdnBase(raw) || defaultBase
  syncCdnHints(runtimeCdnBase)
}

/** 只把仓库 public/ 里存在的文件改写到 CDN，其余（dist /assets、Worker 等）原样返回 */
export function publicAssetUrl(path: string): string {
  return mapRepoPublicAssetUrl(path, runtimeCdnBase, repoPublicAssets)
}

export function publicAssetUrls(path: string): string[] {
  return [...new Set([publicAssetUrl(path), mapRepoPublicAssetUrl(path, defaultBase, repoPublicAssets)])]
}

/** 复用构建时的文件清单，列出指定 public 子目录下的相对路径。 */
export function listPublicAssets(folder: string): string[] {
  const prefix = 'public/' + folder + '/'
  return Array.from(repoPublicAssets).filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length))
}

const buildRev = typeof __BUILD_REV__ === 'string' ? __BUILD_REV__ : ''

/** 给同源且文件名不带内容 hash 的资源追加构建版本，配合长缓存并让部署后立即命中断版本 */
export function versionedAssetUrl(path: string): string {
  if (!buildRev) return path
  return path + (path.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent(buildRev)
}

/** 判断站内根路径是否对应仓库 public/ 里实际存在的文件（用于识别本仓库 CDN 模型地址） */
export function isRepoPublicAsset(path: string): boolean {
  const s = (path || '').trim()
  if (!s || !s.startsWith('/') || s.startsWith('//') || /[\u0000-\u001f\u007f\\]/.test(s)) return false
  const cut = s.search(/[?#]/)
  const pathname = cut >= 0 ? s.slice(0, cut) : s
  let decoded = pathname
  try {
    decoded = decodeURI(pathname)
  } catch {
    return false
  }
  return repoPublicAssets.has('public' + decoded)
}
