// 同源游戏页和 PSP 独立窗口共用。方向与动作编号对应 EmulatorJS 的第一只手柄。
const leaveGame = () => {
  if (parent === window) window.close()
  else parent.postMessage({ type: 'gba-exit' }, location.origin)
}
document.getElementById('leave').onclick = leaveGame
const expand = document.getElementById('expand')
expand.hidden = !document.fullscreenEnabled
expand.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch { expand.hidden = true }
  window.EJS_emulator?.elements.parent.focus()
}
document.addEventListener('fullscreenchange', () => {
  expand.textContent = document.fullscreenElement ? '还原' : '全屏'
})

function setupConsole({ core, title, file }, input) {
  const mode = ['mame', 'fbalpha2012_cps1'].includes(core) ? 'arcade' : core
  const arcade = mode === 'arcade'
  const psp = mode === 'psp'
  document.getElementById('nameplate').textContent = {
    nes:'FAMILY COMPUTER', snes:'SUPER FAMICOM', gba:'GAME BOY ADVANCE',
    nds:'NINTENDO DS', psp:'PSP', arcade:'ARCADE',
  }[mode]
  document.body.classList.add('handheld', mode)
  document.getElementById('title').textContent = title || file.name
  document.getElementById('core').textContent = mode
  const hints = {
    nes: 'J K  B / A　L 双键　U I O 连发',
    gba: 'J K  B / A　L O  肩键',
    psp: 'J K U I  × ○ □ △　L O  肩键',
    arcade: 'J K L U I O  动作',
  }
  document.getElementById('keys').textContent = 'WASD 方向　' +
    (hints[mode] || 'J K U I  B A Y X　L O  肩键') +
    '　1 开始　2 ' + (arcade ? '投币' : '选择') + '　·　退出前请存档'

  const deck = document.getElementById('pad')
  const cross = deck.querySelector('.cross')
  const stick = deck.querySelector('.stick')
  const buttons = new Map()
  function key(group, id, label) {
    const button = document.createElement('button')
    button.dataset.key = id
    button.tabIndex = -1
    button.textContent = label
    button.setAttribute('aria-label', label.replace('+', ' 连发'))
    const container = group === 'shoulder' ? deck : deck.querySelector('.' + group)
    container.append(button)
    buttons.set(id, button)
  }
  if (arcade) {
    for (const [i, id] of [1,9,11,0,8,10].entries()) key('right', id, 'UIOJKL'[i])
  } else if (mode === 'nes') {
    key('right', 100, 'B+')
    key('right', 108, 'A+')
    key('right', 0, 'B')
    key('right', 8, 'A')
  } else {
    key('shoulder', 10, 'L')
    key('shoulder', 11, 'R')
    if (mode !== 'gba') {
      key('right', 9, psp ? '△' : 'X')
      key('right', 1, psp ? '□' : 'Y')
    }
    key('right', 0, psp ? '×' : 'B')
    key('right', 8, psp ? '○' : 'A')
  }
  key('bottom', 2, arcade ? '投币' : 'SELECT')
  key('bottom', 3, arcade ? '开始' : 'START')

  const pointers = new Map()
  let analogPointer
  function sync() {
    const active = new Set([...pointers.values()].flat())
    for (const [id, button] of buttons) button.classList.toggle('pressed', active.has(id))
    cross.style.setProperty('--x', Number(active.has(7)) - Number(active.has(6)))
    cross.style.setProperty('--y', Number(active.has(5)) - Number(active.has(4)))
    input([...active])
  }
  function axes(zone, event) {
    const r = zone.getBoundingClientRect()
    return [(event.clientX - r.left) * 2 / r.width - 1, (event.clientY - r.top) * 2 / r.height - 1]
  }
  function analog(x, y) {
    const scale = Math.max(1, Math.hypot(x, y))
    stick.firstElementChild.style.transform = 'translate(' + x / scale * 36 + '%, ' + y / scale * 36 + '%)'
    const emu = window.EJS_emulator
    if (emu?.started) [x,-x,y,-y].forEach((v,i) =>
      emu.gameManager.simulateInput(0, 16+i, Math.round(Math.max(0,v) * 32767 / scale)))
  }
  function move(e) {
    if (analogPointer === e.pointerId) return analog(...axes(stick, e))
    if (!pointers.has(e.pointerId)) return
    const target = document.elementFromPoint(e.clientX,e.clientY)
    const keys = []
    if (cross.contains(target)) {
      const [x,y] = axes(cross, e)
      if (Math.abs(x) > Math.max(.2, Math.abs(y)*.45)) keys.push(x < 0 ? 6 : 7)
      if (Math.abs(y) > Math.max(.2, Math.abs(x)*.45)) keys.push(y < 0 ? 4 : 5)
    } else if (deck.contains(target) && target.dataset.key) keys.push(Number(target.dataset.key))
    pointers.set(e.pointerId, keys)
    sync()
  }
  deck.onpointerdown = e => {
    e.preventDefault()
    if (!window.EJS_emulator?.started || e.button !== 0) return
    deck.setPointerCapture(e.pointerId)
    if (stick.contains(e.target) && analogPointer === undefined) analogPointer = e.pointerId
    else pointers.set(e.pointerId, [])
    move(e)
  }
  deck.onpointermove = move
  function releaseStick() {
    if (analogPointer !== undefined) analog(0,0)
    analogPointer = undefined
  }
  deck.onpointerup = deck.onpointercancel = deck.onlostpointercapture = e => {
    if (analogPointer === e.pointerId) releaseStick()
    if (pointers.delete(e.pointerId)) sync()
  }
  function release() {
    releaseStick()
    pointers.clear()
    sync()
  }
  deck.oncontextmenu = () => false
  window.addEventListener('blur', release)
  window.addEventListener('resize', release)
  document.addEventListener('visibilitychange', release)
}
