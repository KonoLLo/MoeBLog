import assert from 'node:assert/strict'
import { parseHTML } from 'linkedom'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

// 同一份 Vue 运行时驱动详情切换和偏好监听。
const root = fileURLToPath(new URL('../', import.meta.url))
const { outputFiles } = await build({
  stdin: { resolveDir: root, contents: `
    export { ref } from 'vue'
    export { useVideoControls } from './web/src/features/video/videoControls'
  ` },
  platform: 'node', format: 'esm', bundle: true, write: false, loader: { '.css': 'empty' },
})
const { ref, useVideoControls } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

function localSettings(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const values = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  } })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  return values
}

function player(mobile = true) {
  const { document, Event } = parseHTML('<div><video></video><div class="shaka-controls-container"></div></div>')
  const host = document.querySelector('div')
  if (mobile) host.classList.add('shaka-mobile')
  const video = host.querySelector('video')
  video.readyState = 1
  video.playbackRate = 1
  const setRate = rate => {
    video.playbackRate = rate
    video.dispatchEvent(new Event('ratechange'))
  }
  return { host, video, setRate, Event }
}

test('跳片头尾按剧保存，换同版本沿用设置，切到同名不同年份或返回时不串剧', t => {
  localSettings(t)
  const series = { siteId: 1, vodId: '42', name: '夜航', year: '2025', actors: '甲', episodes: [] }
  const detail = ref(series)
  const { skipStart, skipEnd, autoNext, seekStep } = useVideoControls(detail)
  skipStart.value = 70
  skipEnd.value = 55
  autoNext.value = false
  seekStep.value = 15
  detail.value = { ...series, line: 2 }
  assert.deepEqual([skipStart.value, skipEnd.value], [70, 55])
  detail.value = { ...series, siteId: 2 }
  assert.deepEqual([skipStart.value, skipEnd.value], [70, 55])
  detail.value = { ...series, vodId: '43', year: '2026' }
  assert.deepEqual([skipStart.value, skipEnd.value], [0, 0])
  skipStart.value = 99
  detail.value = null
  detail.value = series
  assert.deepEqual([skipStart.value, skipEnd.value], [70, 55])
  const again = useVideoControls(detail)
  assert.deepEqual([again.skipStart.value, again.skipEnd.value, again.autoNext.value, again.seekStep.value], [70, 55, false, 15])
})

test('仅用户选择的倍速跨实例保留，长按加速、载入重置和旧播放器迟到事件不覆盖偏好', t => {
  localSettings(t)
  const settings = useVideoControls(ref(null))
  const { video, host, setRate, Event } = player()
  const release = settings.bind(video, host, () => {})
  setRate(1.5)
  assert.equal(settings.rate.value, 1.5)
  const indicator = host.ownerDocument.createElement('div')
  indicator.className = 'shaka-speed-up-indicator'
  host.append(indicator)
  setRate(2)
  assert.equal(settings.rate.value, 1.5)
  indicator.remove()
  setRate(3)
  setRate(0)
  assert.equal(settings.rate.value, 1.5)
  release()
  setRate(2)
  assert.equal(settings.rate.value, 1.5)
  const again = useVideoControls(ref(null))
  const next = player()
  const unbind = again.bind(next.video, next.host, () => {})
  assert.equal(next.video.playbackRate, 1.5)
  next.video.readyState = 0
  next.setRate(1)
  next.video.readyState = 1
  next.video.dispatchEvent(new Event('loadedmetadata'))
  assert.equal(next.video.playbackRate, 1.5)
  again.rate.value = 1.25
  assert.equal(next.video.playbackRate, 1.25)
  unbind()
  again.rate.value = 2
  assert.equal(next.video.playbackRate, 1.25)
})

test('手机锁定按钮独立于 Shaka 控件，解锁和销毁恢复宿主', t => {
  localSettings(t)
  const settings = useVideoControls(ref(null))
  const { video, host } = player()
  const notices = []
  const release = settings.bind(video, host, message => notices.push(message))
  const button = host.querySelector('.video-touch-lock')
  assert.equal(button.parentElement, host)
  assert.equal(button.getAttribute('aria-pressed'), 'false')
  button.click()
  assert.equal(host.classList.contains('video-touch-locked'), true)
  assert.equal(button.getAttribute('aria-pressed'), 'true')
  assert.equal(button.textContent, '解锁')
  button.click()
  assert.equal(host.classList.contains('video-touch-locked'), false)
  assert.equal(notices.length, 2)
  button.click()
  release()
  assert.equal(host.classList.contains('video-touch-locked'), false)
  assert.equal(host.querySelector('.video-touch-lock'), null)
  assert.ok(host.querySelector('.shaka-controls-container'))
})

test('损坏偏好恢复默认，桌面保留原生 Shaka 控件', t => {
  const storage = localSettings(t)
  storage.set('video.rate', 'NaN')
  storage.set('video.seekStep', '-1')
  const settings = useVideoControls(ref(null))
  assert.deepEqual([settings.rate.value, settings.seekStep.value, settings.autoNext.value], [1, 10, true])
  const { host, video } = player(false)
  const release = settings.bind(video, host, () => {})
  assert.equal(host.querySelector('.video-touch-lock'), null)
  release()
})

test('浏览器禁止存储时仍可在当前页面调整全部偏好', t => {
  localSettings(t)
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw Error('禁止访问') } })
  const prefs = useVideoControls(ref({ siteId: 1, vodId: '42' }))
  prefs.skipStart.value = 12
  prefs.skipEnd.value = 34
  prefs.autoNext.value = false
  prefs.seekStep.value = 30
  prefs.rate.value = 1.5
  assert.deepEqual([prefs.skipStart.value, prefs.skipEnd.value, prefs.autoNext.value, prefs.seekStep.value, prefs.rate.value],
    [12, 34, false, 30, 1.5])
})
