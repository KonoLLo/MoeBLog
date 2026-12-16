import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))

test('入口 HTML 不被缓存，避免部署后旧页面引用已删除的 hash 资源', () => {
  const headers = readFileSync(root + 'public/_headers', 'utf8').replaceAll('\r\n', '\n')
  const block = headers.match(/\/index\.html\n(?:  .*\n)+/)?.[0] ?? ''
  assert.match(block, /Cache-Control: no-store/)
  assert.match(block, /CDN-Cache-Control: no-store/)

  const worker = readFileSync(root + 'src/index.ts', 'utf8')
  assert.match(worker, /headers\.set\('Cache-Control', 'no-store'\)/)
  assert.match(worker, /headers\.set\('CDN-Cache-Control', 'no-store'\)/)
})

test('入口脚本加载失败时自动恢复，成功后清除重试标记', () => {
  const html = readFileSync(root + 'web/index.html', 'utf8')
  assert.match(html, /moe_boot_reload/)
  assert.match(html, /addEventListener\(\s*'error'/)
  assert.match(html, /页面资源加载失败/)

  const router = readFileSync(root + 'web/src/router/index.ts', 'utf8')
  assert.match(router, /if \(failure\) return/)
  assert.match(router, /sessionStorage\.removeItem\('moe_boot_reload'\)/)
})
