const SAVE_KEY = 'star_cadet_pinball_best_v1'
const TW = 460
const TH = 800
const BALL_R = 11
const GRAVITY = 695
const MAX_SPEED = 1320
const SUBSTEPS = 8

const RANKS = [
  { min: 0, label: '新兵' },
  { min: 8000, label: '领航' },
  { min: 22000, label: '校尉' },
  { min: 45000, label: '舰长' },
  { min: 80000, label: '统帅' },
  { min: 130000, label: '上将' },
]
// ==================== Soft Web Audio ====================
const SFX = {
  ctx: null,
  on: false,
  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext
      if (AC) this.ctx = new AC()
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {})
  },
  tone(freq, dur, vol = 0.06, type = 'triangle', freqEnd = null, delay = 0) {
    if (!this.on) return
    this.ensure()
    if (!this.ctx) return
    const t = this.ctx.currentTime + delay
    const o = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    o.type = type
    o.frequency.setValueAtTime(freq, t)
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t + dur)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    o.connect(g)
    g.connect(this.ctx.destination)
    o.start(t)
    o.stop(t + dur + 0.02)
  },
  flipper(up) {
    this.tone(up ? 195 : 120, 0.06, 0.055, 'square', up ? 95 : 65)
  },
  bumper(idx, combo = 1) {
    const f = [500, 640, 780][idx % 3] * (1 + Math.min(combo, 6) * 0.06)
    this.tone(f, 0.14, 0.08, 'triangle', f * 1.45)
    this.tone(175, 0.09, 0.065, 'sine', 85)
  },
  sling() {
    this.tone(360, 0.09, 0.065, 'sawtooth', 190)
  },
  target() {
    this.tone(620, 0.15, 0.065, 'sine', 960)
  },
  lane() {
    this.tone(880, 0.12, 0.048, 'sine', 1180)
  },
  spinner() {
    this.tone(1160, 0.035, 0.03, 'triangle', 1480)
  },
  warp() {
    ;[280, 420, 560, 760, 980].forEach((f, i) => this.tone(f, 0.22, 0.055, 'sine', f * 1.25, i * 0.055))
  },
  drain() {
    this.tone(240, 0.4, 0.07, 'sawtooth', 62)
  },
  launch() {
    this.tone(155, 0.24, 0.075, 'sawtooth', 540)
  },
  rankup() {
    ;[523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.3, 0.06, 'triangle', null, i * 0.08))
  },
}

// ==================== Table Geometry (Fixed Upper Right Gate — Zero Traps!) ====================
const walls = []
function addSeg(x1, y1, x2, y2, opts = {}) {
  walls.push({
    x1,
    y1,
    x2,
    y2,
    rest: opts.rest !== undefined ? opts.rest : 0.62,
    kick: opts.kick || 0,
    kind: opts.kind || 'rail',
    flash: 0,
  })
}

// Smooth upper arch from left (18, 205) cleanly over top to right shooter wall (444, 205)
const archPts = []
const archSteps = 26
for (let i = 0; i <= archSteps; i++) {
  const a = Math.PI + (Math.PI * i) / archSteps
  const cx = 231,
    cy = 205,
    rx = 213,
    ry = 186
  archPts.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry })
}
for (let i = 0; i < archPts.length - 1; i++) {
  addSeg(archPts[i].x, archPts[i].y, archPts[i + 1].x, archPts[i + 1].y, { rest: 0.68, kind: 'arch' })
}

// Outer left wall -> bottom funnel
addSeg(18, 205, 18, 632, { rest: 0.65 })
addSeg(18, 632, 125, 708, { rest: 0.42, kind: 'guide' })

// Outer right shooter wall & floor
addSeg(444, 205, 444, 774, { rest: 0.5 })
addSeg(410, 774, 444, 774, { rest: 0.3 })

// Inner shooter divider wall — NO V-trap angled bar above it!
addSeg(410, 208, 410, 774, { rest: 0.62 })
// Playfield right lower funnel
addSeg(410, 622, 289, 708, { rest: 0.42, kind: 'guide' })

// Left subtle deflector cheek
addSeg(18, 435, 46, 476, { rest: 0.85, kind: 'rail' })
addSeg(46, 476, 18, 520, { rest: 0.72, kind: 'rail' })

// Drain gutter walls
addSeg(125, 708, 125, 795, { rest: 0.25, kind: 'drain' })
addSeg(289, 708, 289, 795, { rest: 0.25, kind: 'drain' })

// Slingshot triangles
addSeg(74, 540, 134, 646, { rest: 1.0, kick: 560, kind: 'sling' })
addSeg(74, 540, 74, 616, { rest: 0.62, kind: 'slingSide' })
addSeg(74, 616, 134, 646, { rest: 0.62, kind: 'slingSide' })

addSeg(340, 540, 280, 646, { rest: 1.0, kick: 560, kind: 'sling' })
addSeg(340, 540, 340, 616, { rest: 0.62, kind: 'slingSide' })
addSeg(340, 616, 280, 646, { rest: 0.62, kind: 'slingSide' })

// Top lane divider posts
for (const lx of [156, 207, 258]) {
  addSeg(lx, 118, lx, 166, { rest: 0.88, kind: 'post' })
}

// Bumpers
const bumpers = [
  { x: 152, y: 242, r: 24, color: '#39d5ff', glow: '#9cf1ff', pts: 500, pulse: 0 },
  { x: 262, y: 242, r: 24, color: '#ff5d9e', glow: '#ffb3d3', pts: 500, pulse: 0 },
  { x: 207, y: 318, r: 24, color: '#ffb84d', glow: '#ffe7a8', pts: 750, pulse: 0 },
]

// Top Rollover Lanes
const topLanes = [
  { x: 130, y: 142, label: 'S', lit: false, cd: 0 },
  { x: 181, y: 142, label: 'T', lit: false, cd: 0 },
  { x: 232, y: 142, label: 'A', lit: false, cd: 0 },
  { x: 284, y: 142, label: 'R', lit: false, cd: 0 },
]

// Drop Targets
const targets = [
  { bank: 'L', x1: 30, y1: 292, x2: 40, y2: 318, hit: false, flash: 0 },
  { bank: 'L', x1: 42, y1: 326, x2: 52, y2: 352, hit: false, flash: 0 },
  { bank: 'L', x1: 54, y1: 360, x2: 64, y2: 386, hit: false, flash: 0 },
  { bank: 'R', x1: 394, y1: 292, x2: 384, y2: 318, hit: false, flash: 0 },
  { bank: 'R', x1: 382, y1: 326, x2: 372, y2: 352, hit: false, flash: 0 },
  { bank: 'R', x1: 370, y1: 360, x2: 360, y2: 386, hit: false, flash: 0 },
]

const wormhole = { x: 96, y: 206, r: 17, holdTimer: 0, cooldown: 0 }
const spinner = { x: 64, y: 252, w: 30, vel: 0, angle: 0, cd: 0 }

const flippers = [
  {
    side: 'L',
    px: 125,
    py: 708,
    len: 70,
    rBase: 10.5,
    rTip: 6,
    restAngle: 0.45,
    activeAngle: -0.52,
    angle: 0.45,
    angVel: 0,
    pressed: false,
  },
  {
    side: 'R',
    px: 289,
    py: 708,
    len: 70,
    rBase: 10.5,
    rTip: 6,
    restAngle: Math.PI - 0.45,
    activeAngle: Math.PI + 0.52,
    angle: Math.PI - 0.45,
    angVel: 0,
    pressed: false,
  },
]

// ==================== State ====================
const state = {
  started: false,
  paused: false,
  gameOver: false,
  bossOpen: false,
  score: 0,
  best: 0,
  mult: 1,
  ballNum: 1,
  maxBalls: 3,
  rankIdx: 0,
  combo: 0,
  comboTimer: 0,
  ballSaveTimer: 0,
  inShooter: true,
  plungerPull: 0,
  plungerHolding: false,
  gateClosed: false,
  shake: 0,
  railFlash: 0,
  stuckTimer: 0,
  nudgeCooldown: 0,
  msgTimer: 0,
  ball: { x: 427, y: 736, vx: 0, vy: 0, r: BALL_R, trail: [] },
}

try {
  const savedBest = parseInt(localStorage.getItem(SAVE_KEY) || '0', 10)
  if (!isNaN(savedBest)) state.best = savedBest
} catch (e) {}

// VFX pools
const sparks = []
const shockwaves = []
const flares = []
const arcs = []
const callouts = []
function addScore(basePts, x, y, label = null, color = '#ffe09e') {
  const gain = basePts * multiplier()
  state.score += gain
  if (state.score > state.best) {
    state.best = state.score
    try {
      localStorage.setItem(SAVE_KEY, String(state.best))
    } catch (e) {}
  }
  let newRank = 0
  for (let i = 0; i < RANKS.length; i++) if (state.score >= RANKS[i].min) newRank = i
  if (newRank > state.rankIdx) {
    state.rankIdx = newRank
    state.railFlash = 1
    setMsg(`军衔晋升 · ${RANKS[newRank].label}！`, 3.2)
    SFX.rankup()
    shockwaves.push({ x: 207, y: 522, r: 24, maxR: 260, color: '#ffbe5c', alpha: 0.9 })
  }
  if (x !== undefined && y !== undefined) {
    callouts.push({
      x,
      y,
      text: label
        ? label.replace(/\s*\+[0-9,]+$/, '') + ' +' + gain.toLocaleString()
        : `+${gain.toLocaleString()}`,
      color,
      life: 0.92,
      scale: label ? 1.2 : 1,
    })
  }
  updateHUD()
}

function spawnSparks(x, y, color, count = 12, spd = 250) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2
    const v = spd * (0.35 + Math.random() * 0.85)
    sparks.push({
      x,
      y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      color,
      life: 0.28 + Math.random() * 0.28,
      max: 0.56,
      r: 1.8 + Math.random() * 2.2,
    })
  }
}

function spawnHitFX(x, y, color, power = 1) {
  shockwaves.push({ x, y, r: 12, maxR: 62 * power, color, alpha: 0.85 })
  flares.push({ x, y, r: 18 * power, color, life: 0.22 })
  spawnSparks(x, y, color, Math.round(12 * power), 240 * power)
}

function resetBallToShooter(giveSave = true) {
  state.ball.x = 427
  state.ball.y = 736
  state.ball.vx = 0
  state.ball.vy = 0
  state.ball.trail.length = 0
  state.inShooter = true
  state.fired = false
  state.gateClosed = false
  state.plungerPull = 0
  state.stuckTimer = 0
  state.combo = 0
  state.comboTimer = 0
  wormhole.holdTimer = 0
  if (giveSave) state.ballSaveTimer = 12
}

function startNewGame() {
  state.started = true
  state.paused = false
  state.gameOver = false
  state.score = 0
  state.mult = 1
  state.ballNum = 1
  state.rankIdx = 0
  topLanes.forEach((l) => (l.lit = false))
  targets.forEach((t) => {
    t.hit = false
    t.flash = 0
  })
  resetBallToShooter(true)
  Object.assign(state, {
    cores: 0,
    marks: 0,
    frenzy: 0,
    autoLaunch: 0,
    nudgeCooldown: 0,
    msgTimer: 0,
    plungerHolding: false,
    railFlash: 0,
    shake: 0,
  })
  for (const pool of [arcs, callouts, sparks, flares, shockwaves]) pool.length = 0
  for (const target of targets) target.reset = 0
  spinner.vel = 0
  wormhole.cooldown = 0
  $('overlay').hidden = true
  updateHUD()
}

function launchBall() {
  if (!state.inShooter || state.gameOver || state.paused || !state.started) return
  const power = Math.max(0.48, state.plungerPull)
  if (!state.autoLaunch && precise()) addScore(1500, 330, 590, '精准发射')
  state.autoLaunch = 0
  state.fired = true
  state.ball.vy = -(910 + power * 380 + Math.random() * 40)
  state.ball.vx = -20 + (Math.random() - 0.5) * 14
  state.plungerPull = 0
  state.plungerHolding = false
  SFX.launch()
  spawnHitFX(427, 745, '#ffbe5c', 1.2)
}

function shiftLanes(dir) {
  const lits = topLanes.map((l) => l.lit)
  const n = lits.length
  for (let i = 0; i < n; i++) topLanes[i].lit = lits[(i - dir + n) % n]
}

function nudgeTable() {
  if (!state.started || state.paused || state.gameOver || state.inShooter || state.nudgeCooldown > 0)
    return
  state.ball.vx += (Math.random() - 0.5) * 160
  state.ball.vy -= 115
  state.shake = 0.24
  state.nudgeCooldown = 3
  SFX.flipper(false)
  setMsg('轻推机身！', 1.0)
}

// ==================== Physics ====================
function collideBallWithSegment(b, x1, y1, x2, y2, rest, kick, extraVelFn) {
  const dx = x2 - x1,
    dy = y2 - y1
  const lenSq = dx * dx + dy * dy
  let t = lenSq > 0 ? ((b.x - x1) * dx + (b.y - y1) * dy) / lenSq : 0
  t = Math.max(0, Math.min(1, t))
  const cx = x1 + dx * t,
    cy = y1 + dy * t
  const nx = b.x - cx,
    ny = b.y - cy
  const dist = Math.hypot(nx, ny)
  const minDist = b.r + (extraVelFn ? extraVelFn.rAt(t) : 0)

  if (dist < minDist && dist > 1e-5) {
    const ux = nx / dist,
      uy = ny / dist
    b.x += ux * (minDist - dist + 0.05)
    b.y += uy * (minDist - dist + 0.05)

    let relVx = b.vx,
      relVy = b.vy
    if (extraVelFn) {
      const sv = extraVelFn.velAt(t)
      relVx -= sv.vx
      relVy -= sv.vy
    }

    const vn = relVx * ux + relVy * uy
    if (vn < 0) {
      const imp = -(1 + rest) * vn
      b.vx += ux * imp
      b.vy += uy * imp
      if (kick > 0 && -vn > 30) {
        b.vx += ux * kick
        b.vy += uy * kick
      }
      return { hit: true, t, cx, cy, vn: -vn, ux, uy }
    }
  }
  return { hit: false }
}

function stepPhysics(dt) {
  if (state.paused || state.gameOver || !state.started || state.bossOpen) return

  if (state.ballSaveTimer > 0 && !state.inShooter)
    state.ballSaveTimer = Math.max(0, state.ballSaveTimer - dt)
  if (state.nudgeCooldown > 0) state.nudgeCooldown -= dt
  if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 1.4)
  if (state.railFlash > 0) state.railFlash = Math.max(0, state.railFlash - dt * 2.5)
  if (state.comboTimer > 0) {
    state.comboTimer -= dt
    if (state.comboTimer <= 0) {
      state.combo = 0
      updateHUD()
    }
  }

  if (state.msgTimer > 0) state.msgTimer -= dt
  for (const t of targets) if (t.reset > 0 && (t.reset -= dt) <= 0) t.hit = false
  if (state.frenzy > 0 && !state.inShooter && (state.frenzy -= dt) <= 0) {
    state.marks = state.cores = 0
    setMsg('超频结束 · 重新充能')
  }
  if (state.autoLaunch > 0) {
    state.autoLaunch -= dt
    if (state.autoLaunch <= 0) launchBall()
  }

  if (state.plungerHolding && state.inShooter)
    state.plungerPull = Math.min(1, state.plungerPull + dt * 1.28)

  walls.forEach((w) => {
    if (w.flash > 0) w.flash = Math.max(0, w.flash - dt * 4.5)
  })
  bumpers.forEach((bp) => {
    if (bp.pulse > 0) bp.pulse = Math.max(0, bp.pulse - dt * 4.8)
  })
  targets.forEach((tg) => {
    if (tg.flash > 0) tg.flash = Math.max(0, tg.flash - dt * 4)
  })
  topLanes.forEach((l) => {
    if (l.cd > 0) l.cd -= dt
  })
  if (wormhole.cooldown > 0) wormhole.cooldown -= dt
  if (spinner.cd > 0) spinner.cd -= dt
  if (spinner.vel > 0) {
    spinner.angle += spinner.vel * dt
    spinner.vel = Math.max(0, spinner.vel - dt * 8.5)
    if (spinner.cd <= 0 && spinner.vel > 4) {
      addScore(150)
      SFX.spinner()
      spinner.cd = 0.085
    }
  }

  const b = state.ball

  if (wormhole.holdTimer > 0) {
    wormhole.holdTimer -= dt
    b.x = wormhole.x
    b.y = wormhole.y
    b.vx = 0
    b.vy = 0
    if (wormhole.holdTimer <= 0) {
      const ang = 0.35 + Math.random() * 0.45
      b.vx = Math.cos(ang) * 610
      b.vy = Math.sin(ang) * 610
      wormhole.cooldown = 1.6
      state.shake = 0.3
      state.railFlash = 0.8
      addScore(3500, wormhole.x, wormhole.y - 12, '虫洞跃迁 +3,500', '#7ceaff')
      spawnHitFX(wormhole.x, wormhole.y, '#5ce1ff', 2.0)
      SFX.warp()
    }
    return
  }

  const subDt = dt / SUBSTEPS
  for (let s = 0; s < SUBSTEPS; s++) {
    for (const f of flippers) {
      const target = f.pressed ? f.activeAngle : f.restAngle
      const speed = f.pressed ? 24 : 14
      const prev = f.angle
      const diff = target - f.angle
      f.angle += Math.sign(diff) * Math.min(Math.abs(diff), speed * subDt)
      f.angVel = (f.angle - prev) / subDt
    }

    b.vy += GRAVITY * subDt
    const spd = Math.hypot(b.vx, b.vy)
    if (spd > MAX_SPEED) {
      b.vx = (b.vx / spd) * MAX_SPEED
      b.vy = (b.vy / spd) * MAX_SPEED
    }
    b.x += b.vx * subDt
    b.y += b.vy * subDt

    // Clean one-way shooter gate flush at x=410 (NO V-trap!)
    if (state.inShooter && b.x < 394) {
      state.inShooter = false
      state.gateClosed = true
    }
    if (state.gateClosed && b.x + b.r > 410 && b.y > 96 && b.y < 214 && b.vx > 0) {
      b.x = 410 - b.r - 0.5
      b.vx = -Math.max(120, Math.abs(b.vx) * 0.72)
    }

    for (const w of walls) {
      const res = collideBallWithSegment(b, w.x1, w.y1, w.x2, w.y2, w.rest, w.kick, null)
      if (res.hit && w.kind === 'sling' && res.vn > 35) {
        w.flash = 1
        state.shake = Math.max(state.shake, 0.16)
        addScore(180, res.cx, res.cy - 10, null, '#ff9ec6')
        spawnHitFX(res.cx, res.cy, '#ff6ea8', 1.0)
        SFX.sling()
      }
    }

    for (const f of flippers) {
      const tx = f.px + Math.cos(f.angle) * f.len
      const ty = f.py + Math.sin(f.angle) * f.len
      const res = collideBallWithSegment(b, f.px, f.py, tx, ty, 0.42, 0, {
        rAt: (t) => f.rBase + (f.rTip - f.rBase) * t,
        velAt: (t) => {
          const rx = Math.cos(f.angle) * f.len * t
          const ry = Math.sin(f.angle) * f.len * t
          return { vx: -f.angVel * ry, vy: f.angVel * rx }
        },
      })
      if (res.hit && Math.abs(f.angVel) > 6) {
        const lever = Math.hypot(res.cx - f.px, res.cy - f.py) / f.len
        const boost = (f.side === 'L' ? f.angVel < 0 : f.angVel > 0) ? 390 + 290 * lever : 0
        if (boost > 0) {
          b.vx += res.ux * boost * 0.45
          b.vy += Math.min(-boost * 0.9, res.uy * boost)
          spawnHitFX(res.cx, res.cy, '#9beeff', 0.75)
        }
      }
    }

    for (let i = 0; i < bumpers.length; i++) {
      const bp = bumpers[i]
      const dx = b.x - bp.x,
        dy = b.y - bp.y
      const dist = Math.hypot(dx, dy)
      const minDist = bp.r + b.r
      if (dist < minDist && dist > 1e-4) {
        const ux = dx / dist,
          uy = dy / dist
        b.x = bp.x + ux * (minDist + 0.5)
        b.y = bp.y + uy * (minDist + 0.5)
        const kickSpd = Math.max(560, Math.hypot(b.vx, b.vy) * 1.06)
        b.vx = ux * kickSpd
        b.vy = uy * kickSpd
        bp.pulse = 1
        state.shake = Math.max(state.shake, 0.2)
        state.combo++
        if (state.cores < 5 && ++state.cores === 5) {
          setMsg('星核就绪 · 击中两侧绿色靶块')
          targets.forEach((t) => {
            t.hit = false
            t.reset = 0
          })
        }
        state.comboTimer = 2.1
        const bonus = bp.pts + (state.combo >= 3 ? 250 : 0)
        addScore(
          bonus,
          bp.x,
          bp.y - 26,
          state.combo >= 3 ? `连击×${state.combo} +${bonus * state.mult}` : null,
          bp.glow,
        )
        spawnHitFX(bp.x + ux * bp.r, bp.y + uy * bp.r, bp.glow, state.combo >= 3 ? 1.45 : 1.15)
        // Electric arc to another bumper!
        const other = bumpers[(i + 1) % bumpers.length]
        arcs.push({ x1: bp.x, y1: bp.y, x2: other.x, y2: other.y, color: bp.glow, life: 0.22 })
        SFX.bumper(i, state.combo)
      }
    }

    for (const tg of targets) {
      if (tg.hit) continue
      const res = collideBallWithSegment(b, tg.x1, tg.y1, tg.x2, tg.y2, 0.85, 145, null)
      if (res.hit) {
        if (state.cores === 5 && state.frenzy <= 0 && ++state.marks === 2) {
          state.frenzy = 20
          setMsg('超频启动 · 全场三倍得分')
          SFX.warp()
        }
        tg.hit = true
        tg.flash = 1
        addScore(600, (tg.x1 + tg.x2) / 2, (tg.y1 + tg.y2) / 2 - 12, '命中 +600', '#69f0ae')
        spawnHitFX(res.cx, res.cy, '#69f0ae', 1.1)
        SFX.target()
        const bank = targets.filter((t) => t.bank === tg.bank)
        if (bank.every((t) => t.hit)) {
          bank.forEach((t) => (t.reset = 1.4))
          state.ballSaveTimer = Math.max(state.ballSaveTimer, 8)
          state.railFlash = 0.7
          addScore(2500, 207, 360, '靶组全破！+2,500', '#69f0ae')
          setMsg('靶组清空！已延长护球时间', 2.4)
          SFX.rankup()
        }
      }
    }

    for (const l of topLanes) {
      if (l.cd <= 0 && Math.hypot(b.x - l.x, b.y - l.y) < 16) {
        l.cd = 0.7
        l.lit = true
        addScore(350, l.x, l.y - 16, null, '#5ce1ff')
        spawnHitFX(l.x, l.y, '#5ce1ff', 0.85)
        SFX.lane()
        if (topLanes.every((x) => x.lit)) {
          const ladder = [1, 2, 3, 5, 8]
          const idx = ladder.indexOf(state.mult)
          state.mult = ladder[Math.min(ladder.length - 1, idx + 1)]
          topLanes.forEach((x) => (x.lit = false))
          state.railFlash = 1
          addScore(2000, 207, 175, `倍率提升 ${state.mult}x！`, '#ffbe5c')
          setMsg(`顶道全亮！得分倍率提升至 ${state.mult}x`, 2.6)
          SFX.rankup()
        }
      }
    }

    if (wormhole.cooldown <= 0 && Math.hypot(b.x - wormhole.x, b.y - wormhole.y) < wormhole.r + 4) {
      wormhole.holdTimer = 0.62
      setMsg('正在进入虫洞跃迁…', 1.2)
      spawnHitFX(wormhole.x, wormhole.y, '#7ceaff', 1.3)
      SFX.warp()
      break
    }

    if (
      Math.abs(b.x - spinner.x) < spinner.w / 2 &&
      Math.abs(b.y - spinner.y) < 8 &&
      Math.abs(b.vy) > 90
    ) {
      spinner.vel = Math.max(spinner.vel, Math.abs(b.vy) * 0.085)
    }

    if (b.x > 410 && b.y > 746) {
      state.fired = false
      b.y = 746
      b.vy = 0
      b.vx = 0
    }
  }

  // Automatic anti-stuck failsafe (guaranteed never softlocks!)
  if (!state.inShooter && Math.hypot(b.vx, b.vy) < 32) {
    state.stuckTimer += dt
    if (state.stuckTimer > 1.2) {
      b.vx = (207 - b.x) * 2.2 + (Math.random() - 0.5) * 140
      b.vy = -260
      state.stuckTimer = 0
      spawnHitFX(b.x, b.y, '#5ce1ff', 0.8)
      setMsg('自动防卡脱困！', 1.2)
    }
  } else {
    state.stuckTimer = 0
  }

  b.trail.push({ x: b.x, y: b.y, spd: Math.hypot(b.vx, b.vy) })
  if (b.trail.length > 16) b.trail.shift()

  // Drain
  if (b.y > TH + 24 && b.x < 405) {
    if (state.ballSaveTimer > 0) {
      SFX.warp()
      setMsg('护球启动 · 弹珠自动返航！', 2.2)
      resetBallToShooter(false)
      state.ballSaveTimer = 0
      state.plungerPull = 1
      state.autoLaunch = 0.35
    } else {
      SFX.drain()
      state.ballNum++
      if (state.ballNum > state.maxBalls) {
        state.gameOver = true
        showPanel()
      } else {
        setMsg(`第 ${state.ballNum} 颗弹珠准备就绪！`, 2.6)
        resetBallToShooter(true)
      }
      updateHUD()
    }
  }
}

function setFlipper(side, on) {
  const f = flippers.find((x) => x.side === side)
  if (!f || f.pressed === on) return
  f.pressed = on
  if (on && state.started && !state.paused && !state.gameOver && !state.bossOpen) {
    SFX.flipper(true)
    shiftLanes(side === 'L' ? -1 : 1)
  }
  document.getElementById(side === 'L' ? 'btn-left' : 'btn-right').classList.toggle('pressed', on)
}

// ==================== Boss Key Spreadsheet ====================
const EX_ROWS = [
  ['集群ID', '服务名称', '当前QPS', '峰值QPS', '建议实例', 'CPU均值', '备注'],
  ['CL-01', '接入网关集群', '14,200', '28,500', '24', '46.2%', '按Q1流量模型预留1.3x'],
  ['CL-02', '核心交易引擎', '8,640', '19,200', '18', '51.8%', '已启用多可用区双活'],
  ['CL-03', '风控实时特征', '11,050', '22,100', '16', '48.4%', '待验证冷启动耗时'],
  ['CL-04', '订单状态机', '6,920', '14,800', '12', '39.5%', '正常水位'],
  ['CL-05', '账单结算批处理', '—', '—', '8', '62.1%', '凌晨窗口弹性扩容'],
  ['CL-06', '消息推送中心', '19,400', '42,000', '20', '44.0%', '高峰期队列无积压'],
  ['CL-07', '指标监控采集', '32,000', '55,000', '14', '37.8%', '保留周期30天'],
  ['CL-08', '用户鉴权服务', '16,800', '34,200', '12', '33.6%', '缓存命中率98.4%'],
  ['CL-09', '搜索召回服务', '5,410', '11,900', '10', '52.9%', '计划升级索引分片'],
  ['CL-10', '报表异步导出', '420', '1,180', '6', '41.2%', '已完成内存限流'],
]
function buildExcel() {
  const tbody = document.getElementById('ex-tbody')
  const cols = ['A', 'B', 'C', 'D', 'E', 'F', 'G']
  for (let r = 0; r < 22; r++) {
    const tr = document.createElement('tr')
    if (r === 0) tr.className = 'hd'
    const rn = document.createElement('td')
    rn.className = 'rn'
    rn.textContent = r + 1
    tr.appendChild(rn)
    const row = EX_ROWS[r] || []
    for (let c = 0; c < 7; c++) {
      const td = document.createElement('td')
      td.textContent = row[c] || ''
      td.addEventListener('click', () => {
        tbody.querySelectorAll('.sel').forEach((x) => x.classList.remove('sel'))
        td.classList.add('sel')
        document.getElementById('ex-ref').textContent = `${cols[c]}${r + 1}`
        document.getElementById('ex-val').textContent = row[c] || ''
      })
      tr.appendChild(td)
    }
    tbody.appendChild(tr)
  }
}
function toggleBoss() {
  state.bossOpen = !state.bossOpen
  document.getElementById('boss-screen').classList.toggle('active', state.bossOpen)
  document.title = state.bossOpen ? 'Q1_系统容量评估表_v1.xlsx - Excel' : '星舰弹球 · Star Cadet 3D'
  document.getElementById('favicon').href = state.bossOpen
    ? "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='5' fill='%23217346'/%3E%3Ctext x='16' y='22' text-anchor='middle' font-size='18' font-family='Arial' font-weight='bold' fill='white'%3EX%3C/text%3E%3C/svg%3E"
    : "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%2310182b'/%3E%3Ccircle cx='16' cy='16' r='10' fill='url(%23g)'/%3E%3Ccircle cx='12.5' cy='12' r='3' fill='%23ffffff' opacity='.85'/%3E%3Cdefs%3E%3CradialGradient id='g' cx='35%25' cy='30%25'%3E%3Cstop offset='0%25' stop-color='%23ffffff'/%3E%3Cstop offset='55%25' stop-color='%237aa4cc'/%3E%3Cstop offset='100%25' stop-color='%23273d5e'/%3E%3C/radialGradient%3E%3C/defs%3E%3C/svg%3E"
}

// 以物理坐标绘制，静态球台只在插画加载完成时重绘。
const $ = (id) => document.getElementById(id)
const canvas = document.querySelector('canvas')
const c = canvas.getContext('2d')
c.scale(2, 2)
c.lineCap = c.lineJoin = 'round'
const art = new Image()
art.src = 'pinball.webp'
const cyan = '#54eaff',
  pink = '#ff5398',
  amber = '#ffcc57'
const tau = Math.PI * 2
function line(x, y, x2, y2, w, color) {
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(x2, y2)
  c.lineWidth = w
  c.strokeStyle = color
  c.stroke()
}
function disc(x, y, r, fill, border, width = 1) {
  c.beginPath()
  c.arc(x, y, r, 0, tau)
  if (fill) {
    c.fillStyle = fill
    c.fill()
  }
  if (border) {
    c.strokeStyle = border
    c.lineWidth = width
    c.stroke()
  }
}
function text(str, x, y, size, color = '#fff') {
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.font = '900 ' + size + 'px system-ui'
  c.lineWidth = 4
  c.strokeStyle = '#080f29cc'
  c.strokeText(str, x, y)
  c.fillStyle = color
  c.fillText(str, x, y)
}
function metal(x, y, r, colors) {
  const g = c.createLinearGradient(x, y - r, x, y + r)
  colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v))
  return g
}
const steel = ['#fff', '#a3c5ef', '#34466a', '#172042', '#a7d6ff']
function rivet(x, y, r = 5) {
  disc(x, y, r, metal(x, y, r, steel), '#080c26', 2)
  line(x - 2, y + 1, x + 2, y - 1, 1.4, '#13213a')
}
function rail(w, color) {
  const { x1: a, y1: b, x2: d, y2: e } = w
  line(a, b + 4, d, e + 4, 14, '#04091c')
  line(a, b, d, e, 11, '#415886')
  line(a, b, d, e, 8, '#0a2448')
  line(a, b, d, e, 4, color)
  line(a, b - 1, d, e - 1, 1.4, '#ffffffcf')
}
function arrow(x, y, angle, color) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.beginPath()
  c.moveTo(-9, 6)
  c.lineTo(0, -6)
  c.lineTo(9, 6)
  c.lineTo(0, 1)
  c.closePath()
  c.fillStyle = color
  c.fill()
  c.restore()
}
const base = document.createElement('canvas')
base.width = canvas.width
base.height = canvas.height
function bake() {
  c.fillStyle = '#080e24'
  c.fillRect(0, 0, TW, TH)
  c.save()
  c.beginPath()
  c.roundRect(7, 8, 448, 784, [210, 210, 34, 34])
  c.clip()
  if (art.naturalWidth) c.drawImage(art, 0, 0, TW, TH)
  c.fillStyle = '#08103533'
  c.fillRect(0, 0, TW, TH)
  c.fillStyle = '#070d24c9'
  c.fillRect(410, 204, 34, 574)
  for (let i = 0; i < 19; i++) line(420, 280 + i * 22, 434, 273 + i * 22, 2, '#344367')
  for (const mirror of [false, true]) {
    c.save()
    if (mirror) {
      c.translate(414, 0)
      c.scale(-1, 1)
    }
    c.beginPath()
    c.moveTo(74, 540)
    c.lineTo(134, 646)
    c.lineTo(74, 616)
    c.closePath()
    c.fillStyle = metal(0, 594, 53, ['#251143', '#c23475', '#382350'])
    c.fill()
    for (let i = 0; i < 3; i++) arrow(89 + i * 6, 584 + 13 * i, -0.45, '#ffc999')
    for (let i = 0; i < 5; i++) arrow(49, 544 + i * 18, Math.PI, cyan + '99')
    c.restore()
  }
  for (const w of walls) {
    rail(w, w.kind.startsWith('sling') ? pink : w.kind === 'post' ? amber : cyan)
  }
  for (const w of walls)
    if (w.kind === 'slingSide' || w.kind === 'guide' || w.kind === 'post') {
      rivet(w.x1, w.y1)
      rivet(w.x2, w.y2)
    }
  for (let i = 0; i < 2; i++) {
    const x = i ? 363 : 51
    for (let j = 0; j < 6; j++) disc(x, 666 + j * 13, 3.5, j % 2 ? cyan : amber)
    rivet(x, 763, 9)
  }
  text('S T A R   C A D E T', 220, 83, 19, '#ffe5a3')
  for (let i = 0; i < 4; i++) arrow(207, 560 + i * 19, 0, '#ffffff4a')
  c.restore()
  base.getContext('2d').drawImage(canvas, 0, 0)
}
art.onload = bake
bake()

function drawBumper(bp, t) {
  const { x, y, color, glow, pulse } = bp
  c.save()
  c.translate(x, y)
  c.scale(1 + pulse * 0.14, 1 + pulse * 0.14)
  disc(0, 6, 34, '#020615a0')
  disc(0, 3, 31, metal(0, 2, 32, steel), '#070921', 2)
  disc(0, 0, 28, '#121935', color, 3)
  for (let i = 0; i < 12; i++) {
    c.rotate(tau / 12)
    line(0, 23, 0, 26, 2.8, i % 3 === 0 ? glow : color)
  }
  disc(0, -1, 20, metal(0, 0, 20, [glow, color, '#3a153c']), glow, 2)
  c.rotate(0.1 * Math.sin(t * 3))
  c.beginPath()
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 7 : 15
    c.lineTo(Math.sin((i * Math.PI) / 5) * r, -Math.cos((i * Math.PI) / 5) * r)
  }
  c.fillStyle = '#fff3cb'
  c.fill()
  if (pulse > 0) {
    c.globalAlpha = pulse * 0.8
    disc(0, 0, 30, glow)
  }
  c.restore()
}
function paddle(f) {
  c.save()
  c.translate(f.px, f.py)
  c.rotate(f.angle)
  const color = f.side === 'L' ? cyan : pink
  line(0, 3, 70, 3, 21, '#05091c')
  line(0, 0, 70, 0, 19, color)
  line(0, 0, 70, 0, 14, metal(0, 0, 8, ['#fff', '#fff5dd', '#92a9cb']))
  line(16, 0, 59, 0, 4, '#274078')
  rivet(0, 0, 8)
  c.restore()
}
function paint(t) {
  c.save()
  if (state.shake > 0.01 && !reduceMotion) c.translate(Math.sin(t * 90) * state.shake * 5, 0)
  c.drawImage(base, 0, 0, TW, TH)
  if (state.railFlash > 0 && !reduceMotion) {
    c.globalAlpha = state.railFlash
    for (const w of walls) rail(w, '#fff')
    c.globalAlpha = 1
  }
  for (const w of walls) if (w.flash > 0) rail(w, '#fff')
  for (const l of topLanes) {
    disc(l.x, l.y, 17, l.lit ? '#ffad36' : '#0c183a', l.lit ? '#fff6b7' : '#6281b3', 2)
    text(l.label, l.x, l.y, 19, l.lit ? '#fff' : '#a9bddd')
  }
  for (const bp of bumpers) drawBumper(bp, t)
  for (const tg of targets) {
    const { x1, y1, x2, y2 } = tg
    line(x1, y1, x2, y2, 15, '#091324')
    line(x1, y1, x2, y2, 10, tg.hit ? '#273249' : '#22f2b4')
    if (!tg.hit) line(x1, y1, x2, y2, 3, '#e4ffca')
    if (state.cores === 5 && !tg.hit && state.frenzy <= 0) {
      arrow(x1 + (x1 < 200 ? 27 : -27), y1 + 13, x1 < 200 ? -Math.PI / 2 : Math.PI / 2, '#fff')
    }
  }
  const { x, y } = wormhole
  disc(x, y, 20, '#060619', '#ae86ff', 3)
  for (let i = 0; i < 3; i++) {
    const a = i * 2.094 + t * 3
    for (let j = 0; j < 12; j++)
      disc(
        x + (17 - j) * Math.cos(a + j * 0.15),
        y + (17 - j) * Math.sin(a + j * 0.15),
        2 - j * 0.1,
        '#9e88ff',
      )
  }
  line(49, 252, 79, 252, 4, '#d1dcff')
  line(54, 252, 74, 252, 2 + 10 * Math.abs(Math.cos(spinner.angle)), amber)
  for (const f of flippers) paddle(f)
  const power = state.plungerPull
  if (state.inShooter && !state.fired) {
    line(427, 716, 427, 358, 9, '#233559')
    line(427, 716, 427, 716 - 358 * power, 9, cyan)
    line(427, 716 - 358 * 0.72, 427, 716 - 358 * 0.86, 9, precise() ? '#fff' : amber)
    for (let j = 0; j < 4; j++) arrow(427, 237 + j * 22, 0, cyan)
  }
  if (state.ballSaveTimer > 0) {
    line(147, 770, 267, 770, 5, '#28dae6')
    text('护球 ' + Math.ceil(state.ballSaveTimer) + 's', 207, 769, 15)
  }
  if (state.combo > 1) text('连击 ×' + state.combo, 207, 606, 22, amber)
  if (state.frenzy > 0) text('OVERDRIVE', 207, 546, 23, pink)
  for (const a of arcs) line(a.x1, a.y1, a.x2, a.y2, 2, a.color)
  for (const s of sparks) disc(s.x, s.y, s.r, s.color)
  for (const s of shockwaves) {
    c.globalAlpha = s.alpha
    disc(s.x, s.y, s.r, null, s.color, 3)
  }
  for (const s of flares) {
    c.globalAlpha = s.life * 2
    disc(s.x, s.y, s.r, s.color)
  }
  const b = state.ball
  b.trail.forEach((p, i) => {
    c.globalAlpha = i * 0.033
    disc(p.x, p.y, 2 + i * 0.5, state.frenzy > 0 ? amber : cyan)
  })
  c.globalAlpha = 1
  disc(b.x, b.y + 4, 14, '#04071cba')
  disc(b.x, b.y, 12, metal(b.x, b.y, 12, ['#fff', '#b1edff', '#315084', '#cceaff']), '#fff', 2)
  disc(b.x - 4, b.y - 5, 4, 'white')
  for (const a of callouts.slice(-4)) {
    c.globalAlpha = Math.min(1, a.life * 3)
    text(a.text, Math.max(96, Math.min(351, a.x)), a.y, 16 * a.scale, a.color)
  }
  c.restore()
}

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
const precise = () => state.plungerPull >= 0.72 && state.plungerPull <= 0.86
const multiplier = () => state.mult * (state.frenzy > 0 ? 3 : 1)
function setMsg(message, duration = 2) {
  state.message = message
  state.msgTimer = duration
}
function label(id, value) {
  if ($(id).textContent !== value) $(id).textContent = value
}
function updateHUD() {
  label('score', String(state.score).padStart(6, '0'))
  label('best', state.best.toLocaleString())
  label('balls', '第 ' + Math.min(state.ballNum, 3) + ' / 3 球')
  label('mult', '×' + multiplier())
  label(
    'mission',
    state.frenzy > 0
      ? '超频剩余 ' + Math.ceil(state.frenzy) + ' 秒'
      : state.cores === 5
        ? '击中侧靶  ' + state.marks + ' / 2'
        : '撞击星核  ' + state.cores + ' / 5',
  )
  const idle = state.inShooter && !state.fired && !state.autoLaunch
  const cool = !idle && state.nudgeCooldown > 0
  $('btn-launch').classList.toggle('cool', cool)
  label('btn-launch', idle ? '蓄力发射' : cool ? state.nudgeCooldown.toFixed(1) + ' s' : '轻推')
  label(
    'message',
    state.plungerHolding
      ? '松手发射 · ' + Math.round(state.plungerPull * 100) + '%'
      : state.msgTimer > 0
        ? state.message
        : idle
          ? '按住发射，蓄力到金色区松手'
          : '点击左右半屏控制挡板 · ' + RANKS[state.rankIdx].label,
  )
}

const held = new Map()
function press(id, key) {
  if (state.paused || state.gameOver || state.bossOpen || held.has(id)) return
  held.set(id, key)
  if (key === 'L' || key === 'R') setFlipper(key, true)
  else if (key === 'fire' && state.inShooter && !state.fired && !state.autoLaunch)
    state.plungerHolding = true
  else nudgeTable()
}
function release(id, cancel = false) {
  const key = held.get(id)
  held.delete(id)
  if (!key || [...held.values()].includes(key)) return
  if (key === 'L' || key === 'R') setFlipper(key, false)
  if (key === 'fire' && state.plungerHolding) {
    state.plungerHolding = false
    if (cancel) state.plungerPull = 0
    else launchBall()
  }
}
function clearInput() {
  for (const id of held.keys()) release(id, true)
}
for (const [el, key] of [
  [canvas, null],
  [$('btn-left'), 'L'],
  [$('btn-right'), 'R'],
  [$('btn-launch'), 'fire'],
]) {
  el.onpointerdown = (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    el.setPointerCapture(e.pointerId)
    press(e.pointerId, key || (e.clientX < innerWidth / 2 ? 'L' : 'R'))
  }
  el.onpointerup = (e) => release(e.pointerId)
  el.onpointercancel = el.onlostpointercapture = (e) => release(e.pointerId, true)
}
function showPanel() {
  clearInput()
  state.paused = true
  $('heading').textContent = state.gameOver ? '航行结束' : '星舰弹球'
  $('result').textContent = RANKS[state.rankIdx].label + ' · ' + state.score.toLocaleString() + ' 分'
  $('btn-play').textContent = state.gameOver ? '再来一局' : '继续游戏'
  $('restart').hidden = state.gameOver
  $('overlay').hidden = false
}
function resume() {
  if (state.gameOver) startNewGame()
  state.paused = false
  $('overlay').hidden = true
}
function toggleSound() {
  SFX.on = !SFX.on
  $('sound').setAttribute('aria-pressed', String(SFX.on))
  $('wave').setAttribute('d', SFX.on ? 'M16 9q3 3 0 6M19 6q6 6 0 12' : 'm16 10 5 5m0-5-5 5')
  if (SFX.on) SFX.lane()
}
$('sound').onclick = toggleSound
$('btn-play').onclick = resume
$('pause').onclick = showPanel
$('restart').onclick = startNewGame
const keys = {
  KeyA: 'L',
  KeyZ: 'L',
  ArrowLeft: 'L',
  KeyD: 'R',
  Slash: 'R',
  ArrowRight: 'R',
  Space: 'fire',
  ArrowDown: 'fire',
  KeyW: 'push',
  ArrowUp: 'push',
}
window.onkeydown = (e) => {
  if (keys[e.code] || e.code === 'Escape') e.preventDefault()
  if (e.repeat) return
  if (e.code === 'KeyB' || e.code === 'Escape') {
    clearInput()
    toggleBoss()
    return
  }
  if (state.bossOpen) return
  if (e.code === 'KeyM') toggleSound()
  if (e.code === 'KeyP') state.paused ? resume() : showPanel()
  if (state.paused && e.code === 'Space') return resume()
  if (keys[e.code]) press(e.code, keys[e.code])
}
window.onkeyup = (e) => release(e.code)
function suspend() {
  clearInput()
  if ((state.fired || state.autoLaunch) && !state.paused && !state.bossOpen) showPanel()
}
window.onblur = suspend
document.onvisibilitychange = () => {
  if (document.hidden) suspend()
}
window.oncontextmenu = (e) => e.preventDefault()
function effects(dt) {
  for (const s of sparks) {
    s.x += s.vx * dt
    s.y += s.vy * dt
    s.vy += 400 * dt
  }
  for (const s of callouts) s.y -= dt * 50
  for (const pool of [sparks, callouts, arcs, flares]) {
    for (let i = pool.length - 1; i >= 0; i--) if ((pool[i].life -= dt) <= 0) pool.splice(i, 1)
  }
  for (let i = shockwaves.length - 1; i >= 0; i--) {
    const s = shockwaves[i]
    s.r += s.maxR * dt * 3
    if ((s.alpha -= dt * 3) <= 0) shockwaves.splice(i, 1)
  }
}
let last = performance.now(),
  remaining = 0
function loop(now) {
  if (!state.paused && !state.bossOpen) {
    if (!state.fired && !state.plungerHolding && !state.autoLaunch && !held.size && now - last < 32)
      return requestAnimationFrame(loop)
    remaining += Math.min(0.05, (now - last) / 1000)
    while (remaining >= 1 / 60) {
      stepPhysics(1 / 60)
      effects(1 / 60)
      remaining -= 1 / 60
    }
    updateHUD()
    paint(now / 1000)
  }
  last = now
  requestAnimationFrame(loop)
}
buildExcel()
startNewGame()
requestAnimationFrame(loop)
