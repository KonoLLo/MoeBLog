import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { loadModule } from './load-module.mjs'

const { useBookSearch, useComicSearch, createRenderer, ref, PAGE_SIZE } =
  await loadModule('./tests/fixtures/search-pages.ts')

test('小说按标题、作者、媒体类型聚合，保留原始对象与同源同名条目', () => {
  const query = useBookSearch({ stage: ref('home') }, {}, {})
  const book = (srcIndex, url, name = '夜航', author = '甲') => ({ srcIndex, url, name, author })
  query.results.value = [
    book(0, 'a'), book(1, 'b', ' 《夜航》 ', '作者：甲'), book(2, 'c', '夜航', '乙'),
    { ...book(3, 'd'), mediaKind: 'image' }, book(4, 'e', '夜航', ''),
    book(0, 'x', '同名'), book(0, 'y', '同名'), book(1, 'z', '同名'),
    book(0, 'f', 'Alpha  I'), book(1, 'g', 'ＡＬＰＨＡ i'), book(2, 'h', 'Alpha II'),
  ]
  const urls = () => query.resultItems.value.map(item => item.url)
  assert.deepEqual(urls(), ['a', 'c', 'd', 'e', 'x', 'y', 'z', 'f', 'h'])
  assert.equal(query.resultItems.value[0], query.results.value[0])
  assert.deepEqual(query.resultGroups.value[0].versions.map(b => [b.srcIndex, b.url]), [[0, 'a'], [1, 'b']])
  query.resultSrcFilter.value = 1
  assert.deepEqual(urls(), ['b', 'z', 'g'])
  assert.ok(query.resultGroups.value.every(row => row.versions.length === 1))
  query.resultSrcFilter.value = -1
  query.grouped.value = false
  assert.deepEqual(query.resultItems.value, query.results.value)
  query.grouped.value = true
  const names = query.resultItems.value.map(b => b.name)
  query.resultSort.value = 'name'
  assert.deepEqual(query.resultItems.value.map(b => b.name), names.sort((a, b) => a.localeCompare(b, 'zh')))
  assert.equal(query.results.value[0].url, 'a')
})

function comicQuery(t) {
  const keys = ['快', '慢', '断线']
  const registry = {
    sources: ref(keys.map(key => ({ key }))), srcKey: ref(''), levels: ref(new Map()),
    sourceIds: new Map(keys.map((key, i) => [key, i + 1])), sourceName: String,
    searchDefaults: new Map(), waitForSources: async () => {},
  }
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
  let query
  const app = renderer.createApp({ setup() {
    query = useComicSearch({ stage: ref('home'), err: ref('') }, registry)
    return () => null
  } })
  app.mount({})
  t.after(() => app.unmount())
  return query
}

test('漫画同名时检查署名、副标题和作者标签，不使用空标题或源内 ID 合并', t => {
  const query = comicQuery(t)
  query.results.value = [
    { sourceKey: 'a', id: '1', title: '夜航', tags: new Map([['作者', ['甲']]]) },
    { sourceKey: 'b', id: '1', title: '夜航', tags: { authors: ['乙'] } },
    { sourceKey: 'c', id: '1', title: '夜航', subTitle: '作者：甲' },
    { sourceKey: 'd', id: '1', title: '夜航', subTitle: '丙' },
    { sourceKey: 'e', id: '1', title: '夜航', author: '丁' },
    { sourceKey: 'f', id: '1', title: '' }, { sourceKey: 'g', id: '1', title: '' },
    { sourceKey: 'h', id: '1', title: '夜航', tags: ['作者：乙'] },
  ]
  assert.deepEqual(query.resultGroups.value.map(g => g.versions.map(v => v.sourceKey)),
    [['a', 'c'], ['b', 'h'], ['d'], ['e'], ['f'], ['g']])
})

test('慢源和重试溢出更新已显示菜单，聚合后不足一页也不提前请求下一页', async t => {
  const query = comicQuery(t)
  const calls = []
  const slow = Promise.withResolvers()
  let fail = true
  globalThis.window = { scrollTo() {}, setTimeout, clearTimeout }
  globalThis.Worker = class {
    async postMessage({ id, sourceKey, args: [, , page] }) {
      calls.push([sourceKey, page])
      if (sourceKey === '慢') await slow.promise
      if (sourceKey === '断线' && fail) {
        this.onmessage({ data: { id, ok: false, error: 'timeout' } })
        return
      }
      const length = page === 1 && sourceKey !== '断线' ? PAGE_SIZE / 2 : 1
      const comics = Array.from({ length }, (_, i) => ({ id: sourceKey + page + i, title: page + '-' + i }))
      const result = { comics: [...comics, comics[0]], maxPage: sourceKey === '断线' ? 1 : 2 }
      this.onmessage({ data: { id, ok: true, result } })
    }
  }
  t.after(() => { delete globalThis.window; delete globalThis.Worker })
  t.mock.method(globalThis, 'fetch', async () => Response.json({ sources: [{ id: 1 }, { id: 2 }, { id: 3 }] }))
  query.q.value = '夜航'
  const task = query.search()
  await setImmediate()
  const first = query.resultItems.value[0]
  const versions = () => query.resultGroups.value[0].versions.map(v => v.id)
  assert.deepEqual(versions(), ['快10'])
  slow.resolve()
  await task
  assert.equal(query.resultItems.value[0], first)
  assert.deepEqual(versions(), ['快10', '慢10'])
  assert.equal(query.resultItems.value.length, PAGE_SIZE / 2)
  assert.equal(query.results.value.length, PAGE_SIZE)
  assert.equal(query.canFillPage.value, false)
  assert.equal(query.searchHasNext.value, true)
  fail = false
  await query.retryFailed()
  assert.deepEqual(versions(), ['快10', '慢10', '断线10'])
  assert.equal(query.resultItems.value[0], first)
  query.resultSrcFilter.value = '慢'
  assert.deepEqual(versions(), ['慢10'])
  query.resultSrcFilter.value = ''
  query.grouped.value = false
  assert.equal(query.resultItems.value.length, PAGE_SIZE)
  query.grouped.value = true
  assert.deepEqual(calls, [['快', 1], ['慢', 1], ['断线', 1], ['断线', 1]])
  await query.search(2, false, 'page')
  assert.equal(query.searchPage.value, 2)
  assert.deepEqual(query.resultItems.value.map(c => c.id), ['断线10', '快20'])
  assert.deepEqual(versions(), ['快10', '慢10', '断线10'])
  await query.search(1, false, 'page')
  assert.equal(query.resultItems.value[0], first)
  assert.deepEqual(calls.slice(4), [['快', 2], ['慢', 2]])
  query.clearResults()
  assert.deepEqual(query.namedResults('1-0'), [])
  assert.equal(query.resultGroups.value.length, 0)
})
