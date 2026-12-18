import test from 'node:test'
import assert from 'node:assert/strict'
import { tapStep } from '../web/src/lib/readerTap.ts'

test('分页点按保留中间区域，兼容漫画反向阅读和放大、选字、交互控件', t => {
  const window = { innerWidth: 390, visualViewport: { scale: 1 }, getSelection: () => ({ isCollapsed: true }) }
  const prev = globalThis.window
  globalThis.window = window
  t.after(() => { if (prev === undefined) delete globalThis.window
    else globalThis.window = prev })
  const tap = (clientX, rtl = false, control = false) =>
    tapStep({ clientX, button: 0, target: { closest: () => control } }, rtl)
  assert.equal(tap(30), -1)
  assert.equal(tap(195), 0)
  assert.equal(tap(360), 1)
  assert.equal(tap(360, true), -1)
  assert.equal(tap(30, true), 1)
  assert.equal(tap(360, false, true), 0)
  window.visualViewport.scale = 2
  assert.equal(tap(30), 0)
  window.visualViewport.scale = 1
  window.getSelection = () => ({ isCollapsed: false })
  assert.equal(tap(360), 0)
})
