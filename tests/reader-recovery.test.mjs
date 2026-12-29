import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { createRenderer, nextTick, reactive, ref, shallowRef, useComicStrip, useComicReader, useChapterStream } =
  await loadModule('./tests/fixtures/reader-recovery.ts')

function mount(t, setup) {
  let app, result
  t.after(() => app?.unmount())
  const viewport = Object.assign(new EventTarget(), {
    scrollBy({ top }) { globalThis.scrollY += top },
    scrollTo({ top }) { globalThis.scrollY = top },
  })
  for (const [key, value] of Object.entries({
    window: viewport, scrollY: 0, innerHeight: 600, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    localStorage: { getItem() { return null } },
    document: Object.assign(new EventTarget(), { hidden: false, documentElement: { scrollHeight: 1200 } }),
  })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
    t.after(() => before ? Object.defineProperty(globalThis, key, before) : delete globalThis[key])
  }
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
  app = renderer.createApp({ setup() { result = setup(); return () => null } })
  app.mount({})
  return result
}

const chapters = ['前', '当前', '后'].map(url => ({ url, title: url }))

test('条漫上下话独立重试，重复点击不重复请求，补回上一话时保留原图和视口', async t => {
  const pending = []
  const media = {
    images: ref(['当前图片']), pageCache: { configure() {} },
    fetchEpisode(_, ep, signal) {
      const task = Promise.withResolvers()
      pending.push({ ...task, ep, signal })
      return task.promise
    },
  }
  const anchor = {
    getAttribute: () => '1', isConnected: true, querySelector: () => ({}),
    getBoundingClientRect() {
      const top = (flow.adjacent(-1) ? 940 : 80) - scrollY
      return { top, height: 850, bottom: top + 850 }
    },
  }
  const root = shallowRef({ firstElementChild: anchor, children: [anchor] })
  const prefs = reactive({ pages: 0, continuous: true })
  const flow = mount(t, () => useComicStrip(root, media, prefs, ref({}), ref(chapters), ref(1), () => {}))
  flow.readUp()
  flow.measure()
  pending[0].reject(Error('网络中断'))
  pending[1].resolve({ images: [] })
  await nextTick()
  assert.equal(flow.previousError.value, true)
  assert.equal(flow.nextError.value, true)
  flow.readUp()
  flow.measure()
  assert.equal(pending.length, 2)
  flow.retryPrevious()
  flow.retryPrevious()
  assert.equal(flow.loadingPrevious.value, true)
  assert.equal(flow.nextError.value, true)
  assert.deepEqual(pending.map(p => p.ep.url), ['前', '后', '前'])
  pending[2].resolve({ images: ['前图'] })
  await nextTick()
  await nextTick()
  assert.equal(anchor.getBoundingClientRect().top, 80)
  assert.equal(flow.rank(1), 4)
  assert.deepEqual(flow.rows.value.map(row => row.url), ['前图', '当前图片'])
  flow.retryNext()
  flow.retryNext()
  assert.equal(pending.length, 4)
  assert.equal(pending[3].ep.url, '后')
  pending[3].resolve({ images: ['后图'] })
  await nextTick()
  assert.deepEqual(flow.rows.value.map(row => row.url), ['前图', '当前图片', '后图'])
  flow.reset()
  flow.retryPrevious()
  prefs.pages = 1
  assert.equal(pending[4].signal.aborted, true)
  pending[4].resolve({ images: ['迟到图片'] })
  await nextTick()
  assert.deepEqual(flow.rows.value.map(row => row.url), ['当前图片'])
  assert.equal(flow.previousError.value || flow.loadingPrevious.value, false)
})

test('从收藏图片打开漫画失败后仅重试本话，恢复指定页', async t => {
  const nav = { stage: ref('reader'), err: ref('') }
  const book = {
    curComic: ref({ sourceKey: 'test', comicId: '1' }), episodes: ref(chapters),
    specificEligible: ref(false), pauseTags() {},
  }
  let calls = 0
  const media = {
    images: ref([]), imageWorker: ref(false), loadingEp: ref(false), pageCache: { configure() {} },
    beginEpisode() { return new AbortController().signal }, discardPrefetch() {},
    async loadImages() {
      if (++calls === 1) throw new DOMException('超时', 'AbortError')
      return [{ images: ['第一张', '第二张', '第三张'] }, false]
    },
  }
  const library = { ownerProgress: { ready: Promise.resolve() }, shelf: { positions: ref({}) } }
  const reader = mount(t, () => useComicReader(nav, book, library, media))
  await reader.openReader(book.episodes.value[1], false, false, undefined, 2)
  assert.match(nav.err.value, /重试/)
  reader.retryEpisode()
  reader.retryEpisode()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 2)
  assert.equal(nav.err.value, '')
  assert.equal(reader.page.value, 2)
})

test('小说连续阅读只刷新手动重试的章节，另一端的失败提示和当前正文保留', async t => {
  const calls = []
  const nav = { stage: ref('reader'), switching: ref(false), showSet: ref(false), showToc: ref(false),
    cleaning: ref(false), annotating: ref(false) }
  const section = { dataset: { chapter: '当前' }, getBoundingClientRect: () => ({ top: 0, bottom: 620 }) }
  const session = { curChapter: ref(chapters[1]), html: ref('已读正文'), pageBox: ref({ querySelectorAll: () => [section] }) }
  const current = { chapter: chapters[1], html: session.html.value }
  const stream = mount(t, () => useChapterStream(nav, session, { rprefs: { continuous: true } },
    (chapter, dir) => chapters[chapters.indexOf(chapter) + dir],
    async (chapter, _, fresh) => {
      calls.push([chapter.url, fresh])
      if (!fresh) throw Error('失败')
      return { chapter, html: '补载正文' }
    }, () => current, () => {}))
  stream.start()
  await stream.extend(-1)
  await stream.extend(1)
  assert.equal(stream.previousFailed.value && stream.nextFailed.value, true)
  stream.nearEdge(true)
  stream.nearEdge(false)
  await Promise.all([stream.extend(-1), stream.extend(-1)])
  assert.equal(stream.previousFailed.value, false)
  assert.equal(stream.nextFailed.value, true)
  await stream.extend(1)
  assert.deepEqual(calls, [['前', false], ['后', false], ['前', true], ['后', true]])
  assert.deepEqual(stream.rows.value.map(r => r.chapter.url), ['前', '当前', '后'])
  assert.equal(stream.rows.value[1], current)
})
