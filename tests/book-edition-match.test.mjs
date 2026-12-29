import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { chapterFilter, chapterNumber, matchEdition, volumeNames, workMatch } = await loadModule('@/features/book/editionMatch.ts')

const volume = name => ({ name, url: '', isVolume: true })
const list = (...rows) => rows.map((name, i) => typeof name === 'string' ? { name, url: 'u' + i } : name)

test('换源核对书名和作者，作者未知时保留人工核对', () => {
  const book = { name: '《夜航》', author: '作者：林一' }
  assert.equal(workMatch(book, { name: '夜航', author: '林一 著' }), 'exact')
  assert.equal(workMatch(book, { name: '夜航', author: '未知' }), 'possible')
  assert.equal(workMatch(book, { name: '夜航', author: '林二' }), 'different')
  assert.equal(workMatch(book, { name: '夜航续', author: '林一' }), 'different')
})

test('全角、中英文编号和中文万位互通，拒绝含糊的缩写、错位和不安全整数', () => {
  assert.equal(chapterNumber('兩萬零三十六'), 20036)
  assert.equal(chapterNumber('一○二'), 102)
  for (const bad of ['', '十十', '一百二', '1十2', '1.5', '9007199254740992'])
    assert.equal(chapterNumber(bad), undefined)
  const from = list('正文 第一百零二章 夜 航')
  for (const name of ['【第１０２章】夜航', '102. 夜航', 'Chapter 102 夜航', '102 夜航', '第一〇二章：夜航'])
    assert.equal(matchEdition(from, from[0], list(name)).certain, true, name)
  for (const name of ['第102节 夜航', '第102章 夜航（上）', '102.5 夜航', '第102章'])
    assert.equal(matchEdition(from, from[0], list(name)).certain, false, name)
})

test('同名同号出现在不同卷时，按内嵌卷号和分卷标题定位，返回原始下标', () => {
  const from = list(volume('第一卷'), '第一章 归来', volume('第二卷 入海'), '第一章 归来')
  const to = list('卷一 第1章 归来', volume('第三卷'), '第二卷 入海 · 第１章 归来')
  const result = matchEdition(from, from[3], to)
  assert.equal(result.index, 2)
  assert.equal(result.certain, false) // 目标的卷标题与内嵌卷名冲突
  to[1] = volume('正文')
  assert.equal(matchEdition(from, from[3], to).certain, true)
  assert.equal(matchEdition(to, to[2], from).index, 3)
  assert.equal(matchEdition(from, from[3], list('第1章 归来')).certain, false)
  assert.equal(matchEdition(from, from[3], list('卷一 第1章 归来')).certain, false)
})

test('正文忽略插入的公告和番外，特殊卷不与正文混选，不自动确认番外', () => {
  const from = list('第一章 相遇', '第二章', '第三章 风暴')
  const to = list(volume('番外'), '第2章', volume('正文'), '第1章 相遇', '公告', '００２', '番外篇', '第3章 风暴')
  const result = matchEdition(from, from[1], to)
  assert.equal(result.index, 5)
  assert.equal(result.certain, true)
  assert.deepEqual(result.ranked, [5])
  const specials = list(volume('番外'), '第1章 相遇')
  assert.equal(matchEdition(from, from[0], specials).index, -1)
  assert.equal(matchEdition(specials, specials[1], specials).certain, false)
})

test('前后普通章节标题唯一且章号偏移一致，优先推荐夹在中间的章节，保留手选', () => {
  const from = list('第9章 出发', '第10章', '第11章 抵达')
  const to = list('序章', '第10章', '第11章 出发', '第12章', '第13章 抵达')
  const result = matchEdition(from, from[1], to)
  assert.deepEqual(result.ranked, [3, 1])
  assert.equal(result.certain, false)
  assert.match(result.reasons.join(' '), /偏移/)
  to[4].name = '第14章 抵达'
  assert.deepEqual(matchEdition(from, from[1], to).ranked, [1])
})

test('不按目录下标猜测，不自动选择同卷重名、位置未知或不兼容条目', () => {
  const from = list('第一章 起航')
  const to = list('第1章 起航', '第1章 起航')
  assert.equal(matchEdition(from, from[0], list('无关')).index, -1)
  assert.equal(matchEdition(from, from[0], to).certain, false)
  assert.equal(matchEdition(from, { ...from[0], url: 'lost' }, [to[0]]).certain, false)
  assert.deepEqual(matchEdition(from, from[0], to, row => row !== to[0]).ranked, [1])
  assert.equal(matchEdition(from, from[0], to, () => false).index, -1)
  assert.equal(matchEdition(from, from[0], Array(20).fill(to[0])).ranked.length, 6)
})

test('手选支持跨卷精确章号和中文数字，仍能搜索卷名或标题', () => {
  const rows = list(volume('卷一 海岛'), '第十二章 归来', '第112章 春天', '第二卷 第12章 晨雾')
  const volumes = volumeNames(rows)
  const filter = chapterFilter(rows, rows.map((row, i) => volumes[i] + ' · ' + row.name))
  assert.deepEqual(filter('１２'), [1, 3])
  assert.deepEqual(filter('第十二章'), [1, 3])
  assert.deepEqual(filter('海岛'), [1, 2, 3])
  assert.deepEqual(filter('春天'), [2])
})
