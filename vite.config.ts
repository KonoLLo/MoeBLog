import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { execSync } from 'node:child_process'
import { readdirSync, rmSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, URL } from 'node:url'

/**
 * `public/deco/Whale` 的模型资源体积较大，留在仓库里方便本地调试，
 * 但正式构建不能进 dist，否则会超出 Worker 静态资源体积限制。
 * `wrangler dev` 本地预览时保留模型，方便直接验证模型加载。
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
      rmSync(resolve(outDir, 'deco/Whale'), { recursive: true, force: true })
    },
  }
}

/**
 * 解析当前构建版本 rev：优先 Workers Builds / Pages / CI 注入的 commit，
 * 其次本地 git HEAD；没有 git 也不在 CI 时留空，由调用方退回时间戳。
 */
function resolveBuildRev(): string {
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

/**
 * 深链接首次访问时，在入口执行前就请求当前路由的 JS、CSS 和静态依赖。
 * 文件名直接取自这次构建，静态资源仍由浏览器和 Cloudflare 直出。
 */
function routeHints(): Plugin {
  const aliases: Record<string, string> = { post: 'blog/post', book: 'read', games: 'play' }
  return {
    name: 'route-hints',
    apply: 'build',
    transformIndexHtml(html, { bundle }) {
      if (!bundle) return html
      const routes: Record<string, string[]> = {}
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk' || !chunk.isDynamicEntry) continue
        const view = chunk.facadeModuleId?.match(/\/views\/(\w+)View\.vue$/)?.[1]?.toLowerCase()
        if (!view) continue
        const files = new Set<string>()
        function collect(file: string) {
          const item = bundle?.[file]
          if (!item || item.type !== 'chunk' || item.isEntry || files.has(file)) return
          files.add(file)
          item.viteMetadata?.importedCss.forEach((css) => files.add(css))
          item.imports.forEach(collect)
        }
        collect(chunk.fileName)
        routes['/' + (aliases[view] ?? view)] = [...files]
      }
      const script = `(function () {
        const files = ${JSON.stringify(routes)}[location.pathname.replace(/\\/+$/, '')]
        for (const file of files || []) {
          const link = document.createElement('link')
          link.href = '/' + file
          if (file.endsWith('.css')) {
            link.rel = 'preload'
            link.as = 'style'
          } else {
            link.rel = 'modulepreload'
          }
          document.head.appendChild(link)
        }
      })()`
      return [{ tag: 'script', children: script, injectTo: 'head' }]
    },
  }
}

// 前端源码在 web/，构建产物在 dist/（wrangler 的 assets 目录）。
// public/ 只放原样拷贝的静态文件（模拟器页、书源 Worker、游戏）。
export default defineConfig(() => {
  const publicDir = fileURLToPath(new URL('./public', import.meta.url))
  const repoPublicAssets = listRepoPublicAssets(publicDir)
  const buildRev = resolveBuildRev() || Date.now().toString(36)

  return {
    root: 'web',
    base: '/',
    publicDir: '../public',
    plugins: [vue(), tailwindcss(), routeHints(), excludeHeavyDeco()],
    define: {
      __REPO_PUBLIC_ASSETS__: JSON.stringify(repoPublicAssets),
      __BUILD_REV__: JSON.stringify(buildRev),
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./web/src', import.meta.url)),
      },
    },
    worker: { format: 'es' as const },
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
          // 后台编辑器按语言动态加载语法。单独保留这些分包，避免小文件合并时
          // 把不相关的语法带到首页、阅读器等前台页面。
          onlyExplicitManualChunks: true,
          manualChunks(id) {
            const mode = id.match(/\/@codemirror\/legacy-modes\/mode\/([\w-]+)\.js$/)
            if (mode) return 'editor-' + mode[1]
          },
          // 其余小于 20KB 的碎片合并掉，不再为几百字节付一次往返
          experimentalMinChunkSize: 20_000,
        },
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:8787',
          changeOrigin: true,
          configure(proxy) {
            proxy.on('proxyReq', (proxyReq, req) => {
              const origin = req.headers.origin
              if (origin === 'http://127.0.0.1:5173' || origin === 'http://localhost:5173') {
                proxyReq.setHeader('Origin', 'http://127.0.0.1:8787')
              }
            })
          },
        },
        '/proxy': 'http://127.0.0.1:8787',
      },
    },
  }
})
