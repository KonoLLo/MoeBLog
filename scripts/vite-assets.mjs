import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'
import { send } from 'vite'

// 键是站内 URL（去掉开头的 /），值是仓库中的源文件。只发布列出的文件。
const originFiles = {
  '_headers': 'web/_headers',
  'monitor/agent.sh': 'scripts/monitor/agent.sh',
  'opencc-js-NOTICE.txt': 'docs/licenses/opencc-js-NOTICE.txt',
  'workers/licenses/Apache-2.0.txt': 'docs/licenses/quick-transfer/Apache-2.0.txt',
  'workers/licenses/quick-transfer-dictionary.txt': 'docs/licenses/quick-transfer/quick-transfer-dictionary.txt',
  'gba-frame.html': 'web/src/features/games/gba-frame.html',
  'play/games.json': 'web/src/features/games/games.json',
  'workers/book-source-sandbox.html': 'web/src/features/book/source/book-source-sandbox.html',
  'workers/venera-compute.js': 'web/src/features/comic/workers/venera-compute.js',
  'workers/venera-options.js': 'web/src/features/comic/workers/venera-options.js',
  'workers/venera-worker.js': 'web/src/features/comic/workers/venera-worker.js',
  'vendor/linkedom-worker.js': 'web/src/features/comic/vendor/linkedom-worker.js',
  'vendor/venera-digest-4.2.0.js': 'web/src/features/comic/vendor/venera-digest-4.2.0.js',
}

const contentTypes = {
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
  return {
    name: 'moe-static-assets',
    config() {
      return {
        define: { __REPO_PUBLIC_ASSETS__: JSON.stringify(cdn.map(name => 'public/' + name)) },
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
      for (const name of cdn) {
        // 大模型只在本地预览时随包提供，正式构建仍通过仓库 CDN 加载。
        if (name.startsWith('deco/Whale/') && process.env.WRANGLER_COMMAND !== 'dev') continue
        emit(name, 'public/' + name)
      }
    },
  }
}
