import test from 'node:test'
import assert from 'node:assert/strict'
import { guardInline, isAppleTouch } from '../web/src/lib/iosPresentation.ts'

test('识别 iPhone 和桌面 UA 的 iPad，不影响 Mac 与 Android', () => {
  assert.ok(isAppleTouch({userAgent:'iPhone'}))
  assert.ok(isAppleTouch({userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:5}))
  assert.equal(isAppleTouch({userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:0}),false)
  assert.equal(isAppleTouch({userAgent:'Android',platform:'Linux',maxTouchPoints:5}),false)
})

test('意外进入系统全屏只回退一次，画中画和销毁后不干预', () => {
  const video = new EventTarget()
  const calls = []
  video.webkitSetPresentationMode = mode => calls.push(mode)
  const stop = guardInline(video)
  video.webkitPresentationMode = 'picture-in-picture'
  video.dispatchEvent(new Event('webkitpresentationmodechanged'))
  assert.equal(calls.length,0)
  video.webkitPresentationMode = 'fullscreen'
  video.dispatchEvent(new Event('webkitbeginfullscreen'))
  video.dispatchEvent(new Event('webkitpresentationmodechanged'))
  assert.equal(video.playsInline,true)
  assert.deepEqual(calls,['inline'])
  video.dispatchEvent(new Event('webkitendfullscreen'))
  stop()
  video.dispatchEvent(new Event('webkitbeginfullscreen'))
  assert.equal(calls.length,1)
})

test('旧内核回退到退出全屏，宿主拒绝时不引发异常或循环', () => {
  const video = new EventTarget()
  let count = 0
  video.webkitSetPresentationMode = () => { throw Error() }
  video.webkitExitFullscreen = () => { count++; throw Error() }
  guardInline(video)
  for(let i=0;i<3;i++) video.dispatchEvent(new Event('webkitbeginfullscreen'))
  assert.equal(count,1)
})

test('系统先报告开始、稍后才进入全屏，延迟核对后退出且不循环', async () => {
  const video = new EventTarget()
  let exits = 0
  video.webkitPresentationMode = 'inline'
  video.webkitSetPresentationMode = () => {}
  video.webkitExitFullscreen = () => { exits++ }
  const stop = guardInline(video)
  video.dispatchEvent(new Event('webkitbeginfullscreen'))
  video.webkitPresentationMode = 'fullscreen'
  video.dispatchEvent(new Event('playing'))
  await new Promise(resolve => setTimeout(resolve, 550))
  assert.equal(exits, 1)
  stop()
})
