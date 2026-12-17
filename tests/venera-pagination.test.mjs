import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
const text = readFileSync(new URL('../public/workers/venera-worker.js', import.meta.url), 'utf8')
const { cursorPage, normalizeExplore } = vm.runInNewContext(
  text.slice(text.indexOf('const cursorPages'), text.indexOf('function chaptersToEpisodes')) +
    ';({cursorPage,normalizeExplore})',
)
test('游标按条件隔离，末页不会重复加载', async () => {
  const calls = []
  const load = async (token) => {
    calls.push(token)
    return { comics: [{ id: 1 }], next: token ? null : 'two' }
  }
  assert.equal((await cursorPage('a', 1, load)).maxPage, null)
  assert.equal((await cursorPage('a', 2, load)).maxPage, 2)
  assert.equal((await cursorPage('a', 3, load)).comics.length, 0)
  await cursorPage('b', 1, load)
  assert.deepEqual(calls, [null, 'two', null])
})
test('mixed 同时接收数组和分区对象', () => {
  const result = normalizeExplore({ data: [[{ id: 1 }], { title: 'B', comics: [{ id: 2 }] }] })
  assert.equal(result.parts[0].comics[0].id, 1)
  assert.equal(result.parts[1].title, 'B')
})
