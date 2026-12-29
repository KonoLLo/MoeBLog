import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { loadModule } from './load-module.mjs'

const { useSearchPages, PAGE_SIZE, RequestScope, useBookSearch, useComicSearch, createRenderer, ref } =
  await loadModule('./tests/fixtures/search-pages.ts')

test('逐源追加，慢源不阻塞首批。重试只补失败源，保留成功项与翻页缓存', async () => {
  const pool = useSearchPages(String, ref('results'))
  const { signal } = new AbortController()
  const slow = Promise.withResolvers()
  const calls = []
  const first = Array.from({ length: PAGE_SIZE }, (_, i) => i)
  const targets = [
    { id: 1, name: '慢', load(n) { calls.push([1, n]); return slow.promise } },
    { id: 2, name: '快', async load(n) { calls.push([2, n]); return { items: first, more: false } } },
    { id: 3, name: '断线', async load(n) { calls.push([3, n]); throw Error('403 https://example.org') } },
    { id: 4, name: '无匹配', async load(n) { calls.push([4, n]); return { items: [], more: false } } },
  ]
  const reading = pool.read(1, signal, targets, 'new')
  await setImmediate()
  assert.deepEqual(pool.results.value, first)
  assert.deepEqual(pool.searchIssues.value, ['断线 · 源站限制访问'])
  assert.deepEqual(pool.progress.value, { round: 1, total: 4, completed: 3, retry: false })
  slow.resolve({ items: [0, '慢'], more: false })
  await reading
  assert.equal(pool.progress.value.completed, 4)
  assert.equal(pool.searchHasNext.value, true)
  targets[2].load = async n => { calls.push([3, n]); return { items: ['重试', '重试'], more: false } }
  await pool.read(1, signal, targets, 'retry')
  assert.deepEqual(pool.results.value, first)
  assert.deepEqual(pool.searchIssues.value, [])
  assert.deepEqual(pool.progress.value, { round: 1, total: 1, completed: 1, retry: true })
  await pool.read(2, signal, targets, 'page')
  assert.deepEqual(pool.results.value, ['慢', '重试'])
  assert.equal(pool.searchHasNext.value, false)
  await pool.read(1, signal, targets, 'page')
  assert.deepEqual(pool.results.value, first)
  assert.deepEqual(calls, [[1, 1], [2, 1], [3, 1], [4, 1], [3, 1]])
})

for (const immediate of [false, true]) {
  test('进入详情后保留整批，只在手动补页时继续请求，' + (immediate ? '立即返回' : '慢源完成后返回'), async () => {
    const stage = ref('results')
    const pool = useSearchPages(String, stage)
    const { signal } = new AbortController()
    const slow = Promise.withResolvers()
    const calls = []
    const targets = ['快', '慢'].map((name, id) => ({
      name, id, async load(n) {
        calls.push(name + n)
        if (name === '慢' && n === 1) await slow.promise
        return { items: [name + n], more: n === 1 }
      },
    }))
    const task = pool.read(1, signal, targets, 'new')
    await setImmediate()
    assert.deepEqual(pool.results.value, ['快1'])
    stage.value = 'detail'
    if (immediate) stage.value = 'results'
    slow.resolve()
    await task
    stage.value = 'results'
    assert.deepEqual(pool.results.value, ['快1', '慢1'])
    assert.deepEqual(calls, ['快1', '慢1'])
    assert.equal(pool.canFillPage.value, true)
    await pool.read(1, signal, targets, 'page')
    assert.deepEqual(calls, ['快1', '慢1', '快2', '慢2'])
    assert.deepEqual(pool.results.value, calls)
    assert.equal(pool.canFillPage.value, false)
  })
}

test('单源内部取消后暂停在失败页，其余源继续补齐，重试不连带多取下一页', async () => {
  const pool = useSearchPages(String, ref('results'))
  const { signal } = new AbortController()
  const calls = []
  const targets = [
    { id: 1, name: '甲', async load(n) {
      calls.push(n)
      if (calls.length === 2) throw new DOMException('内部取消', 'AbortError')
      return { items: ['甲' + n], more: n < 3 }
    } },
    { id: 2, name: '乙', async load(n) { return { items: ['乙' + n], more: n < 3 } } },
  ]
  await pool.read(1, signal, targets, 'new')
  assert.deepEqual(calls, [1, 2])
  assert.deepEqual(pool.searchIssues.value, ['甲 · 加载失败'])
  assert.deepEqual(pool.results.value, ['甲1', '乙1', '乙2', '乙3'])
  await pool.read(1, signal, targets, 'retry')
  assert.deepEqual(calls, [1, 2, 2])
  assert.deepEqual(pool.results.value, ['甲1', '乙1', '乙2', '乙3', '甲2'])
  assert.deepEqual(pool.searchIssues.value, [])
  assert.equal(pool.canFillPage.value, true)
  await pool.read(2, signal, targets, 'page')
  assert.deepEqual(calls, [1, 2, 2, 3])
  assert.deepEqual(pool.results.value, ['甲1', '乙1', '乙2', '乙3', '甲2', '甲3'])
  assert.equal(pool.searchHasNext.value, false)
})

test('搜索取消后忽略迟到响应与失败，不再启动排队的源', async () => {
  const pool = useSearchPages(String, ref('results'))
  const scope = new RequestScope()
  const pending = Promise.withResolvers()
  const calls = []
  const targets = Array.from({ length: 9 }, (_, id) => ({
    id, name: String(id), async load() {
      calls.push(id)
      await pending.promise
      if (id % 2) throw Error('网络错误')
      return { items: ['旧'], more: false }
    },
  }))
  const old = pool.read(1, scope.next(), targets, 'new')
  pool.reset()
  await pool.read(1, scope.next(), [
    { id: 1, name: '新', async load() { return { items: ['新'], more: false } } },
  ], 'new')
  pending.resolve()
  await assert.rejects(old, { name: 'AbortError' })
  assert.equal(calls.length, 6)
  assert.deepEqual(pool.results.value, ['新'])
  assert.deepEqual(pool.searchIssues.value, [])
  assert.deepEqual(pool.progress.value, { round: 1, total: 1, completed: 1, retry: false })
})

test('小说重试重新核对书源分级，禁止向新变为特殊的源或其他普通源发起搜索', async t => {
  globalThis.window = { scrollTo() {} }
  t.after(() => { delete globalThis.window })
  let special = false
  const paths = []
  t.mock.method(globalThis, 'fetch', async path => {
    paths.push(path)
    return Response.json({ sources: [{ id: 1, is_special: special }, { id: 2 }, { id: 3, is_special: true }] })
  })
  const nav = { stage: { value: 'home' }, searchScope: new RequestScope(), err: {} }
  const query = useBookSearch(nav, {
    sources: { value: [1, 2, 3].map(sourceId => ({ sourceId, searchUrl: 'invalid://test' })) },
    srcIndex: { value: 0 }, levels: {}, sourceName: String,
  }, { resetCategory() {} })
  query.q.value = '夜航'
  await query.search()
  assert.deepEqual(query.searchIssues.value, ['0 · 规则异常'])
  special = true
  await query.retryFailed()
  assert.deepEqual(paths, ['/api/read/source-levels', '/api/read/source-levels'])
  assert.match(query.searchNotice.value, /重新搜索/)
  assert.equal(query.progress.value, null)
  query.clearResults()
  assert.deepEqual(query.searchIssues.value, [])
})

test('漫画首批可用，详情错误独立保留，重试复用筛选和关键词且不访问特殊源', async t => {
  const calls = []
  const pending = Promise.withResolvers()
  globalThis.window = { scrollTo() {}, setTimeout, clearTimeout }
  globalThis.Worker = class {
    async postMessage({ id, sourceKey, args }) {
      calls.push([sourceKey, args])
      if (sourceKey === '慢' && calls.length === 2) {
        await pending.promise
        this.onmessage({ data: { id, ok: false, error: 'timeout' } })
      } else {
        const result = { comics: [{ id: '1', title: sourceKey }], maxPage: 1 }
        this.onmessage({ data: { id, ok: true, result } })
      }
    }
  }
  t.after(() => { delete globalThis.window; delete globalThis.Worker })
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ sources: [{ id: 1 }, { id: 2 }, { id: 3, is_special: true }, { id: 4 }] }))
  const nav = { stage: ref('home'), err: ref('') }
  const registry = {
    sources: ref(['快', '慢', '特殊', '仅浏览'].map(key => ({ key, canSearch: key !== '仅浏览' }))), srcKey: ref('仅浏览'),
    levels: ref(new Map()), sourceIds: new Map([['快', 1], ['慢', 2], ['特殊', 3], ['仅浏览', 4]]),
    sourceName: String, searchDefaults: new Map([['慢', ['连载']]]), waitForSources: async () => {},
  }
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
  let query
  const app = renderer.createApp({ setup() {
    query = useComicSearch(nav, registry)
    return () => null
  } })
  app.mount({})
  t.after(() => app.unmount())
  query.q.value = '夜航'
  const task = query.search()
  await setImmediate()
  assert.equal(query.searching.value, true)
  assert.deepEqual(query.searchSourceKeys.value, ['快'])
  assert.equal(query.progress.value.completed, 1)
  nav.stage.value = 'detail'
  nav.err.value = '详情加载失败'
  pending.resolve()
  await task
  assert.equal(nav.err.value, '详情加载失败')
  assert.deepEqual(query.searchIssues.value, ['慢 · 请求超时'])
  nav.stage.value = 'results'
  query.resultSrcFilter.value = '快'
  await query.retryFailed()
  assert.deepEqual(query.searchSourceKeys.value, ['快', '慢'])
  assert.deepEqual(query.resultItems.value.map(item => item.title), ['快'])
  assert.equal(query.searchHasNext.value, false)
  assert.deepEqual(query.searchIssues.value, [])
  assert.deepEqual(calls, [['快', ['夜航', [], 1]], ['慢', ['夜航', ['连载'], 1]], ['慢', ['夜航', ['连载'], 1]]])
})
