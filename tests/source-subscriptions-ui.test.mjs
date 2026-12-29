import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { subscriptionApi, canApply } = await loadModule('./web/src/features/admin/sourceSubscriptions.ts')

test('订阅管理按类型使用后台接口，保存订阅不触发检查', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([init.method || 'GET', url, init.body && JSON.parse(init.body)])
    return Response.json({})
  })
  const book = subscriptionApi('book')
  const comic = subscriptionApi('comic')
  const { signal } = new AbortController()
  const draft = { name: ' 订阅 ', url: ' https://example.com/list.json ' }
  const saved = { name: '订阅', url: 'https://example.com/list.json' }
  assert.equal(calls.length, 0)
  await book.list(signal)
  await book.save(draft)
  await book.save({ ...draft, id: 3 })
  await book.remove(3)
  await comic.check(4, signal)
  await comic.rollback(18)
  await subscriptionApi('video').save(draft)
  await subscriptionApi('video').check(6, signal)
  await subscriptionApi('video').rollback(9)
  assert.deepEqual(calls, [
    ['GET', '/api/read/admin/subscriptions', undefined],
    ['POST', '/api/read/admin/subscriptions', saved],
    ['PUT', '/api/read/admin/subscriptions/3', saved],
    ['DELETE', '/api/read/admin/subscriptions/3', undefined],
    ['POST', '/api/comic/admin/subscriptions/4/check', {}],
    ['POST', '/api/comic/admin/subscriptions/rollback', { sourceId: 18 }],
    ['POST', '/api/video/admin/subscriptions', saved],
    ['POST', '/api/video/admin/subscriptions/6/check', {}],
    ['POST', '/api/video/admin/subscriptions/rollback', { sourceId: 9 }],
  ])
})

test('仅提交勾选项标识和检查令牌，按标识回填部分成功的结果，失败必须重新检查', async t => {
  const client = subscriptionApi('comic')
  const rows = ['new', 'changed', 'compare', 'invalid', 'same', 'new'].map((status, i) => ({
    status, key: 'comic' + i, token: 't' + i, name: '漫画源', localVersion: '1', remoteVersion: '2',
  }))
  const calls = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/comic/admin/subscriptions/5/apply')
    assert.deepEqual(JSON.parse(init.body).items, [
      { key: 'comic0', token: 't0' }, { key: 'comic1', token: 't1' }, { key: 'comic2', token: 't2' },
    ])
    return Response.json({ results: [
      { key: 'comic1', status: 'failed', reason: '需要重新检查' },
      { key: 'comic2', status: 'updated', localVersion: '2.1' },
      { key: 'comic0', status: 'added', sourceId: 21 },
    ] })
  })
  assert.deepEqual(rows.map(canApply), [true, true, true, false, false, true])
  await assert.rejects(client.apply(5, []))
  await assert.rejects(client.apply(5, [rows[3]]))
  await assert.rejects(client.apply(5, Array(11).fill(rows[0])))
  await client.apply(5, rows.slice(0, 3))
  assert.deepEqual(rows.map(r => r.status), ['added', 'failed', 'updated', 'invalid', 'same', 'new'])
  assert.deepEqual(rows.map(canApply), [false, false, false, false, false, true])
  assert.equal(rows[0].sourceId, 21)
  assert.equal(rows[0].localVersion, '2')
  assert.equal(rows[1].localVersion, '1')
  assert.equal(rows[1].reason, '需要重新检查')
  assert.equal(rows[2].localVersion, '2.1')
  assert.equal(calls.mock.callCount(), 1)
})
