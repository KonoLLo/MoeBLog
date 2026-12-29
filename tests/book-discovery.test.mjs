import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { loadModule } from './load-module.mjs'

const { ref, nextTick, effectScope, RequestScope, useBookDiscovery, useBookSources, useBookCategories, hasSearchPagination } =
  await loadModule('./tests/fixtures/book-discovery.ts')

function source(id, paths = ['更新']) {
  const bookSourceUrl = 'https://books-' + id + '.example/'
  return {
    sourceId: id, bookSourceUrl, bookSourceName: '来源' + id,
    exploreUrl: JSON.stringify(paths.map((title, i) => ({ title, url: bookSourceUrl + i + '/{{page}}' }))),
    ruleExplore: { bookList: '$.rows', name: '$.title', bookUrl: '$.url' },
  }
}

test('无分页的小说源只搜一次，保留动态地址、POST 正文及发现地址的分页', () => {
  assert.equal(hasSearchPagination({ searchUrl: '/search?q={{key}}' }), false)
  assert.equal(hasSearchPagination({ searchUrl: '/search,{"method":"POST","body":"q={{key}}&p={{page}}"}' }), true)
  assert.equal(hasSearchPagination({ ruleSearch: { url: '@js:baseUrl + page' } }), true)
  assert.equal(hasSearchPagination({ ruleExplore: { url: '/search/{{key}}/{{ page }}' } }), true)
  assert.equal(hasSearchPagination({ ruleSearch: { url: '/q/{{key}}' }, searchUrl: '/q/{{page}}' }), false)
})

function list(...titles) {
  return Response.json({ rows: titles.map(title => ({ title, url: '/' + title })) })
}

function setup(t, sources, handler) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === '/api/read/sign') return Response.json({ key: 'test', ttl: 3600 })
    if (!url.startsWith('/proxy/fetch?')) throw new Error('unexpected ' + url)
    const target = new URL(new URL(url, 'https://local.test').searchParams.get('u'))
    calls.push(target.hostname + target.pathname)
    return handler(target, init)
  })
  const scope = effectScope()
  const nav = {
    stage: ref('home'), err: ref(''), searchScope: new RequestScope(),
    bootScope: new RequestScope(), pickScope: new RequestScope(), categoryScope: new RequestScope(),
  }
  t.after(() => {
    scope.stop()
    nav.pickScope.abort()
    nav.categoryScope.abort()
  })
  return scope.run(() => {
    const registry = useBookSources()
    registry.sources.value = sources
    const catalog = useBookCategories(nav, registry)
    const home = useBookDiscovery(nav, registry, catalog, { invalidateSearch() {} })
    return { calls, nav, registry, catalog, home }
  })
}

async function until(check) {
  for (let i = 0; i < 200; i++) {
    await nextTick()
    if (check()) return
    await wait(5)
  }
  assert.fail('timed out waiting for view update')
}

test('小说切源先显示分类，切回命中预览，快速选择不向中间源发请求', async t => {
  const slow = Promise.withResolvers()
  const { calls, registry, home, catalog } = setup(t, [source(10), source(11), source(12)], url =>
    url.hostname === 'books-10.example' ? slow.promise : list('第二本'))
  registry.srcIndex.value = 0
  await until(() => calls.length === 1)
  assert.equal(catalog.categories.value[0].name, '更新')
  assert.equal(home.sections.value.length, 0)
  slow.resolve(list('第一本'))
  await until(() => !home.loadingSections.value)
  assert.equal(home.sections.value[0]?.items[0].name, '第一本')
  registry.srcIndex.value = 2
  await nextTick()
  registry.srcIndex.value = 1
  await until(() => !home.loadingSections.value)
  assert.equal(home.sections.value[0].items[0].name, '第二本')
  registry.srcIndex.value = 0
  await nextTick()
  assert.equal(home.sections.value[0].items[0].name, '第一本')
  assert.deepEqual(calls, ['books-10.example/0/1', 'books-11.example/0/1'])
})

test('搜索时终止未完成的精选，旧响应不覆盖界面，返回后按需恢复', async t => {
  const slow = Promise.withResolvers()
  let first
  const { nav, registry, home, calls } = setup(t, [source(13)], (url, init) => {
    if (first) return list('恢复')
    first = init.signal
    return slow.promise
  })
  registry.srcIndex.value = 0
  await until(() => first)
  nav.stage.value = 'results'
  await nextTick()
  assert.equal(first.aborted, true)
  slow.resolve(list('过时'))
  await wait(15)
  assert.equal(home.sections.value.length, 0)
  nav.stage.value = 'home'
  await until(() => home.sections.value.length)
  assert.equal(home.sections.value[0].items[0].name, '恢复')
  assert.equal(calls.length, 2)
})

function mockScroll(t) {
  const oldWindow = globalThis.window
  globalThis.window = { scrollTo() {} }
  t.after(() => { if (oldWindow) globalThis.window = oldWindow; else delete globalThis.window })
}

function staticSource(id, titles = ['更新']) {
  const src = source(id, titles)
  src.exploreUrl = src.exploreUrl.replaceAll('/{{page}}', '')
  return src
}

test('分类换源立即清空列表，慢源不能覆盖新源，返回精选再补其余栏目', async t => {
  mockScroll(t)
  const slow = Promise.withResolvers()
  let pending
  const sources = [staticSource(51), staticSource(52), staticSource(53, ['排行', '最近更新']), staticSource(54)]
  const { nav, registry, catalog, home, calls } = setup(t, sources, (url, init) => {
    if (url.hostname === 'books-52.example') {
      pending = init.signal
      return slow.promise
    }
    return list(url.hostname + url.pathname)
  })
  registry.srcIndex.value = 0
  await until(() => home.sections.value.length && !home.loadingSections.value)
  home.openBrowse()
  await until(() => catalog.catItems.value.length)
  catalog.browseSort.value = 'name'
  registry.srcIndex.value = 1
  await nextTick()
  assert.equal(nav.stage.value, 'browse')
  assert.deepEqual(catalog.catItems.value, [])
  assert.equal(catalog.activeCategory.value, null)
  assert.equal(catalog.browseSort.value, 'default')
  await until(() => pending)
  registry.srcIndex.value = 3
  await nextTick()
  registry.srcIndex.value = 2
  await until(() => catalog.activeCategory.value?.srcIndex === 2 && !catalog.loadingCat.value)
  assert.equal(pending.aborted, true)
  slow.resolve(list('迟到的旧数据'))
  await wait(15)
  assert.equal(catalog.catPage.value, 1)
  assert.equal(catalog.activeCategory.value.name, '最近更新')
  assert.deepEqual(catalog.catItems.value.map(x => x.name), ['books-53.example/1'])
  assert.deepEqual(calls, ['books-51.example/0', 'books-52.example/0', 'books-53.example/1'])
  nav.stage.value = 'home'
  await until(() => home.sections.value.length === 2)
  assert.ok(home.sections.value.every(row => row.srcIndex === 2))
  assert.equal(calls.at(-1), 'books-53.example/0')
})

test('查看全部换到无分类的源会提示，再切回有缓存的源仍可浏览', async t => {
  mockScroll(t)
  const { nav, registry, catalog, home, calls } = setup(t,
    [staticSource(55), { ...staticSource(56), enabledExplore: false }], () => list('原列表'))
  registry.srcIndex.value = 0
  await until(() => home.sections.value.length && !home.loadingSections.value)
  home.onMore(home.sections.value[0])
  await until(() => catalog.catItems.value.length)
  registry.srcIndex.value = 1
  await nextTick()
  assert.equal(nav.stage.value, 'section')
  assert.match(home.sectionsErr.value, /未启用或未配置/)
  assert.equal(catalog.catItems.value.length, 0)
  assert.equal(catalog.categories.value.length, 0)
  registry.srcIndex.value = 0
  await until(() => catalog.catItems.value.length)
  assert.equal(catalog.activeCategory.value.srcIndex, 0)
  assert.equal(home.sectionsErr.value, '')
  assert.equal(calls.length, 1)
})

test('小说分类补页失败保留已到达的条目，手动重试只补失败页', async t => {
  let failed = false
  const { calls, catalog, registry } = setup(t, [source(20)], (url, init) => {
    if (url.pathname.endsWith('/1')) return list('甲')
    if (!failed) {
      failed = true
      return new Response('', { status: 503 })
    }
    if (url.pathname.endsWith('/2')) {
      assert.equal(init.headers['x-moe-nocache'], '1')
      return list('乙')
    }
    return list()
  })
  registry.selectSource(0)
  mockScroll(t)
  catalog.openCategory({ name: '更新', srcIndex: 0, url: 'https://books-20.example/0/{{page}}', key: '0-0' })
  await until(() => !catalog.loadingCat.value)
  assert.ok(catalog.categoryMessage.value)
  assert.deepEqual(catalog.catItems.value.map(x => x.name), ['甲'])
  catalog.retryCategory()
  await until(() => !catalog.loadingCat.value)
  assert.deepEqual(catalog.catItems.value.map(x => x.name), ['甲', '乙'])
  assert.equal(catalog.categoryMessage.value, '')
  assert.deepEqual(calls.map(x => x.split('/').at(-1)), ['1', '2', '2', '3'])
})

test('小说源限流后不再自动补试其他精选，重试不重载源配置', async t => {
  let limited = true
  const { registry, calls, home } = setup(t, [source(30, ['更新','热门','排行','新书','人气'])], url =>
    limited ? new Response('', { status: 429 }) : list('内容' + url.pathname))
  registry.srcIndex.value = 0
  await until(() => !home.loadingSections.value && calls.length)
  assert.equal(calls.length, 2)
  assert.match(home.sectionsErr.value, /请求受限/)
  limited = false
  home.retryHome()
  await until(() => !home.loadingSections.value)
  assert.equal(calls.length, 4)
  assert.equal(home.sections.value.length, 2)
})

test('补封面只为接近视口的书取详情，切换来源后取消等待', async t => {
  const observed = new Set()
  let notify
  const previous = globalThis.IntersectionObserver
  globalThis.IntersectionObserver = class {
    constructor(onChange) { notify = onChange }
    observe(el) { observed.add(el) }
    unobserve(el) { observed.delete(el) }
    disconnect() { observed.clear() }
  }
  t.after(() => {
    if (previous) globalThis.IntersectionObserver = previous
    else delete globalThis.IntersectionObserver
  })
  const src = { ...source(40), ruleBookInfo: { coverUrl: '$.cover' } }
  const { registry, calls } = setup(t, [src], () => Response.json({ cover: 'https://books-40.example/first.png' }))
  const items = [1, 2].map(n => ({ srcIndex: 0, url: src.bookSourceUrl + n }))
  const nodes = [{}, {}]
  items.forEach((value, i) => registry.coverCard.mounted(nodes[i], { value }))
  const controller = new AbortController()
  await registry.fillMissingCovers(items, controller.signal)
  assert.equal(observed.size, 2)
  assert.equal(calls.length, 0)
  notify([{ target: nodes[0], isIntersecting: true }])
  await until(() => items[0].cover)
  assert.equal(observed.size, 1)
  controller.abort()
  assert.equal(observed.size, 0)
  assert.deepEqual(calls, ['books-40.example/1'])
})
