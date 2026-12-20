import test from 'node:test'
import assert from 'node:assert/strict'
import { searchChapters } from '../web/src/lib/chapterSearch.ts'

const list = ['欢迎收藏','第一章 清晨','第十二章 小雨','第 112 章 暮色','第两千零三章 重逢','第十一章 Part A','第十一章 Part B'].map(name => ({name}))

test('手机目录用数字精确匹配中文章号、全角和阿拉伯数字，保留分卷同名章', () => {
  assert.deepEqual(searchChapters(list, '１２'), [list[2]])
  assert.deepEqual(searchChapters(list, '第112章'), [list[3]])
  assert.deepEqual(searchChapters(list, '2003'), [list[4]])
  assert.deepEqual(searchChapters(list, '11'), list.slice(5))
  assert.deepEqual(searchChapters(list, '2'), [])
})
test('目录章名搜索忽略大小写和空格，清空后恢复原始顺序', () => {
  assert.deepEqual(searchChapters(list, 'PART b'), [list[6]])
  assert.deepEqual(searchChapters(list, '小 雨'), [list[2]])
  assert.equal(searchChapters(list, ' '), list)
})
