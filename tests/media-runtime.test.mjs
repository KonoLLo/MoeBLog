import test from 'node:test'
import assert from 'node:assert/strict'
import { firstValid, within, measure, samples } from '../web/src/lib/mediaRuntime.ts'

test('首选源成功不发备用请求，慢源被赢家取消', async () => {
  const { signal } = new AbortController()
  const called = []
  assert.equal(
    await firstValid(
      [1, 2],
      signal,
      async (i) => {
        called.push(i)
        return i
      },
      Boolean,
    ),
    1,
  )
  assert.deepEqual(called, [1])
  let slow
  assert.equal(
    await firstValid(
      [1, 2, 3],
      signal,
      async (i, s) => {
        if (i === 1) {
          slow = s
          return new Promise(() => {})
        }
        return i === 2 ? 0 : i
      },
      Boolean,
      5,
    ),
    3,
  )
  assert.equal(slow.aborted, true)
})
test('超时与主动取消互不混淆', async () => {
  const c = new AbortController()
  await assert.rejects(
    within(c.signal, 3, () => new Promise(() => {})),
    { name: 'TimeoutError' },
  )
  const task = within(c.signal, 5000, () => new Promise(() => {}))
  c.abort()
  await assert.rejects(task, { name: 'AbortError' })
})
test('诊断记录不包含请求或异常原文', async (t) => {
  let data
  globalThis.sessionStorage = {
    getItem: () => data,
    setItem: (_, v) => {
      data = v
    },
  }
  t.after(() => {
    delete globalThis.sessionStorage
  })
  await assert.rejects(
    measure('小说', 4, '搜索', async () => {
      throw Error('403 token=private')
    }),
  )
  assert.equal(samples()[0].state, '访问被拒')
  assert.ok(!data.includes('private'))
})
