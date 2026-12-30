import test from 'node:test'
import assert from 'node:assert/strict'
import { loadModule } from './load-module.mjs'

const { effectScope, nextTick, ref, useSourceOrder } = await loadModule('tests/fixtures/admin-source-order.ts')

function setup(t) {
  const rows = ref([
    { id: 5, name: 'Alpha', protocol: 'json', enabled: 1 },
    { id: 2, name: 'Beta', protocol: 'XML', enabled: 0 },
    { id: 7, name: 'Gamma', protocol: 'JSON', enabled: 1 },
  ])
  const scope = effectScope()
  t.after(() => scope.stop())
  const reload = t.mock.fn(async () => {})
  const order = scope.run(() => useSourceOrder(rows, '/sites', '采集站', reload, row => [row.protocol]))
  const requests = []
  t.mock.method(globalThis, 'fetch', async (path, { method, body }) => {
    requests.push([method, path, JSON.parse(body)])
    return Response.json({ ok: true })
  })
  return { rows, order, reload, requests }
}

test('来源筛选同时匹配名称和专用字段，重载后只保留可见的选择', async t => {
  const { rows, order } = setup(t)
  assert.deepEqual(order.counts.value, { all: 3, enabled: 2, disabled: 1 })
  order.toggleAllVisible()
  order.query.value = ' json '
  await nextTick()
  assert.deepEqual([...order.selected.value], [5, 7])
  assert.equal(order.allVisibleSelected.value, true)
  rows.value = rows.value.slice(1)
  await nextTick()
  assert.deepEqual([...order.selected.value], [7])
  order.filter.value = 'disabled'
  await nextTick()
  assert.equal(order.selected.value.size, 0)
  assert.equal(order.allVisibleSelected.value, false)
  order.query.value = 'bEtA'
  order.toggleAllVisible()
  assert.deepEqual([...order.selected.value], [2])
  order.toggleAllVisible()
  assert.equal(order.selected.value.size, 0)
})

test('切换筛选后立即批量操作也不会提交隐藏项', async t => {
  const { order, requests, reload } = setup(t)
  order.toggleAllVisible()
  order.filter.value = 'disabled'
  await order.batch('enable')
  assert.deepEqual(requests, [['POST', '/sites/batch', { ids: [2], action: 'enable' }]])
  assert.equal(order.selected.value.size, 0)
  assert.equal(reload.mock.callCount(), 1)
  await order.batch('disable')
  assert.equal(requests.length, 1)
})

test('筛选中排序保持完整列表，首尾越界时不发请求', async t => {
  const { rows, order, requests } = setup(t)
  order.filter.value = 'enabled'
  await order.move(rows.value[0], -1)
  await order.move(rows.value[2], 1)
  await order.move(rows.value[2], -1)
  assert.deepEqual(requests, [['PUT', '/sites/order', { ids: [5, 7, 2] }]])
  assert.deepEqual(rows.value.map(row => row.id), [5, 7, 2])
})
