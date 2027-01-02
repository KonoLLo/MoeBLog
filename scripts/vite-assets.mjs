import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'
import { send } from 'vite'
import { execFileSync } from 'node:child_process'

function defaultCdn(root) {
  const custom = process.env.MOE_PUBLIC_CDN?.trim()
  if (custom) {
    const url = new URL(custom)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
      throw new Error('MOE_PUBLIC_CDN 请填写 HTTPS 仓库根地址')
    return url.href.replace(/\/+$/, '') + '/'
  }
  let repo = process.env.GITHUB_REPOSITORY
  if (!repo) {
    try {
      const remote = execFileSync('git', ['remote','get-url','origin'], { cwd: root, encoding: 'utf8', stdio: ['ignore','pipe','ignore'] })
      repo = remote.trim().match(/github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/i)?.[1]
    } catch { /* 下载源码包时可能没有 Git 信息 */ }
  }
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) repo = 'KonoLLo/MoeBlog'
  return 'https://cdn.jsdelivr.net/gh/' + repo + '@main/'
}

// 键是站内 URL（去掉开头的 /），值是仓库中的源文件。只发布列出的文件。
const originFiles = {
  '_headers': 'web/_headers',
  'monitor/agent.sh': 'scripts/monitor/agent.sh',
  'opencc-js-NOTICE.txt': 'docs/licenses/opencc-js-NOTICE.txt',
  'workers/licenses/Apache-2.0.txt': 'docs/licenses/quick-transfer/Apache-2.0.txt',
  'workers/licenses/quick-transfer-dictionary.txt': 'docs/licenses/quick-transfer/quick-transfer-dictionary.txt',
  'gba-frame.html': 'web/src/features/games/gba-frame.html',
  'play/games.json': 'web/src/features/games/games.json',
  'play/games/pinball.css': 'web/src/features/games/standalone/pinball.css',
  'play/games/pinball.js': 'web/src/features/games/standalone/pinball.js',
  'play/games/pinball.webp': 'web/src/features/games/standalone/pinball.webp',
  'workers/book-source-sandbox.html': 'web/src/features/book/source/book-source-sandbox.html',
  'workers/venera-compute.js': 'web/src/features/comic/workers/venera-compute.js',
  'workers/venera-options.js': 'web/src/features/comic/workers/venera-options.js',
  'workers/venera-worker.js': 'web/src/features/comic/workers/venera-worker.js',
  'vendor/linkedom-worker.js': 'web/src/features/comic/vendor/linkedom-worker.js',
  'vendor/venera-digest-4.2.0.js': 'web/src/features/comic/vendor/venera-digest-4.2.0.js',
}

const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.js': 'text/javascript; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.sh': 'text/x-shellscript; charset=utf-8',
}

export function listStaticAssets(root) {
  const publicDir = join(root, 'public')
  const cdn = readdirSync(publicDir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => relative(publicDir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()

  const origin = new Map(Object.entries(originFiles))
  const games = 'web/src/features/games/standalone'
  if (existsSync(join(root, games))) {
    for (const entry of readdirSync(join(root, games), { withFileTypes: true })) {
      if (entry.isFile() && /\.html$/i.test(entry.name)) {
        origin.set('play/games/' + entry.name, games + '/' + entry.name)
      }
    }
  }
  for (const [name, source] of origin) {
    if (cdn.includes(name)) throw new Error('同源文件与 CDN 路径冲突: ' + name)
    if (!existsSync(join(root, source))) throw new Error('缺少同源文件: ' + source)
  }
  return { cdn, origin }
}

/** @returns {import('vite').Plugin} */
export function staticAssets(root) {
  const { cdn, origin } = listStaticAssets(root)
  const bundled = process.env.MOE_INCLUDE_PUBLIC === '1' || process.env.WRANGLER_COMMAND === 'dev'
  let base = ''
  return {
    name: 'moe-static-assets',
    config(_, env) {
      if (!bundled && env.command === 'build') base = defaultCdn(root)
      return {
        define: {
          // 数千个游戏文件名只随模拟器页面加载，首页无需下载整份清单。
          __REPO_PUBLIC_ASSETS__: JSON.stringify(cdn.filter(name => !name.startsWith('roms/')).map(name => 'public/' + name)),
          __ROM_FILES__: JSON.stringify(cdn.filter(name => name.startsWith('roms/')).map(name => name.slice(5))),
          __PUBLIC_CDN__: JSON.stringify(base),
        },
        build: { copyPublicDir: false },
      }
    },
    configureServer(server) {
      // Vite 自行提供 public/。同源 Worker 和 iframe 必须原样返回，避免注入开发脚本。
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || (req.method !== 'GET' && req.method !== 'HEAD')) return next()
        let name
        try {
          name = decodeURIComponent(req.url.split('?')[0].slice(1))
        } catch {
          return next()
        }
        const source = origin.get(name)
        if (!source) return next()
        if (name === 'gba-frame.html') {
          res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
          res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless')
        }
        try {
          const bytes = await readFile(join(root, source))
          send(req, res, bytes, contentTypes[extname(name).toLowerCase()] || 'text/plain; charset=utf-8', {})
        } catch (error) {
          next(error)
        }
      })
    },
    generateBundle() {
      const emit = (fileName, source) => {
        const file = join(root, source)
        this.addWatchFile(file)
        this.emitFile({ type: 'asset', fileName, source: readFileSync(file) })
      }
      for (const [name, source] of origin) emit(name, source)
      if (bundled) {
        for (const name of cdn) emit(name, 'public/' + name)
      } else {
        // 保留旧的绝对路径（如站点图标和字体），由静态资源层直接跳转。
        const paths = new Set(cdn.map(name => name.replace(/\/.*$/, '/*'))
          .filter(path => /^[\w.-]+(?:\/\*)?$/.test(path) && !/^(api|assets|admin|play|workers|vendor|proxy)\//.test(path)))
        const redirects = Array.from(paths, path => {
          const target = path.replace(/\*$/, ':splat')
          return '/' + encodeURI(path) + ' ' + base + 'public/' + encodeURI(target) + ' 302'
        })
        this.emitFile({ type: 'asset', fileName: '_redirects', source: redirects.join('\n') + '\n' })
      }
    },
  }
}
