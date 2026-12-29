import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { loadModule } from './load-module.mjs'

const { createRenderer, ref, useComicDiscovery, useComicNavigation, cacheClear } =
  await loadModule('./tests/fixtures/comic-discovery.ts')

// 模拟 Worker 边界，保留真实的消息取消、会话缓存、并发合并和 Vue 生命周期。
let receive
class Worker {
  postMessage(message) {
    receive(message, data => this.onmessage({ data: { id: message.id, ...data } }))
  }
}
const feed = id => ({ comics: [{ id, title: id }], maxPage: 1 })
const category = label => ({ title: '', parts: [{ name: '分类', items: [{ label, category: label, param: null }] }] })

async function mount(t, key, handler, keys = [key], waitForSources = async () => {}) {
  cacheClear()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls = []
  receive = (msg, reply) => {
    calls.push(msg)
    if (msg.cmd === 'cancel') return
    Promise.resolve().then(() => handler(msg)).then(
      result => reply({ ok: true, result }),
      error => reply({ ok: false, error: String(error) }),
    )
  }
  for (const [name, value] of Object.entries({
    window: { setTimeout, clearTimeout, scrollTo() {} }, Worker,
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name])
  }
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
  const nav = useComicNavigation()
  const registry = {
    sources: ref(keys.map(key => ({ key, name: key }))), srcKey: ref(key),
    bootScope: { signal: new AbortController().signal }, booting: ref(false), boot: async () => {},
    waitForSources, sourceIds: new Map(), levels: ref(new Map()), sourceLoginHints: new Map(),
  }
  let model
  const app = renderer.createApp({
    setup() {
      model = useComicDiscovery(nav, registry, { resetPublicSearch() {}, cancelSearch() {}, q: ref('') })
      return () => null
    },
  })
  app.mount({})
  t.after(() => app.unmount())
  await flush()
  return { model, calls, nav, registry }
}

test('分类先可用，探索按原下标补齐，同名分区独立跳转，失败页不自动重取', async t => {
  const slow = Promise.withResolvers()
  const { model, calls } = await mount(t, 'A', ({ method, args }) => {
    if (method === '__categoryParts') return category('最新更新')
    if (method === '__categoryOptions') return [{ label: '状态', choices: [], value: '连载' }]
    if (method === '__categoryComics') return feed('初始')
    if (method === '__explorePages') return [
      { index: 0, type: 'multiPartPage', title: '推荐' },
      { index: 1, type: 'singlePageWithMultiPart', title: '其他' },
    ]
    if (args[0] === 0) return slow.promise
    throw Error('浏览器验证')
  })
  assert.equal(model.catParts.value[0].name, '分类')
  assert.equal(model.sections.value[0].items[0].id, '初始')
  assert.ok(calls.findIndex(c => c.method === '__categoryComics') < calls.findIndex(c => c.method === '__loadExplore'))
  model.openBrowseCat()
  await flush()
  const selected = model.curCat.value
  assert.equal(model.catFilters.value[0].value, '连载')
  assert.equal(calls.filter(c => c.method === '__categoryComics').length, 1)
  assert.equal(calls.filter(c => c.method === '__categoryOptions').length, 1)
  slow.resolve({ parts: [
    {}, { title: '同名', ...feed('一'), viewMore: 'category:少年@1' },
    { title: '同名', ...feed('二') },
  ], maxPage: 1 })
  await flush()
  const [first, second, last] = model.catParts.value
  assert.deepEqual(first.items.map(x => x.partIndex), [1, 2])
  assert.deepEqual(first.items[0].moreTarget, { category: '少年', param: '1' })
  assert.equal(second.items[0].label, '其他')
  assert.equal(last.items[0], selected)
  assert.equal(model.curCat.value, selected)
  assert.equal(model.homeErr.value, '')
  await model.loadCategory(first.items[1])
  assert.deepEqual(model.catItems.value.map(x => x.id), ['二'])
  assert.deepEqual(calls.filter(c => c.method === '__loadExplore').map(c => c.args), [[0, 1], [1, 1]])
})

test('更新探索优先于普通分类排队，同页分区复用原响应，混合页保留整页入口', async t => {
  const { model, calls } = await mount(t, 'A', ({ method, args }) => {
    if (method === '__categoryParts') return category('冒险')
    if (method === '__categoryOptions') return []
    if (method === '__categoryComics') return feed('分类')
    if (method === '__explorePages') return [
      { index: 0, type: 'singlePageWithMultiPart', title: '更新' },
      { index: 1, type: 'mixed', title: '混合' },
    ]
    if (args[0] === 0) return { parts: [{ title: '日榜', ...feed('榜') }], maxPage: 1 }
    return { parts: [{ title: '混合栏', ...feed('一') }, { title: '另一栏', ...feed('二') }], maxPage: 1 }
  })
  const requests = calls.filter(c => c.method === '__loadExplore')
  assert.deepEqual(requests.map(c => c.args), [[0, 1], [1, 1]])
  assert.equal(model.sections.value.length, 2)
  const mixed = model.catParts.value[1].items[0]
  assert.equal(mixed.partIndex, undefined)
  await model.loadCategory(mixed)
  assert.deepEqual(model.catItems.value.map(c => c.id), ['一', '二'])
  assert.equal(calls.filter(c => c.method === '__loadExplore').length, 2)
})

test('全部源在其他源仍初始化或目录迟到时显示可用结果，迟到的源不改当前选择', async t => {
  const ready = Promise.withResolvers()
  const slow = Promise.withResolvers()
  const { model, registry, calls } = await mount(t, '', ({ sourceKey, method }) => {
    if (method === '__categoryParts') return sourceKey === 'B' ? slow.promise : { parts: [] }
    if (method === '__explorePages') return [{ index: 0, type: 'page', title: '最新更新' }]
    return feed(sourceKey)
  }, ['A'], () => ready.promise)
  assert.equal(model.sections.value[0].src.key, 'A')
  assert.equal(model.loadingHome.value, false)
  registry.sources.value = ['B', 'A', 'C'].map(key => ({ key, name: key }))
  ready.resolve()
  await flush()
  assert.deepEqual(model.sections.value.map(row => row.src.key), ['A', 'C'])
  slow.resolve({ parts: [] })
  await flush()
  assert.deepEqual(model.catCatalog.value.map(x => x.src.key), ['B', 'A', 'C'])
  assert.equal(model.catSource.value.key, 'A')
  assert.equal(calls.filter(c => c.method === '__loadExplore').length, 2)
})

test('连续切源合并，取消过期请求，切回复用已加载结果，提交搜索后暂停并在返回时恢复', async t => {
  const slow = Promise.withResolvers()
  const { model, registry, calls, nav } = await mount(t, 'A', ({ sourceKey, method }) => {
    if (method === '__categoryParts') return { parts: [] }
    if (method === '__explorePages') return [{ index: 0, type: 'page', title: '推荐' }]
    if (sourceKey === 'B') return slow.promise
    return feed(sourceKey)
  }, ['A', 'B', 'C'])
  const select = key => { registry.srcKey.value = key }
  select('C')
  select('B')
  t.mock.timers.tick(100)
  await flush()
  assert.equal(calls.some(c => c.sourceKey === 'C'), false)
  const pending = calls.find(c => c.sourceKey === 'B' && c.method === '__loadExplore')
  select('A')
  assert.equal(model.sections.value[0].src.key, 'A')
  assert.ok(calls.some(c => c.cmd === 'cancel' && c.targetId === pending.id))
  slow.resolve(feed('过期'))
  await flush()
  assert.equal(model.sections.value[0].items[0].id, 'A')
  assert.equal(calls.filter(c => c.sourceKey === 'A').length, 3)
  select('C')
  nav.stage.value = 'results'
  t.mock.timers.tick(100)
  await flush()
  assert.equal(calls.some(c => c.sourceKey === 'C'), false)
  nav.stage.value = 'home'
  await flush()
  assert.equal(model.sections.value[0].src.key, 'C')
})

test('分区仍在加载时切回立即显示已成功的栏目，配置更新后丢弃旧结果', async t => {
  const slow = Promise.withResolvers()
  const { model, registry } = await mount(t, 'A', ({ method, args }) => {
    if (method === '__categoryParts') return { parts: [] }
    if (method === '__explorePages') return [
      { index: 0, type: 'page', title: '更新' },
      { index: 1, type: 'multiPartPage', title: '分区' },
    ]
    return args[0] === 0 ? feed('已返回') : slow.promise
  }, ['A', 'B'])
  registry.srcKey.value = 'B'
  registry.srcKey.value = 'A'
  assert.equal(model.sections.value[0].items[0].id, '已返回')
  registry.srcKey.value = 'B'
  registry.bootScope.signal = new AbortController().signal
  registry.srcKey.value = 'A'
  assert.equal(model.sections.value.length, 0)
  assert.equal(model.catCatalog.value.length, 0)
  slow.resolve(feed('过期'))
  await flush()
  assert.equal(model.sections.value.length, 0)
})

test('默认筛选复用预览，筛选失败后仅重试当前参数，切源自动打开新源的默认分类', async t => {
  let failed = false
  const { model, registry, calls, nav } = await mount(t, 'A', ({ method, args, sourceKey }) => {
    if (method === '__categoryParts') return category(sourceKey + '全部')
    if (method === '__explorePages') return []
    if (method === '__categoryOptions') return [{ label: '状态', choices: [], value: '连载' }]
    const state = args[3][0]
    if (state === '完结' && !failed) {
      failed = true
      throw Error('网络异常')
    }
    return feed(state)
  }, ['A', 'B'])
  model.openBrowseCat()
  await flush()
  model.catFilters.value[0].value = '完结'
  await model.loadCategory(model.curCat.value, 1, { retainFilters: true })
  assert.ok(model.catError.value)
  await model.retryCategory()
  assert.equal(model.catItems.value[0].id, '完结')
  assert.equal(model.catError.value, '')
  assert.equal(calls.filter(c => c.method === '__categoryOptions').length, 1)
  assert.deepEqual(calls.filter(c => c.method === '__categoryComics').map(c => c.args[3][0]), ['连载', '完结', '完结'])
  model.browseSort.value = 'name'
  registry.srcKey.value = 'B'
  assert.equal(model.catFilters.value.length, 0)
  assert.equal(model.catItems.value.length, 0)
  assert.equal(model.loadingCat.value, true)
  t.mock.timers.tick(100)
  await flush()
  assert.equal(nav.stage.value, 'browse')
  assert.equal(model.browseSort.value, 'default')
  assert.equal(model.curCat.value, model.catParts.value[0].items[0])
  assert.equal(model.curCat.value.label, 'B全部')
  assert.equal(model.catFilters.value[0].value, '连载')
  assert.equal(model.catItems.value[0].sourceKey, 'B')
  assert.equal(model.catPage.value, 1)
  assert.equal(model.loadingCat.value, false)
  assert.deepEqual(calls.filter(c => c.sourceKey === 'B' && c.method === '__categoryComics').map(c => c.args), [['B全部', null, 1, ['连载']]])
})

test('查看全部中切源合并请求，切回缓存分类取消旧源补页，提交搜索不会再打开分类', async t => {
  const late = Promise.withResolvers()
  const { model, registry, calls, nav } = await mount(t, 'A', ({ method, sourceKey, args }) => {
    if (method === '__categoryParts') return { parts: [] }
    if (method === '__explorePages') return [{ index: 0, type: 'page', title: sourceKey }]
    if (sourceKey === 'B') return args[1] === 1 ? { ...feed('B'), maxPage: 2 } : late.promise
    return feed(sourceKey)
  }, ['A', 'B', 'C'])
  model.onMore(model.sections.value[0])
  await flush()
  registry.srcKey.value = 'C'
  registry.srcKey.value = 'B'
  t.mock.timers.tick(100)
  await flush()
  assert.equal(model.catItems.value[0].id, 'B')
  assert.equal(nav.stage.value, 'section')
  const pending = calls.find(c => c.method === '__loadExplore' && c.args[1] === 2)
  registry.srcKey.value = 'A'
  assert.ok(calls.some(c => c.cmd === 'cancel' && c.targetId === pending.id))
  late.resolve(feed('迟到'))
  await flush()
  assert.deepEqual(model.catItems.value.map(c => c.id), ['A'])
  assert.equal(calls.filter(c => c.sourceKey === 'A' && c.method === '__loadExplore').length, 1)
  registry.srcKey.value = 'C'
  nav.stage.value = 'results'
  t.mock.timers.tick(100)
  await flush()
  assert.equal(calls.some(c => c.sourceKey === 'C'), false)
  assert.equal(nav.stage.value, 'results')
  nav.stage.value = 'home'
  await flush()
  assert.equal(nav.stage.value, 'home')
  assert.equal(model.sections.value[0].src.key, 'C')
  assert.equal(model.curCat.value, null)
})

test('全部书源优先显示已有结果，分类筛选内指定来源后同步搜索范围', async t => {
  const late = Promise.withResolvers()
  const { model, registry, calls, nav } = await mount(t, 'A', ({ method, sourceKey }) => {
    if (method === '__categoryParts') return { parts: [] }
    if (method === '__explorePages') return [{ index: 0, type: 'page', title: sourceKey }]
    return sourceKey === 'B' ? late.promise : feed(sourceKey)
  }, ['B', 'A'])
  model.openBrowseCat()
  await flush()
  registry.srcKey.value = ''
  t.mock.timers.tick(100)
  await flush()
  assert.equal(registry.srcKey.value, '')
  assert.equal(model.catSource.value.key, 'A')
  assert.equal(model.catItems.value[0].id, 'A')
  late.resolve(feed('B'))
  await flush()
  assert.equal(model.curCat.value.label, 'A')
  model.switchCatalog('B')
  assert.equal(registry.srcKey.value, 'B')
  t.mock.timers.tick(100)
  await flush()
  assert.equal(nav.stage.value, 'browse')
  assert.equal(model.catSource.value.key, 'B')
  assert.equal(model.catItems.value[0].id, 'B')
  assert.equal(calls.filter(c => c.method === '__loadExplore').length, 2)
})

test('切到无分类源显示空态，首个栏目失败时可在分类页重试，不自动重复请求', async t => {
  let failed = true
  const { model, registry, calls, nav } = await mount(t, 'A', ({ method, sourceKey }) => {
    if (method === '__categoryParts') return { parts: [] }
    if (method === '__explorePages') return sourceKey === 'B' ? [] : [{ index: 0, type: 'page', title: sourceKey }]
    if (sourceKey === 'C' && failed) throw Error('HTTP 429')
    return feed(sourceKey)
  }, ['A', 'B', 'C'])
  model.openBrowseCat()
  await flush()
  registry.srcKey.value = 'B'
  t.mock.timers.tick(100)
  await flush()
  assert.equal(model.loadingCat.value, false)
  assert.equal(model.catError.value, '')
  assert.match(model.browseEmpty.value, /暂无可浏览的分类/)
  registry.srcKey.value = 'C'
  t.mock.timers.tick(100)
  await flush()
  assert.ok(model.catError.value)
  assert.equal(model.curCat.value, null)
  assert.equal(calls.filter(c => c.sourceKey === 'C' && c.method === '__loadExplore').length, 1)
  failed = false
  await model.retryCategory()
  await flush()
  assert.equal(nav.stage.value, 'browse')
  assert.equal(model.catError.value, '')
  assert.equal(model.catItems.value[0].id, 'C')
  assert.equal(calls.filter(c => c.sourceKey === 'C' && c.method === '__loadExplore').length, 2)
})

test('漫画分类先显示已有结果，补页失败后仅重试失败的上游页', async t => {
  const slow = Promise.withResolvers()
  let second = 0
  const { model, calls } = await mount(t, 'A', ({ method, args }) => {
    if (method === '__categoryParts') return category('推荐')
    if (method === '__explorePages' || method === '__categoryOptions') return []
    if (args[2] === 1) return { ...feed('第一本'), maxPage: 2 }
    return ++second === 1 ? slow.promise : { ...feed('第二本'), maxPage: 2 }
  })
  model.openBrowseCat()
  await flush()
  assert.equal(model.loadingCat.value, true)
  assert.equal(model.catItems.value[0].id, '第一本')
  slow.reject(Error('网络异常'))
  await flush()
  assert.match(model.catError.value, /部分内容/)
  assert.equal(model.catItems.value[0].id, '第一本')
  await model.retryCategory()
  assert.deepEqual(model.catItems.value.map(item => item.id), ['第一本', '第二本'])
  assert.deepEqual(calls.filter(c => c.method === '__categoryComics').map(c => c.args[2]), [1, 2, 2])
})

test('重复内容只展示一次，首轮成功一个栏目后最多再补试两轮', async t => {
  const { model, calls } = await mount(t, 'A', ({ method }) => {
    if (method === '__categoryParts') return { parts: [] }
    if (method === '__explorePages') return Array.from({ length: 10 }, (_, index) => ({ index, type: 'page', title: String(index) }))
    return feed('相同')
  })
  assert.equal(model.sections.value.length, 1)
  assert.equal(model.catParts.value[0].items.length, 10)
  assert.equal(calls.filter(c => c.method === '__loadExplore').length, 4)
})

for (const error of ['HTTP 429', '要求浏览器验证']) {
  test(error + ' 只停止该源的自动补试，静态分类和其他源仍可用', async t => {
    const { model, calls } = await mount(t, '', ({ method, sourceKey }) => {
      if (method === '__categoryParts') return { parts: [...category('全部').parts, ...category('冒险').parts] }
      if (method === '__categoryOptions') return []
      if (method === '__explorePages') return []
      if (sourceKey === 'A') throw Error(error)
      return feed('可用')
    }, ['A', 'B'])
    assert.equal(model.sections.value[0].src.key, 'B')
    assert.equal(model.catCatalog.value[0].parts[0].items[0].label, '全部')
    assert.equal(model.catCatalog.value[0].parts[1].items[0].label, '冒险')
    assert.equal(calls.filter(c => c.sourceKey === 'A' && c.method === '__categoryComics').length, 1)
  })
}
