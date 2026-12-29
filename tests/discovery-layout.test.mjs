import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { featuredPanels } = await loadModule('web/src/features/reader/discoveryRows.ts')

function row(title, ranked = false, count = 8) {
  const items = Array.from({ length: count }, (_, i) => title + i)
  return Object.freeze({ title, ranked, items: Object.freeze(items) })
}

function check(rows, left, right) {
  const panels = featuredPanels(Object.freeze(rows))
  const expected = right ? [left, right] : [left]
  assert.equal(panels.length, expected.length)
  expected.forEach((source, index) => {
    const rail = index === 1
    assert.equal(panels[index].row, source)
    assert.equal(panels[index].rail, rail)
    assert.deepEqual(panels[index].items, source.items.slice(0, right && !rail ? 3 : 6))
  })
}

test('单榜靠左，双榜保持原顺序，左栏不足三项时仍保留右栏', () => {
  const hot = row('热门榜', true, 2)
  const newBooks = row('新书榜', true)
  const all = row('全部')
  check([all, hot], hot, all)
  check([newBooks, all], newBooks, all)
  check([hot, newBooks], hot, newBooks)
})

test('普通双栏仅在近期更新后接全部或推荐时交换，保留普通栏目属性', () => {
  const recent = row('近期更新')
  for (const title of ['全部', '推荐']) {
    const main = row(title)
    check([recent, main], main, recent)
  }
  const other = row('新书')
  check([recent, other], recent, other)
})

test('单个普通栏目使用六项网格', () => {
  const all = row('全部')
  check([all], all)
})
