import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { createRenderer, nextTick, ref, immersive, useVideoCinema } = await loadModule('./tests/fixtures/video-cinema.ts')

function mount(t, saved = false) {
  let app
  t.after(() => app?.unmount())
  const wide = Object.assign(new EventTarget(), { matches: true })
  const phone = Object.assign(new EventTarget(), { matches: false })
  const storage = new Map([['video.cinema.pinned', String(saved)]])
  const document = new EventTarget()
  const window = { scrollY: 120, setTimeout, clearTimeout, matchMedia: query => query.includes('960px') ? wide : phone }
  const localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) }
  for (const [name, value] of Object.entries({ window, document, localStorage })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name])
  }
  const tab = ref('eps'), more = ref(false), settings = ref(false), full = ref(false)
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
  let view
  app = renderer.createApp({
    setup() {
      view = useVideoCinema(tab, more, settings, full)
      return () => null
    },
  })
  app.mount({})
  function escape() {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' })
    document.dispatchEvent(event)
    return event.defaultPrevented
  }
  return { view, tab, more, settings, full, wide, phone, storage, escape, document }
}

test('影院默认收起浮层，固定状态在切集和换源后保留，窄屏临时取消固定', async t => {
  const { view, tab, wide, storage } = mount(t)
  view.enter()
  await nextTick()
  assert.equal(immersive.value, true)
  assert.equal(view.drawerOpen.value, false)
  view.toggleTab('eps')
  view.toggleTab('src')
  assert.equal(tab.value, 'src')
  view.dismissFloating()
  assert.equal(view.drawerOpen.value, false)
  view.openSources()
  view.togglePin()
  view.dismissFloating()
  assert.equal(view.pinned.value, true)
  assert.equal(storage.get('video.cinema.pinned'), 'true')
  wide.matches = false
  wide.dispatchEvent(new Event('change'))
  assert.equal(view.pinned.value, false)
  view.dismissFloating()
  assert.equal(view.drawerOpen.value, false)
  assert.equal(storage.get('video.cinema.pinned'), 'true')
  view.leave()
  assert.equal(immersive.value, false)
})

test('Esc 让原生全屏和 Shaka 先处理，再依次关闭设置、网页全屏、更多、固定面板和影院', async t => {
  const { view, more, full, settings, escape, document } = mount(t, true)
  let menu = true
  view.attachControls({ detail: { menuOpen: () => menu, show() {}, mount: {} } })
  view.enter()
  assert.equal(view.pinned.value, true)
  assert.equal(escape(), false)
  menu = false
  document.fullscreenElement = {}
  assert.equal(escape(), false)
  document.fullscreenElement = null
  more.value = full.value = settings.value = true
  await nextTick()
  for (const layer of [settings, full, more, view.drawerOpen, view.cinema]) {
    assert.equal(layer.value, true)
    assert.equal(escape(), true)
    assert.equal(layer.value, false)
  }
  assert.equal(immersive.value, false)
  assert.equal(escape(), false)
})

test('切集重建 Shaka 控件、手机旋转和播放失败时，选集入口始终跟随有效控制栏', t => {
  const { view, phone } = mount(t)
  const attach = id => view.attachControls({ detail: { mount: { id } } })
  attach('first')
  assert.equal(view.toolbar.value.id, 'first')
  phone.matches = true
  phone.dispatchEvent(new Event('change'))
  assert.equal(view.toolbar.value, null)
  attach('second')
  phone.matches = false
  phone.dispatchEvent(new Event('change'))
  assert.equal(view.toolbar.value.id, 'second')
  view.attachControls({ detail: null })
  assert.equal(view.toolbar.value, undefined)
})
