import { defineConfig, loadEnv, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { execSync } from 'node:child_process'
import { readdirSync, rmSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import {
  DEFAULT_ASSET_CDN_BASE,
  mapRepoPublicAssetUrl,
  normalizeAssetCdnBase,
  pinAssetCdnBase,
} from './web/src/lib/publicAssetCdn'

/**
 * `public/deco/DeepSeek`、`public/deco/Whale` 的模型资源体积较大，留在仓库里方便本地调试，
 * 但正式构建不能进 dist，否则会超出 Worker 静态资源体积限制。
 * `wrangler dev` 本地预览时保留它们，方便直接验证模型加载。
 */
function excludeHeavyDeco(): Plugin {
  let outDir = ''
  return {
    name: 'exclude-heavy-deco',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      if (process.env.WRANGLER_COMMAND === 'dev') return
      for (const dir of ['deco/DeepSeek', 'deco/Whale']) {
        rmSync(resolve(outDir, dir), { recursive: true, force: true })
      }
    },
  }
}

/**
 * 解析仓库当前版本 ref：优先显式 VITE_ASSET_CDN_REF，其次 Workers Builds / Pages / CI
 * 注入的 commit，最后本地 git HEAD；没有 git 也不在 CI 时退回 main。
 */
function resolveRepoRef(env: Record<string, string>): string {
  const explicit = (env.VITE_ASSET_CDN_REF ?? '').trim()
  if (explicit) return /^[A-Za-z0-9._-]{1,64}$/.test(explicit) ? explicit : ''
  for (const key of ['WORKERS_CI_COMMIT_SHA', 'CF_PAGES_COMMIT_SHA']) {
    const v = (process.env[key] ?? '').trim()
    if (/^[0-9a-f]{7,40}$/i.test(v)) return v
  }
  try {
    const out = execSync('git rev-parse HEAD', {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim()
    if (/^[0-9a-f]{7,40}$/i.test(out)) return out
  } catch {
    // 无 git 环境继续尝试其他变量
  }
  for (const key of ['GITHUB_SHA', 'SOURCE_COMMIT', 'CI_COMMIT_SHA']) {
    const v = (process.env[key] ?? '').trim()
    if (/^[0-9a-f]{7,40}$/i.test(v)) return v
  }
  return ''
}

function resolveRepoSlug(): string | null {
  try {
    const raw = execSync('git remote get-url origin', {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim()
      .replace(/\/+$/, '')
    const m = raw.match(/(?:github\.com[:/])([^/]+)\/([^/]+?)(?:\.git)?$/i)
    if (!m) return null
    const owner = m[1]
    const repo = m[2].replace(/\.git$/i, '')
    if (
      !/^[A-Za-z0-9_.-]+$/.test(owner) ||
      !/^[A-Za-z0-9_.-]+$/.test(repo) ||
      owner.includes('..') ||
      repo.includes('..')
    ) {
      return null
    }
    return `${owner}/${repo}`
  } catch {
    return null
  }
}

function defaultAssetCdnBase(): string {
  const slug = resolveRepoSlug()
  if (!slug) return DEFAULT_ASSET_CDN_BASE
  return DEFAULT_ASSET_CDN_BASE.replace(/\/gh\/[^/]+\/[^/@]+\//i, `/gh/${slug}/`)
}

function listRepoPublicAssets(publicDir: string): string[] {
  const assets: string[] = []
  const walk = (dir: string) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) {
        assets.push('public/' + relative(publicDir, full).split(sep).join('/'))
      }
    }
  }
  walk(publicDir)
  return assets.sort()
}

function repoPublicAssetCdnPlugin(cdnBase: string, repoPublicAssets: ReadonlySet<string>): Plugin {
  return {
    name: 'repo-public-asset-cdn',
    apply: 'build',
    transformIndexHtml(html) {
      if (!cdnBase) return html
      let out = html.replace(/\b(href|src)="([^"]*)"/g, (match, attr: string, value: string) => {
        const mapped = mapRepoPublicAssetUrl(value, cdnBase, repoPublicAssets)
        return mapped === value ? match : `${attr}="${mapped}"`
      })
      try {
        const origin = new URL(cdnBase).origin
          .replace(/&/g, '&amp;')
          .replace(/"/g, '&quot;')
          .replace(/</g, '&lt;')
        const hints = `\n<link rel="preconnect" href="${origin}">\n<link rel="dns-prefetch" href="${origin}">`
        out = /<meta\s+charset[^>]*>/i.test(out)
          ? out.replace(/<meta\s+charset[^>]*>/i, (tag) => tag + hints)
          : out.replace(/<head>/i, (tag) => tag + hints)
      } catch {
        // 非法 CDN 地址已在 normalizeAssetCdnBase 拦截；这里只兜底异常输入
      }
      return out
    },
  }
}

// 前端源码在 web/，构建产物在 dist/（wrangler 的 assets 目录）。
// public/ 只放原样拷贝的静态文件（模拟器页、书源 Worker、游戏）。
export default defineConfig(({ command, mode }) => {
  const webDir = fileURLToPath(new URL('./web', import.meta.url))
  const publicDir = fileURLToPath(new URL('./public', import.meta.url))
  const env = loadEnv(mode, webDir, '')
  const configuredCdnBase = env.VITE_ASSET_CDN_BASE
  const defaultCdnBase = pinAssetCdnBase(defaultAssetCdnBase(), resolveRepoRef(env))
  const cdnBase =
    command === 'build'
      ? normalizeAssetCdnBase(configuredCdnBase === undefined ? defaultCdnBase : configuredCdnBase)
      : ''
  const repoPublicAssets = listRepoPublicAssets(publicDir)
  const repoPublicAssetSet = new Set(repoPublicAssets)
  const buildRev = resolveRepoRef(env) || Date.now().toString(36)

  return {
    root: 'web',
    base: '/',
    publicDir: '../public',
    plugins: [
      vue(),
      tailwindcss(),
      excludeHeavyDeco(),
      repoPublicAssetCdnPlugin(cdnBase, repoPublicAssetSet),
    ],
    define: {
      __REPO_PUBLIC_ASSETS__: JSON.stringify(repoPublicAssets),
      __PUBLIC_ASSET_CDN_BASE__: JSON.stringify(cdnBase),
      __BUILD_REV__: JSON.stringify(buildRev),
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./web/src', import.meta.url)),
      },
    },
    build: {
      outDir: '../dist',
      emptyOutDir: true,
      chunkSizeWarningLimit: 900,
      rollupOptions: {
        output: {
          /**
           * 路由懒加载 + defineAsyncComponent 会让 Rollup 把「被多个异步 chunk 共用」的
           * 每个 lucide 图标单独切成一个 ~600B 的碎片，后台一个面板就扇出 10 个图标请求。
           * 碎片体积不是问题，请求数才是——中国大陆到 Cloudflare 每个往返都要几百毫秒。
           */
          manualChunks: undefined,
          // 其余小于 20KB 的碎片合并掉，不再为几百字节付一次往返
          experimentalMinChunkSize: 20_000,
        },
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': 'http://127.0.0.1:8787',
        '/proxy': 'http://127.0.0.1:8787',
      },
    },
  }
})
