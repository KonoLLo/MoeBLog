import { DEFAULT_ASSET_CDN_BASE, mapRepoPublicAssetUrl, normalizeAssetCdnBase } from '@/lib/publicAssetCdn'

declare const __REPO_PUBLIC_ASSETS__: readonly string[]

const configuredBase = import.meta.env.VITE_ASSET_CDN_BASE

/** 开发环境固定走本地 public；构建默认用 CDN，VITE_ASSET_CDN_BASE 留空或非法时回退站内路径 */
export const ASSET_CDN_BASE = import.meta.env.DEV
  ? ''
  : normalizeAssetCdnBase(configuredBase === undefined ? DEFAULT_ASSET_CDN_BASE : configuredBase)

const repoPublicAssets = new Set<string>(
  typeof __REPO_PUBLIC_ASSETS__ === 'undefined' ? [] : __REPO_PUBLIC_ASSETS__,
)

/** 只把仓库 public/ 里存在的文件改写到 CDN，其余（dist /assets、Worker 等）原样返回 */
export function publicAssetUrl(path: string): string {
  return mapRepoPublicAssetUrl(path, ASSET_CDN_BASE, repoPublicAssets)
}
