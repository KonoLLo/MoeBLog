import { defineConfig, loadEnv, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { readdirSync, rmSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import {
  DEFAULT_ASSET_CDN_BASE,
  mapRepoPublicAssetUrl,
  normalizeAssetCdnBase,
} from './web/src/lib/publicAssetCdn'

/**
 * `public/deco/DeepSeek` 的单模型资源有 60MB+，留在仓库里方便本地调试，
 * 但正式构建不能进 dist，否则会超出 Worker 静态资源体积限制。
 * `wrangler dev` 本地预览时保留它，方便直接验证模型加载。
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
      rmSync(resolve(outDir, 'deco/DeepSeek'), { recursive: true, force: true })
    },
  }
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
      return html.replace(/\b(href|src)="([^"]*)"/g, (match, attr: string, value: string) => {
        const mapped = mapRepoPublicAssetUrl(value, cdnBase, repoPublicAssets)
        return mapped === value ? match : `${attr}="${mapped}"`
      })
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
  const cdnBase =
    command === 'build'
      ? normalizeAssetCdnBase(
          configuredCdnBase === undefined ? DEFAULT_ASSET_CDN_BASE : configuredCdnBase,
        )
      : ''
  const repoPublicAssets = listRepoPublicAssets(publicDir)
  const repoPublicAssetSet = new Set(repoPublicAssets)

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
