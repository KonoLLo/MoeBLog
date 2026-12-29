import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { createRenderer, nextTick, ref, useBookLibrary, useComicLibrary, compareShelfRows, itemKey, useShelfUpdates } =
  await loadModule('./tests/fixtures/shelf-order.ts')

test('置顶优先，各组最近阅读在前，未读按收藏时间和原下标排序', () => {
  const rows = [
    { addedAt: 1000 }, { readAt: 100 }, { readAt: 500, pinned: true }, { readAt: 900 },
    { pinned: true, readAt: 600 }, { pinned: true }, { addedAt: 2000 }, { addedAt: 2000, readAt: NaN },
    { readAt: 0 }, { readAt: Infinity },
  ].map((row,index) => ({ ...row, index }))
  assert.deepEqual(rows.sort(compareShelfRows).map(r => r.index), [4, 2, 5, 3, 1, 6, 7, 0, 8, 9])
})

// 只挂载组合函数并触发生命周期，无需浏览器和真实网络。
async function mountLibrary(t, kind, owner) {
  const entries = [
    { source: '1', id: 'A', addedAt: 3 },
    { source: '2', id: 'A', addedAt: 2 },
    { source: '1', id: 'B', addedAt: 1 },
  ].map(row => ({ ...row, title: row.id, sub: '' }))
  const progress = item => kind === 'book'
    ? { title: item.title, sourceId: Number(item.source), srcIndex: 0, bookUrl: item.id, chapter: '第一章', chapterUrl: '1' }
    : { title: item.title, sourceKey: item.source, comicId: item.id, ep: '第一话', epKey: '1' }
  const historyKey = 'moehub_' + kind + '_progress'
  const storage = new Map([
    ['moe.shelf.' + kind, JSON.stringify(entries)],
    [historyKey, JSON.stringify({ A: { ...progress(entries[1]), at: 10 } })],
  ])
  let app
  t.after(() => app?.unmount())
  for (const [name, value] of Object.entries({
    window: new EventTarget(), document: new EventTarget(),
    localStorage: { getItem: key => storage.get(key), setItem: (key, data) => storage.set(key, data) },
  })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => before ? Object.defineProperty(globalThis, name, before) : delete globalThis[name])
  }
  const remote = entries.map(item => ({ slot: 'shelf', key: itemKey(item), value: item, at: 1 }))
  const serverRead = (item, at) => remote.unshift({ slot: 'recent', key: itemKey(item), value: progress(item), at })
  serverRead(entries[2], 20)
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    if (!owner) return Response.json({}, { status: 401 })
    if (init.method === 'POST') {
      remote.unshift(...JSON.parse(init.body).rows.map(row => ({ ...row, at: 30 })))
      return Response.json({ ok: true })
    }
    return Response.json({ generation: 0, rows: remote })
  })
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
  let library, rows
  app = renderer.createApp({
    setup() {
      const registry = { sources: ref([1,2].map(sourceId => ({sourceId, key:String(sourceId), name:'源'+sourceId}))), curSource: ref({ sourceId: 1 }) }
      library = (kind === 'book' ? useBookLibrary : useComicLibrary)(registry, { sections: ref([]) })
      rows = useShelfUpdates(library, () => library.displayShelf.value).rows
      return () => null
    },
  })
  app.mount({})
  await library.ownerProgress.ready
  await nextTick()
  const order = () => [...rows.value].sort(compareShelfRows).map(row => row.index)
  const read = i => library.saveProgress(entries[i].id, progress(entries[i]))
  return { library, order, read, storage, historyKey, entries, serverRead }
}

for (const kind of ['book', 'comic']) {
  test(kind + ' 历史独立于书架，按源去重，筛选、隐藏和再读不额外请求', async t => {
    const { library, storage, historyKey, entries } = await mountLibrary(t, kind, false)
    const { history, shelf } = library
    const previous = storage.get('moe.shelf.' + kind)
    const id = 'outside'
    const chapterKey = JSON.stringify(['1', kind === 'comic' ? id : 'chapter', ...(kind === 'comic' ? ['chapter'] : [])])
    const data = kind === 'book'
      ? { title:'山海', sourceId:1, srcIndex:0, bookUrl:id, chapter:'第三章', chapterUrl:'chapter' }
      : { title:'山海', sourceKey:'1', comicId:id, ep:'第三章', epKey:chapterKey }
    let clock = 100
    t.mock.method(Date, 'now', () => ++clock)
    const before = fetch.mock.callCount()
    shelf.remember(chapterKey, kind === 'book' ? 0.39 : 8.3)
    library.saveProgress(id, data)
    history.active.value = true
    assert.equal(history.count.value,2)
    assert.equal(history.rows.value[0].sourceName, '源1')
    assert.equal(history.rows.value[0].position,kind === 'book' ? '本章 39%' : '第 9 页')
    history.query.value = '第三章'
    assert.deepEqual(history.rows.value.map(r=>r.id),[id])
    const saved = storage.get(historyKey)
    history.hide(history.rows.value)
    assert.equal(history.rows.value.length,0)
    history.active.value = false
    history.active.value = true
    assert.equal(history.count.value,1)
    assert.equal(storage.get(historyKey),saved)
    assert.equal(storage.get('moe.shelf.'+kind),previous)
    assert.equal(shelf.items.value.length,entries.length)
    library.saveProgress(id,data)
    assert.deepEqual(history.rows.value.map(r=>r.id),[id,'A'])
    assert.equal(fetch.mock.callCount(),before)
  })
  test(kind + ' 云端历史仅展示管理员记录，隐藏标记不含书名和来源地址，访客数据不变', async t => {
    const { library, storage, historyKey, serverRead } = await mountLibrary(t,kind,true)
    const { history } = library
    const guest = storage.get(historyKey)
    history.active.value = true
    serverRead({id:'cloud-id',source:'1',title:'云端阅读'},90)
    await library.ownerProgress.refresh()
    await nextTick()
    assert.deepEqual(history.rows.value.map(r=>r.id),['cloud-id','B'])
    history.hide([history.rows.value[0]])
    assert.deepEqual(history.rows.value.map(r=>r.id),['B'])
    assert.doesNotMatch(storage.get('moe.history.hidden.'+kind+'.owner'),/cloud-id|云端阅读/)
    assert.equal(storage.get(historyKey),guest)
    assert.equal(storage.has('moe.history.hidden.'+kind+'.guest'),false)
  })
  test(kind + ' 访客同名 ID 按来源区分，重读后立即刷新，保留原书架下标', async t => {
    const { library, order, read, storage, historyKey, entries } = await mountLibrary(t, kind, false)
    let clock = 100
    t.mock.method(Date, 'now', () => ++clock)
    assert.deepEqual(order(), [1, 0, 2])
    read(2)
    assert.deepEqual(order(), [2, 1, 0])
    read(0)
    assert.deepEqual(order(), [0, 2, 1])
    read(2)
    assert.deepEqual(order(), [2, 0, 1])
    const latest = { ...JSON.parse(storage.get(historyKey)).A, at: Date.now() + 1000 }
    storage.set(historyKey, JSON.stringify({ ...JSON.parse(storage.get(historyKey)), A: latest }))
    window.dispatchEvent(Object.assign(new Event('storage'), { key: historyKey }))
    assert.deepEqual(order(), [1, 2, 0])
    assert.deepEqual(library.shelf.items.value.map(itemKey), entries.map(itemKey))
  })
  test(kind + ' 管理员即时更新、同步重载与其他设备进度不混入本机历史', async t => {
    const { library, order, read, storage, historyKey, entries, serverRead } = await mountLibrary(t, kind, true)
    const guest = storage.get(historyKey)
    assert.deepEqual(order(), [2, 0, 1])
    read(1)
    assert.deepEqual(order(), [1, 2, 0])
    await library.ownerProgress.refresh()
    assert.deepEqual(order(), [1, 2, 0])
    serverRead(entries[0], 40)
    await library.ownerProgress.refresh()
    assert.deepEqual(order(), [0, 1, 2])
    assert.equal(storage.get(historyKey), guest)
  })
}

test('访客图片小说仅更新已收藏作品的时间，不持久化图片地址或虚构续读位置', async t => {
  const { library, order, storage, historyKey } = await mountLibrary(t, 'book', false)
  const data = { sourceId: 1, srcIndex: 0, title: '图书', chapter: '一', chapterUrl: 'temp-image' }
  library.saveProgress('B', data, true)
  library.saveProgress('other', data, true)
  assert.equal(library.history.rows.value.some(row=>row.id==='other' && row.chapter==='一'), true)
  assert.deepEqual(order(), [2, 1, 0])
  assert.equal(library.displayShelf.value[2].resume, false)
  assert.doesNotMatch(storage.get(historyKey), /temp-image|other/)
})
