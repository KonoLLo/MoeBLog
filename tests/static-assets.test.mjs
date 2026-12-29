import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { listStaticAssets } from '../scripts/vite-assets.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const { cdn, origin } = listStaticAssets(root)
const model = 'deco/Whale/whale.model3.json'

// 使用项目实际 Vite 配置，只打包资源 URL 模块，避免写入或清空 dist/。
async function compile(command) {
  const previous = process.env.WRANGLER_COMMAND
  try {
    process.env.WRANGLER_COMMAND = command
    const { output } = await build({
      configFile: join(root, 'vite.config.ts'),
      logLevel: 'error',
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: join(root, 'web/src/lib/assets.ts'), preserveEntrySignatures: 'strict' },
      },
    })
    const entry = output.find(item => item.type === 'chunk' && item.isEntry)
    const api = await import('data:text/javascript;base64,' + Buffer.from(entry.code).toString('base64'))
    const files = new Map(output.filter(item => item.type === 'asset').map(item => [item.fileName, item.source]))
    return { api, files }
  } finally {
    if (previous === undefined) delete process.env.WRANGLER_COMMAND
    else process.env.WRANGLER_COMMAND = previous
  }
}

test('生产构建只改写 CDN 素材，保留站内资源的固定 URL 和文件内容', async () => {
  const { api, files } = await compile('deploy')
  const base = 'https://cdn.example.org/gh/example/blog@main/'
  assert.equal(api.publicAssetUrl('/' + model), '/' + model)
  api.setAssetCdnBase(base)
  for (const name of cdn) {
    const path = '/' + name + '?v=2#preview'
    assert.equal(api.publicAssetUrl(path), base + 'public/' + encodeURI(name) + '?v=2#preview')
    if (name.startsWith('deco/Whale/')) assert.equal(files.has(name), false)
    else assert.deepEqual(Buffer.from(files.get(name)), readFileSync(join(root, 'public', name)), name)
  }
  for (const name of [
    '_headers', 'monitor/agent.sh', 'gba-frame.html', 'play/games.json', 'opencc-js-NOTICE.txt',
    'workers/book-source-sandbox.html', 'workers/venera-worker.js', 'workers/venera-options.js',
    'workers/venera-compute.js', 'vendor/linkedom-worker.js', 'vendor/venera-digest-4.2.0.js',
    'workers/licenses/Apache-2.0.txt', 'workers/licenses/quick-transfer-dictionary.txt',
  ]) assert.ok(origin.has(name), name)
  for (const [name, source] of origin) {
    const url = api.versionedAssetUrl('/' + name)
    assert.equal(api.isRepoPublicAsset(url), false)
    assert.equal(api.publicAssetUrl(url), url)
    assert.deepEqual(Buffer.from(files.get(name)), readFileSync(join(root, source)), name)
  }
  for (const url of ['/assets/app.js', '/deco/missing.webp', 'https://other.example.org/a.png']) {
    assert.equal(api.publicAssetUrl(url), url)
  }
})

test('本地预览包含 Whale 模型，CDN 保留贴图、动作和表情的相对路径', async () => {
  const { api, files } = await compile('dev')
  const base = 'https://cdn.example.org/gh/example/blog@v1/'
  api.setAssetCdnBase(base)
  const url = api.publicAssetUrl('/' + model)
  assert.equal(url, base + 'public/' + model)
  const refs = JSON.parse(Buffer.from(files.get(model)).toString('utf8')).FileReferences
  const dependencies = [
    refs.Moc, ...refs.Textures, refs.Physics, refs.DisplayInfo,
    ...refs.Expressions.map(item => item.File),
    ...Object.values(refs.Motions).flat().map(item => item.File),
  ]
  for (const dep of dependencies) {
    const name = posix.join(posix.dirname(model), dep)
    assert.ok(files.has(name), name)
    assert.equal(api.publicAssetUrl('/' + name), new URL(dep, url).href)
  }
})
