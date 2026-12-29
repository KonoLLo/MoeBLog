import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { loadModule } from './load-module.mjs'

const { blogPage, effectScope, nextTick, ref, usePostList } = await loadModule('./tests/fixtures/blog-list.ts')

test('文章列表忽略等价地址，切页和离开时取消请求，旧响应不能覆盖新页', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', (url, { signal }) => {
    const { promise, resolve } = Promise.withResolvers()
    calls.push({ url, signal, resolve })
    return promise
  })
  const scope = effectScope()
  const route = ref({ page: '1' })
  const list = scope.run(() => usePostList(() => '/api/blog/posts?page=' + blogPage(route.value.page)))
  route.value = { page: '01', hash: '#tag' }
  await nextTick()
  assert.equal(calls.length, 1)
  route.value = { page: '2' }
  await nextTick()
  assert.equal(calls[0].signal.aborted, true)
  assert.equal(calls[1].url, '/api/blog/posts?page=2')
  calls[1].resolve(Response.json({ posts: [{ slug: 'new' }], total: 25, size: 10 }))
  await setImmediate()
  calls[0].resolve(Response.json({ posts: [{ slug: 'old' }] }))
  await setImmediate()
  assert.equal(list.posts.value[0].slug, 'new')
  assert.equal(list.pages.value, 3)
  assert.equal(list.loading.value, false)
  route.value = { page: '3' }
  await nextTick()
  scope.stop()
  assert.equal(calls[2].signal.aborted, true)
})

test('搜索没有分页字段，切换结果及请求失败时总数保持准确', async t => {
  const scope = effectScope()
  const path = ref('/api/blog/search?q=book')
  t.mock.method(globalThis, 'fetch', async () => Response.json({ posts: [{ slug: 'one' }] }))
  const list = scope.run(() => usePostList(() => path.value))
  await setImmediate()
  assert.equal(list.total.value, 1)
  assert.equal(list.pages.value, 1)
  globalThis.fetch.mock.mockImplementation(async () => Response.json({ error: '加载失败' }, { status: 500 }))
  path.value = '/api/blog/search?q=music'
  await setImmediate()
  assert.equal(list.total.value, 0)
  assert.equal(list.err.value, '加载失败')
  assert.deepEqual(list.posts.value, [])
  scope.stop()
})
