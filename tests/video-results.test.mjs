import test from 'node:test'
import assert from 'node:assert/strict'
import { groupResults, searchAlternative, searchKey } from '../web/src/lib/videoResults.ts'

const row = (siteId, year = null, name = '云初令', pic = null) =>
  ({ siteId, year, name, pic, vodId: String(siteId) })

test('缺年份的三个源与唯一年份的封面合并，不受批次顺序影响', () => {
  const items = [row(95), row(94), row(91), row(92, '2026', '云 初·令', 'poster')]
  for (const input of [items, [...items].reverse()]) {
    const rows = groupResults(input)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].sources.length, 4)
    assert.equal(rows[0].pic, 'poster')
    assert.equal(rows[0].year, '2026')
  }
})

test('翻拍年份有冲突时保留独立条目，季数和语言不能合并', () => {
  assert.equal(groupResults([row(1), row(2,'2026'), row(3,'2001'), row(4,'2026')]).length, 3)
  assert.notEqual(searchKey('云初令 第二季'), searchKey('云初令'))
  assert.notEqual(searchKey('云初令 粤语'), searchKey('云初令'))
})

test('只对有差异的有效标题补搜，保留外文和数字', () => {
  assert.equal(searchAlternative('云初令'), '')
  assert.equal(searchAlternative('……'), '')
  assert.equal(searchAlternative('云　初★令！'), '云初令')
  assert.equal(searchKey('【劇場版】Ａ / B★２'), searchKey('劇場版ab2'))
})
