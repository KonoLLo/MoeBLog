import { DEFAULT_ASSET_CDN_BASE, mapRepoPublicAssetUrl, normalizeAssetCdnBase } from '@/lib/publicAssetCdn'

declare const __REPO_PUBLIC_ASSETS__: readonly string[]
declare const __PUBLIC_ASSET_CDN_BASE__: string | undefined

const configuredBase = import.meta.env.VITE_ASSET_CDN_BASE
const bakedBase = typeof __PUBLIC_ASSET_CDN_BASE__ === 'string' ? __PUBLIC_ASSET_CDN_BASE__ : null
const fallbackBase = configuredBase === undefined ? DEFAULT_ASSET_CDN_BASE : configuredBase

/** 开发环境固定走本地 public；构建用 vite 配置注入的基址（含 commit 版本固定），留空或非法时回退站内路径 */
export const ASSET_CDN_BASE = import.meta.env.DEV
  ? ''
  : normalizeAssetCdnBase(bakedBase === null ? fallbackBase : bakedBase)

const repoPublicAssets = new Set<string>(
  typeof __REPO_PUBLIC_ASSETS__ === 'undefined' ? [] : __REPO_PUBLIC_ASSETS__,
)

/** 只把仓库 public/ 里存在的文件改写到 CDN，其余（dist /assets、Worker 等）原样返回 */
export function publicAssetUrl(path: string): string {
  return mapRepoPublicAssetUrl(path, ASSET_CDN_BASE, repoPublicAssets)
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
