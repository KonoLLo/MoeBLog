import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { loadModule } from './load-module.mjs'

const { siteBootstrap } = await loadModule('./src/lib/bootstrap.ts')
const images = { cover_urls: JSON.stringify(['/api/img/r2/a.webp', '/api/img/tg/b.webp']) }

function preloads(html, wallpaper) {
  const config = html.match(/id="moe-site-config">([^<]+)<\/script>/)?.[1]
  const hint = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]
  const links = []
  if (hint) runInNewContext(hint, {
    localStorage: { getItem: () => JSON.stringify({ wallpaper }) },
    document: {
      getElementById: () => ({ textContent: config }),
      createElement: () => ({}),
      head: { appendChild: link => links.push(link.href) },
    },
  })
  return links
}

test('首页仅预取可见的第一张站内图，跳过纯色、相册、外链和其他路由', () => {
  const html = siteBootstrap(images, true, true)
  assert.deepEqual(preloads(html), ['/api/img/r2/a.webp'])
  assert.deepEqual(preloads(siteBootstrap({ cover_urls: '["/api/img/tg/b.webp"]' }, true)), ['/api/img/tg/b.webp'])
  assert.deepEqual(preloads(html, 'solid'), [])
  assert.deepEqual(preloads(siteBootstrap({ ...images, cover_album: '精选' }, true)), [])
  assert.deepEqual(preloads(siteBootstrap({ cover_urls: '["https://example.org/a"]' }, true)), [])
  assert.deepEqual(preloads(siteBootstrap({ cover_urls: '[]' }, true)), [])
  assert.deepEqual(preloads(siteBootstrap(images, false)), [])
  assert.doesNotMatch(siteBootstrap(images, false), /api\/blog\/posts/)
})

test('首屏仅注入公开字段，访客提示需明确开启，超出字节限制时回退到接口', () => {
  const config = { site_name: '文字</script>标题', private_field: 'hidden' }
  const publicPage = siteBootstrap(config, true, true)
  assert.match(publicPage, /moe-guest/)
  assert.match(publicPage, /文字\\u003c\/script>标题/)
  assert.doesNotMatch(publicPage, /private_field|hidden/)
  assert.doesNotMatch(siteBootstrap(config, true), /moe-guest/)
  assert.equal(siteBootstrap({ site_name: '文'.repeat(9000) }, true, true), '')
})

test('会话变更或恢复旧页面时，放弃文档中原有的访客判断', async t => {
  const hint = { isConnected: true, remove() { this.isConnected = false } }
  const document = Object.assign(new EventTarget(), { querySelector: () => hint })
  const window = new EventTarget()
  for (const [key, value] of Object.entries({ window, document })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key])
  }
  const { knownGuest, invalidateGuestHint, AUTH_CHANGED } = await loadModule('@/lib/guestHint.ts')
  assert.ok(knownGuest())
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'other' }))
  assert.ok(knownGuest())
  window.dispatchEvent(Object.assign(new Event('storage'), { key: AUTH_CHANGED }))
  assert.equal(knownGuest(), false)
  for (const reset of [
    () => document.dispatchEvent(new Event('visibilitychange')),
    () => window.dispatchEvent(new Event('pagehide')),
    invalidateGuestHint,
  ]) {
    hint.isConnected = true
    reset()
    assert.equal(knownGuest(), false)
  }
})
