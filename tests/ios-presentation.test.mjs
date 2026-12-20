import test from 'node:test'
import assert from 'node:assert/strict'
import { isAppleTouch, tavernBounds } from '../web/src/lib/iosPresentation.ts'

test('识别 iPhone 和桌面 UA 的 iPad，不影响 Mac 与 Android', () => {
  assert.ok(isAppleTouch({userAgent:'iPhone'}))
  assert.ok(isAppleTouch({userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:5}))
  assert.equal(isAppleTouch({userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:0}),false)
  assert.equal(isAppleTouch({userAgent:'Android',platform:'Linux',maxTouchPoints:5}),false)
})

test('酒馆输入法动画和候选词高度变化不压缩聊天框', () => {
  let bounds = tavernBounds(undefined,390,844)
  for (const height of [819,610,466,355,480,733,844]) {
    bounds = tavernBounds(bounds,390,height)
    assert.equal(bounds.height,844)
  }
})

test('横竖屏切换时按新的窗口宽度重算', () => {
  const portrait = tavernBounds(undefined,390,844)
  const landscape = tavernBounds(portrait,844,390)
  assert.equal(landscape.height,390)
  assert.equal(tavernBounds(landscape,844,205).height,390)
  assert.deepEqual(tavernBounds(landscape,390,844),portrait)
})
