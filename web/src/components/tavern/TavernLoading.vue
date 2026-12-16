<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { preloadAstralAssets, useAstralAssets } from '@/lib/astralAssets'

const props = defineProps<{ slow?: boolean; revealing?: boolean }>()
const { astralAssets, astralBackgroundStyle } = useAstralAssets()
const emit = defineEmits<{ (event: 'retry'): void }>()

const rootRef = ref<HTMLElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const elapsed = ref(0)
const particleCount = ref(0)
let ticker: number | undefined
let startedAt = 0

const title = computed(() => {
  if (props.slow) return '星界通道仍在连接'
  const t = elapsed.value
  if (t < 2) return '正在唤醒星门'
  if (t < 4) return '正在寻找你的秘境'
  if (t < 6) return '正在稳定星界通道'
  if (t < 8) return '星门即将开启'
  return '正在等待最后的回应'
})

const subtitle = computed(() => {
  if (props.slow) return '连接时间较长，星门仍在等待回应'
  const t = elapsed.value
  if (t < 2) return '星界的微光正在汇聚'
  if (t < 4) return '引导者正在为你指引方向'
  if (t < 6) return '星轨正在与此界同步'
  if (t < 8) return '请稍候，旅人'
  return '远方的世界即将显现'
})

function syncElapsed() {
  elapsed.value = Math.floor((Date.now() - startedAt) / 1000)
}

function restart() {
  void preloadAstralAssets(true)
  startedAt = Date.now()
  elapsed.value = 0
}

function retry() {
  restart()
  emit('retry')
}

watch(
  () => props.slow,
  (isSlow) => {
    if (!isSlow) restart()
  },
)

/* ---------- 星尘粒子：桌面与移动端数量分级，弱设备/减少动态效果直接关闭 ---------- */
type Particle = {
  x: number
  y: number
  vx: number
  vy: number
  r: number
  phase: number
  twinkle: number
  drift: number
  base: number
  color: [number, number, number]
}

const PALETTE: Array<[number, number, number]> = [
  [255, 232, 184],
  [232, 229, 255],
  [205, 178, 255],
  [255, 240, 206],
  [188, 165, 255],
]

let raf: number | undefined
let resizeObserver: ResizeObserver | undefined
let ctx: CanvasRenderingContext2D | null = null
let particles: Particle[] = []
let canvasW = 0
let canvasH = 0
let lastFrame = 0
let motionQuery: MediaQueryList | undefined

function canAnimateParticles() {
  if (motionQuery?.matches) return false
  const cores = navigator.hardwareConcurrency ?? 8
  return cores > 2
}

function buildParticles(w: number, h: number) {
  const mobile = w <= 700
  const count = mobile ? 20 : 46
  particles = Array.from({ length: count }, () => ({
    x: Math.random() * w,
    y: h * (0.12 + Math.random() * 0.88),
    vx: (Math.random() - 0.5) * 3.5,
    vy: (mobile ? 5 : 7) + Math.random() * (mobile ? 8 : 12),
    r: 0.7 + Math.random() * 1.7,
    phase: Math.random() * Math.PI * 2,
    twinkle: 0.0009 + Math.random() * 0.0018,
    drift: 3 + Math.random() * 7,
    base: 0.24 + Math.random() * 0.46,
    color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
  }))
  particleCount.value = count
}

function drawParticles(now: number) {
  if (!ctx) return
  const dt = Math.min(Math.max((now - lastFrame) / 1000, 0), 0.05)
  lastFrame = now
  ctx.clearRect(0, 0, canvasW, canvasH)
  ctx.globalCompositeOperation = 'lighter'
  for (const p of particles) {
    p.y -= p.vy * dt
    p.x += (p.vx + Math.sin(now * 0.0004 + p.phase) * p.drift) * dt
    if (p.y < -12) {
      p.y = canvasH + 12 + Math.random() * 28
      p.x = Math.random() * canvasW
    }
    if (p.x < -18) p.x = canvasW + 18
    else if (p.x > canvasW + 18) p.x = -18
    const twinkle = 0.55 + 0.45 * Math.sin(now * p.twinkle + p.phase)
    const alpha = Math.max(0.08, Math.min(0.9, p.base * twinkle))
    const [red, green, blue] = p.color
    ctx.fillStyle = `rgba(${red},${green},${blue},${alpha.toFixed(3)})`
    ctx.beginPath()
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2)
    ctx.fill()
  }
  raf = window.requestAnimationFrame(drawParticles)
}

function resizeCanvas() {
  const canvas = canvasRef.value
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  if (rect.width < 2 || rect.height < 2) return
  canvasW = rect.width
  canvasH = rect.height
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = Math.round(canvasW * dpr)
  canvas.height = Math.round(canvasH * dpr)
  ctx = canvas.getContext('2d')
  if (!ctx) {
    particleCount.value = 0
    return
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  buildParticles(canvasW, canvasH)
}

function stopParticles() {
  if (raf !== undefined) {
    window.cancelAnimationFrame(raf)
    raf = undefined
  }
  resizeObserver?.disconnect()
  resizeObserver = undefined
  ctx = null
  particles = []
  particleCount.value = 0
}

function initParticles() {
  if (!canAnimateParticles()) {
    stopParticles()
    return
  }
  const canvas = canvasRef.value
  if (!canvas) return
  resizeCanvas()
  if (!ctx) return
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => {
      const rect = canvas.getBoundingClientRect()
      if (rect.width < 2 || rect.height < 2) return
      if (Math.abs(rect.width - canvasW) > 1 || Math.abs(rect.height - canvasH) > 1) resizeCanvas()
    })
    resizeObserver.observe(canvas)
  }
  lastFrame = performance.now()
  raf = window.requestAnimationFrame(drawParticles)
}

function onMotionChange() {
  if (motionQuery?.matches) stopParticles()
}

onMounted(() => {
  restart()
  ticker = window.setInterval(syncElapsed, 500)
  motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
  motionQuery.addEventListener?.('change', onMotionChange)
  initParticles()
})

onBeforeUnmount(() => {
  window.clearInterval(ticker)
  motionQuery?.removeEventListener?.('change', onMotionChange)
  stopParticles()
})
</script>

<template>
  <div
    ref="rootRef"
    class="astral-loading"
    :class="{ 'is-slow': slow, 'is-reveal': revealing }"
    data-testid="tavern-loading"
    :data-particles="particleCount"
    :data-revealing="revealing ? '1' : '0'"
    :style="astralBackgroundStyle"
  >
    <div class="astral-loading__world" aria-hidden="true">
      <div class="astral-loading__art"></div>
      <div class="astral-loading__shade"></div>
      <div class="astral-loading__stars"></div>

      <div class="astral-loading__pulse"></div>

      <div class="astral-loading__rings">
        <img class="astral-ring astral-ring--outer" :src="astralAssets.ring" alt="" draggable="false" />
        <img class="astral-ring astral-ring--inner" :src="astralAssets.ring" alt="" draggable="false" />
      </div>

      <div class="astral-loading__gate">
        <img :src="astralAssets.gate" alt="" draggable="false" />
      </div>

      <div class="astral-loading__guide-stage">
        <span class="astral-loading__guide-rim"></span>
        <div class="astral-loading__guide-float">
          <img class="astral-loading__guide" :src="astralAssets.guide" alt="" draggable="false" />
        </div>
      </div>

      <div class="astral-loading__stardust">
        <img class="astral-loading__stardust-img" :src="astralAssets.stardust" alt="" draggable="false" />
        <img class="astral-loading__stardust-img astral-loading__stardust-img--alt" :src="astralAssets.stardust" alt="" draggable="false" />
      </div>

      <canvas ref="canvasRef" class="astral-loading__canvas" data-testid="tavern-particles"></canvas>
      <div class="astral-loading__grain"></div>
    </div>

    <div class="astral-loading__content">
      <div class="astral-loading__eyebrow" aria-hidden="true">
        <span></span> MOEBLOG · PRIVATE DIMENSION <span></span>
      </div>

      <div class="astral-loading__heading" aria-hidden="true">
        <img class="astral-loading__emblem" :src="astralAssets.emblem" alt="" draggable="false" />
        <h2>星月秘境</h2>
        <p>ASTRAL SANCTUARY</p>
      </div>

      <div class="astral-loading__status">
        <div class="astral-loading__seal" aria-hidden="true">
          <span class="seal-ring seal-ring--one"></span>
          <span class="seal-ring seal-ring--two"></span>
          <img class="seal-emblem" :src="astralAssets.emblem" alt="" draggable="false" />
        </div>

        <div class="astral-loading__message" role="status" aria-live="polite" aria-atomic="true">
          <h3>{{ title }}</h3>
          <p>{{ subtitle }}</p>
        </div>

        <div class="astral-loading__progress" aria-hidden="true"><i></i></div>

        <div class="astral-loading__foot">
          <span aria-hidden="true">✦ 星轨同步</span>
          <span aria-hidden="true">月光指引</span>
          <span class="astral-loading__elapsed" data-testid="tavern-elapsed" aria-hidden="true">{{ elapsed }}s</span>
        </div>

        <button
          v-if="slow"
          class="astral-loading__retry"
          type="button"
          data-testid="tavern-retry"
          @click="retry"
        >
          重新连接
        </button>
      </div>

      <div class="astral-loading__corner astral-loading__corner--tl" aria-hidden="true">✧</div>
      <div class="astral-loading__corner astral-loading__corner--tr" aria-hidden="true">☾</div>
      <div class="astral-loading__corner astral-loading__corner--bl" aria-hidden="true">✦</div>
      <div class="astral-loading__corner astral-loading__corner--br" aria-hidden="true">✧</div>
    </div>

    <div v-if="revealing" class="astral-loading__reveal" data-testid="tavern-reveal" aria-hidden="true">
      <div class="reveal-core"></div>
      <div class="reveal-ring reveal-ring--one"></div>
      <div class="reveal-ring reveal-ring--two"></div>
      <div class="reveal-bursts">
        <span v-for="n in 14" :key="n" :style="{ '--n': n }"></span>
      </div>
      <div class="reveal-light">
        <img :src="astralAssets.portalLight" alt="" draggable="false" />
      </div>
      <div class="reveal-flash"></div>
    </div>
  </div>
</template>

<style scoped>
.astral-loading {
  --ink: #08091b;
  --gold: #d9b978;
  --gold-hi: #fff0ce;
  --moon: #e8e5ff;
  --violet: #8d79c9;
  position: absolute;
  z-index: 2;
  inset: 0;
  overflow: hidden;
  isolation: isolate;
  color: #f6edff;
  background: var(--ink);
  font-family: inherit;
}

.astral-loading.is-reveal {
  pointer-events: none;
}

.astral-loading__world {
  position: absolute;
  inset: 0;
  overflow: hidden;
  transform-origin: 50% 48%;
  will-change: transform, opacity, filter;
}

.astral-loading__art {
  position: absolute;
  inset: -3%;
  background-image: var(--astral-scene-desktop);
  background-position: center;
  background-size: cover;
  transform: scale(1.045);
  animation: astral-drift 24s ease-in-out infinite alternate;
  will-change: transform;
}

.astral-loading__shade {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(90deg, rgba(8, 9, 27, 0.78) 0%, rgba(13, 10, 34, 0.34) 32%, rgba(13, 10, 34, 0.06) 58%, rgba(8, 9, 27, 0.24) 100%),
    linear-gradient(180deg, rgba(8, 9, 27, 0.46) 0%, transparent 22%),
    linear-gradient(0deg, rgba(8, 9, 27, 0.82) 0%, rgba(8, 9, 27, 0.28) 28%, transparent 54%),
    radial-gradient(ellipse at 50% 47%, transparent 32%, rgba(6, 5, 22, 0.42) 100%);
}

.astral-loading__stars {
  position: absolute;
  inset: -6%;
  background: var(--astral-stardust) center / cover;
  mix-blend-mode: screen;
  opacity: 0.62;
  animation: star-pan 32s ease-in-out infinite alternate;
  will-change: transform;
}

.astral-loading__stars::after {
  position: absolute;
  inset: 5%;
  background: var(--astral-stardust) center / cover;
  content: '';
  mix-blend-mode: screen;
  opacity: 0.45;
  transform: rotate(180deg) scale(1.35);
}

.astral-loading__pulse {
  position: absolute;
  top: 44%;
  left: 50%;
  width: min(64vmin, 640px);
  aspect-ratio: 1;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255, 240, 206, 0.32) 0%, rgba(188, 160, 255, 0.15) 38%, transparent 70%);
  mix-blend-mode: screen;
  opacity: 0.45;
  transform: translate(-50%, -50%);
  animation: gate-pulse 6s ease-in-out infinite;
  will-change: transform, opacity;
}

.astral-loading__rings {
  position: absolute;
  top: 44%;
  left: 50%;
  width: min(68vmin, 660px);
  aspect-ratio: 1;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.astral-ring {
  position: absolute;
  top: 50%;
  left: 50%;
  display: block;
  max-width: none;
  pointer-events: none;
  user-select: none;
  mix-blend-mode: screen;
  will-change: transform;
}

.astral-ring--outer {
  width: 100%;
  height: 100%;
  opacity: 0.56;
  filter: drop-shadow(0 0 14px rgba(217, 185, 120, 0.35));
  animation: ring-spin 58s linear infinite;
}

.astral-ring--inner {
  width: 66%;
  height: 66%;
  opacity: 0.38;
  animation: ring-spin 42s linear infinite reverse;
}

.astral-loading__gate {
  position: absolute;
  top: 44%;
  left: 50%;
  width: min(52vmin, 520px);
  aspect-ratio: 1;
  opacity: 0.2;
  mix-blend-mode: screen;
  transform: translate(-50%, -50%);
  animation: gate-breathe 7s ease-in-out infinite alternate;
  will-change: transform, opacity;
}

.astral-loading__gate img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.astral-loading__guide-stage {
  position: absolute;
  bottom: 27.5%;
  left: 50%;
  height: 31%;
  aspect-ratio: 949 / 1417;
  transform: translateX(-50%);
  pointer-events: none;
}

.astral-loading__guide-rim {
  position: absolute;
  inset: -18% -34% -6%;
  border-radius: 50%;
  background: radial-gradient(ellipse at 50% 44%, rgba(205, 186, 255, 0.34) 0%, rgba(180, 155, 255, 0.16) 38%, transparent 70%);
  filter: blur(6px);
  mix-blend-mode: screen;
  opacity: 0.72;
  animation: rim-pulse 6.2s ease-in-out infinite;
}

.astral-loading__guide-float {
  position: relative;
  width: 100%;
  height: 100%;
  animation: guide-float 5.4s ease-in-out infinite;
  will-change: transform;
}

.astral-loading__guide {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: center bottom;
  transform-origin: 50% 94%;
  filter: drop-shadow(0 0 14px rgba(216, 200, 255, 0.36));
  animation: guide-sway 6.4s ease-in-out infinite alternate;
  will-change: transform;
}

.astral-loading__stardust {
  position: absolute;
  inset: -4%;
  pointer-events: none;
  mix-blend-mode: screen;
}

.astral-loading__stardust-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0.68;
  animation: stardust-drift 26s ease-in-out infinite alternate;
  will-change: transform;
}

.astral-loading__stardust-img--alt {
  opacity: 0.36;
  transform: scale(1.35) rotate(140deg);
  animation: stardust-drift-alt 34s ease-in-out infinite alternate;
}

.astral-loading__canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  mix-blend-mode: screen;
  opacity: 0.9;
}

.astral-loading__grain {
  position: absolute;
  inset: 0;
  opacity: 0.2;
  pointer-events: none;
  background-image:
    radial-gradient(1px 1px at 12% 22%, #fff 50%, transparent 100%),
    radial-gradient(1px 1px at 72% 18%, #ffe7b1 50%, transparent 100%),
    radial-gradient(1.5px 1.5px at 88% 62%, #e6c9ff 50%, transparent 100%),
    radial-gradient(1px 1px at 36% 76%, #fff 50%, transparent 100%);
  background-size: 260px 220px, 340px 290px, 410px 350px, 300px 270px;
  animation: star-drift 32s linear infinite;
}

.astral-loading__content {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: space-between;
  padding: clamp(26px, 5vw, 68px);
  text-shadow: 0 2px 18px #090414;
}

.astral-loading__eyebrow {
  display: flex;
  align-items: center;
  gap: 12px;
  color: #e7d4ff;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.28em;
}

.astral-loading__eyebrow span {
  width: 24px;
  height: 1px;
  background: linear-gradient(90deg, transparent, #e8c98d);
}

.astral-loading__heading {
  margin-top: clamp(10px, 4vh, 44px);
}

.astral-loading__emblem {
  display: block;
  width: clamp(30px, 3.4vw, 42px);
  height: auto;
  margin-bottom: 12px;
  filter: drop-shadow(0 0 14px rgba(255, 240, 206, 0.42));
}

.astral-loading__heading h2 {
  margin: 0;
  color: #fff5e8;
  font-family: Georgia, 'Noto Serif SC', serif;
  font-size: clamp(32px, 5vw, 58px);
  font-weight: 500;
  letter-spacing: 0.22em;
}

.astral-loading__heading p {
  margin: 12px 0 0;
  color: #d8c3ef;
  font-size: 10px;
  letter-spacing: 0.42em;
}

.astral-loading__status {
  width: min(390px, 48vw);
  margin-top: auto;
  margin-bottom: clamp(12px, 4vh, 42px);
  padding: 22px 24px 18px;
  border-left: 1px solid rgba(237, 210, 160, 0.55);
  background: linear-gradient(90deg, rgba(14, 8, 34, 0.58), rgba(14, 8, 34, 0.1));
  backdrop-filter: blur(3px);
}

.astral-loading__seal {
  position: relative;
  display: grid;
  width: 42px;
  height: 42px;
  margin-bottom: 17px;
  place-items: center;
  color: #f2d79e;
}

.seal-ring {
  position: absolute;
  inset: 2px;
  border: 1px solid rgba(240, 213, 157, 0.65);
  border-radius: 50%;
  animation: seal-turn 9s linear infinite;
}

.seal-ring--two {
  inset: 8px;
  border-style: dotted;
  animation-direction: reverse;
  animation-duration: 13s;
}

.seal-emblem {
  display: block;
  width: 26px;
  height: auto;
  filter: drop-shadow(0 0 10px rgba(255, 240, 206, 0.5));
}

.astral-loading__status h3 {
  margin: 0;
  color: #fff0dc;
  font-family: 'Noto Serif SC', Georgia, serif;
  font-size: clamp(17px, 2vw, 22px);
  font-weight: 500;
  letter-spacing: 0.12em;
}

.astral-loading__status p {
  margin: 9px 0 18px;
  color: rgba(237, 224, 250, 0.78);
  font-size: 12px;
  line-height: 1.7;
  letter-spacing: 0.06em;
}

.astral-loading__progress {
  height: 2px;
  overflow: hidden;
  background: rgba(232, 213, 255, 0.19);
}

.astral-loading__progress i {
  display: block;
  width: 36%;
  height: 100%;
  background: linear-gradient(90deg, transparent, #e5c8ff, #f7dfa6, transparent);
  filter: drop-shadow(0 0 5px #dfbfff);
  animation: progress-flow 2.6s ease-in-out infinite;
}

.astral-loading__foot {
  display: flex;
  gap: 22px;
  margin-top: 13px;
  color: rgba(228, 207, 246, 0.7);
  font-size: 10px;
  letter-spacing: 0.12em;
}

.astral-loading__elapsed {
  margin-left: auto;
  color: rgba(238, 218, 176, 0.72);
  font-variant-numeric: tabular-nums;
}

.astral-loading__retry {
  display: inline-flex;
  min-height: 38px;
  align-items: center;
  justify-content: center;
  margin-top: 16px;
  padding: 0 20px;
  border: 1px solid rgba(242, 215, 164, 0.65);
  border-radius: 999px;
  color: #fff2dc;
  background: rgba(240, 213, 157, 0.14);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.14em;
  cursor: pointer;
  transition:
    background 0.2s ease,
    border-color 0.2s ease;
}

.astral-loading__retry:hover {
  border-color: rgba(242, 215, 164, 0.9);
  background: rgba(240, 213, 157, 0.26);
}

.astral-loading__retry:focus-visible {
  outline: 2px solid #f7dfa6;
  outline-offset: 3px;
}

.astral-loading__corner {
  position: absolute;
  color: rgba(242, 215, 164, 0.75);
  font-size: 18px;
}

.astral-loading__corner--tl {
  top: 20px;
  left: 22px;
}

.astral-loading__corner--tr {
  top: 20px;
  right: 22px;
}

.astral-loading__corner--bl {
  bottom: 20px;
  left: 22px;
}

.astral-loading__corner--br {
  right: 22px;
  bottom: 20px;
}

/* ---------- 成功揭幕：Portal Revelation ---------- */
.astral-loading__reveal {
  position: absolute;
  z-index: 3;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
}

.reveal-core {
  position: absolute;
  top: 44%;
  left: 50%;
  width: 38vmin;
  aspect-ratio: 1;
  border-radius: 50%;
  background: radial-gradient(circle, #ffffff 0%, #fff5dc 12%, rgba(217, 197, 255, 0.55) 34%, transparent 68%);
  opacity: 0;
  transform: translate(-50%, -50%) scale(0.35);
}

.reveal-ring {
  position: absolute;
  top: 44%;
  left: 50%;
  aspect-ratio: 1;
  border: 2px solid rgba(255, 240, 206, 0.9);
  border-radius: 50%;
  box-shadow:
    0 0 28px rgba(201, 178, 255, 0.7),
    inset 0 0 24px rgba(255, 240, 206, 0.35);
  opacity: 0;
  transform: translate(-50%, -50%) scale(0.4);
}

.reveal-ring--one {
  width: 38vmin;
}

.reveal-ring--two {
  width: 56vmin;
  border-width: 1px;
  border-style: dashed;
  border-color: rgba(255, 240, 206, 0.72);
}

.reveal-bursts {
  position: absolute;
  inset: 0;
}

.reveal-bursts span {
  position: absolute;
  top: 44%;
  left: 50%;
  width: 4px;
  height: 4px;
  margin: -2px;
  border-radius: 50%;
  background: #fff0ce;
  box-shadow: 0 0 10px #f5d9a0, 0 0 22px rgba(201, 178, 255, 0.7);
  opacity: 0;
  transform: translate(-50%, -50%) rotate(calc(var(--n) * 25.7deg)) translateY(0) scale(0.6);
}

.reveal-light {
  position: absolute;
  inset: 0;
  mix-blend-mode: screen;
  opacity: 0;
  transform-origin: 50% 44%;
}

.reveal-light img {
  position: absolute;
  top: 44%;
  left: 50%;
  display: block;
  width: 140%;
  max-width: none;
  height: auto;
  transform: translate(-50%, -50%);
}

.reveal-flash {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 50% 44%, rgba(255, 250, 240, 0.95) 0%, rgba(220, 205, 255, 0.55) 26%, transparent 62%);
  mix-blend-mode: screen;
  opacity: 0;
}

.is-reveal .astral-loading__world {
  animation: reveal-world 1.6s ease both;
}

.is-reveal .astral-loading__content {
  animation: reveal-content 1.6s ease both;
}

.is-reveal .reveal-core {
  animation: reveal-core 1.6s ease-out both;
}

.is-reveal .reveal-ring--one {
  animation: reveal-ring 1.6s ease-out both;
}

.is-reveal .reveal-ring--two {
  animation: reveal-ring-wide 1.6s ease-out both;
}

.is-reveal .reveal-bursts span {
  animation: reveal-burst 1.6s ease-out both;
  animation-delay: calc(var(--n) * 0.012s);
}

.is-reveal .reveal-light {
  animation: reveal-light 1.6s ease-out both;
}

.is-reveal .reveal-flash {
  animation: reveal-flash 1.6s ease-out both;
}

@keyframes astral-drift {
  from {
    transform: scale(1.045) translate3d(0, 0, 0);
  }
  to {
    transform: scale(1.1) translate3d(-1.1%, 0.6%, 0);
  }
}

@keyframes star-pan {
  from {
    transform: translate3d(0, 0, 0) scale(1.02);
  }
  to {
    transform: translate3d(-1.8%, 1.2%, 0) scale(1.06);
  }
}

@keyframes stardust-drift {
  from {
    transform: translate3d(0, 0, 0) scale(1.02);
  }
  to {
    transform: translate3d(-1.6%, -2.4%, 0) scale(1.08);
  }
}

@keyframes stardust-drift-alt {
  from {
    transform: translate3d(1%, 0.6%, 0) scale(1.32) rotate(140deg);
  }
  to {
    transform: translate3d(1.8%, -1.4%, 0) scale(1.4) rotate(160deg);
  }
}

@keyframes star-drift {
  to {
    background-position: 80px -100px, -70px 90px, 110px -80px, -90px 120px;
  }
}

@keyframes gate-pulse {
  0%,
  100% {
    opacity: 0.35;
    transform: translate(-50%, -50%) scale(0.96);
  }
  50% {
    opacity: 0.72;
    transform: translate(-50%, -50%) scale(1.04);
  }
}

@keyframes gate-breathe {
  from {
    opacity: 0.16;
    transform: translate(-50%, -50%) scale(0.985);
  }
  to {
    opacity: 0.28;
    transform: translate(-50%, -50%) scale(1.015);
  }
}

@keyframes ring-spin {
  from {
    transform: translate(-50%, -50%) rotate(0deg);
  }
  to {
    transform: translate(-50%, -50%) rotate(360deg);
  }
}

@keyframes guide-float {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-6px);
  }
}

@keyframes guide-sway {
  from {
    transform: rotate(-0.7deg) translateY(0);
  }
  to {
    transform: rotate(0.7deg) translateY(-2px);
  }
}

@keyframes rim-pulse {
  0%,
  100% {
    opacity: 0.52;
    transform: scale(0.98);
  }
  50% {
    opacity: 0.86;
    transform: scale(1.04);
  }
}

@keyframes seal-turn {
  to {
    transform: rotate(360deg);
  }
}

@keyframes progress-flow {
  0% {
    transform: translateX(-120%);
  }
  100% {
    transform: translateX(310%);
  }
}

@keyframes reveal-world {
  0% {
    opacity: 1;
    filter: brightness(1);
    transform: scale(1);
  }
  40% {
    opacity: 1;
    filter: brightness(1.16);
    transform: scale(1.01);
  }
  68% {
    opacity: 1;
    filter: brightness(1.1);
    transform: scale(1.014);
  }
  100% {
    opacity: 0;
    filter: brightness(1.22);
    transform: scale(1.04);
  }
}

@keyframes reveal-content {
  0% {
    opacity: 1;
  }
  18% {
    opacity: 0;
  }
  100% {
    opacity: 0;
  }
}

@keyframes reveal-core {
  0% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.35);
  }
  15% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
  68% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1.08);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(1.5);
  }
}

@keyframes reveal-ring {
  0%,
  15% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.35);
  }
  26% {
    opacity: 0.95;
  }
  41% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(1.65);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(1.9);
  }
}

@keyframes reveal-ring-wide {
  0%,
  18% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.4);
  }
  30% {
    opacity: 0.7;
  }
  46% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(1.75);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(2);
  }
}

@keyframes reveal-burst {
  0%,
  40% {
    opacity: 0;
    transform: translate(-50%, -50%) rotate(calc(var(--n) * 25.7deg)) translateY(0) scale(0.6);
  }
  48% {
    opacity: 1;
  }
  74% {
    opacity: 0;
    transform: translate(-50%, -50%) rotate(calc(var(--n) * 25.7deg)) translateY(-34vmin) scale(0.35);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) rotate(calc(var(--n) * 25.7deg)) translateY(-38vmin) scale(0.2);
  }
}

@keyframes reveal-light {
  0%,
  40% {
    opacity: 0;
    transform: scale(0.7);
  }
  52% {
    opacity: 1;
    transform: scale(1);
  }
  74% {
    opacity: 0;
    transform: scale(1.36);
  }
  100% {
    opacity: 0;
    transform: scale(1.36);
  }
}

@keyframes reveal-flash {
  0%,
  40% {
    opacity: 0;
  }
  52% {
    opacity: 0.7;
  }
  72% {
    opacity: 0.16;
  }
  100% {
    opacity: 0;
  }
}

@media (max-width: 760px) {
  .astral-loading__art {
    background-image: var(--astral-scene-mobile);
    background-position: center;
  }

  .astral-loading__shade {
    background:
      linear-gradient(180deg, rgba(8, 9, 27, 0.62) 0%, rgba(8, 9, 27, 0.24) 22%, transparent 42%),
      linear-gradient(0deg, rgba(8, 9, 27, 0.9) 0%, rgba(8, 9, 27, 0.26) 30%, transparent 58%);
  }

  .astral-loading__stars {
    opacity: 0.5;
  }

  .astral-loading__pulse {
    top: 37%;
    width: 94vmin;
  }

  .astral-loading__rings {
    top: 37%;
    width: 86vmin;
  }

  .astral-ring--outer {
    opacity: 0.44;
  }

  .astral-ring--inner {
    opacity: 0.32;
  }

  .astral-loading__gate {
    top: 37%;
    width: 72vmin;
    opacity: 0.14;
  }

  .astral-loading__guide-stage {
    bottom: 18.5%;
    height: 38%;
  }

  .astral-loading__canvas {
    opacity: 0.76;
  }

  .astral-loading__content {
    padding: 24px;
  }

  .astral-loading__heading {
    margin-top: 10vh;
    text-shadow:
      0 1px 10px rgba(6, 5, 22, 0.98),
      0 2px 28px rgba(6, 5, 22, 0.92);
  }

  .astral-loading__emblem {
    width: 28px;
    margin-bottom: 10px;
  }

  .astral-loading__heading h2 {
    font-size: clamp(28px, 8vw, 38px);
  }

  .astral-loading__heading p {
    margin-top: 8px;
    font-size: 8px;
    letter-spacing: 0.34em;
  }

  .astral-loading__status {
    width: min(100%, 380px);
    margin-bottom: 5vh;
    padding: 17px 18px;
    background: rgba(12, 7, 31, 0.5);
  }

  .astral-loading__eyebrow {
    font-size: 8px;
    letter-spacing: 0.18em;
  }

  .astral-loading__guide {
    filter: drop-shadow(0 0 8px rgba(216, 200, 255, 0.3));
  }

  .reveal-core {
    transform: translate(-50%, -50%) scale(0.35);
  }

  .reveal-ring--two {
    width: 72vmin;
  }

  .reveal-light img {
    width: 190%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .astral-loading__art,
  .astral-loading__stars,
  .astral-loading__pulse,
  .astral-ring,
  .astral-loading__gate,
  .astral-loading__guide-rim,
  .astral-loading__guide-float,
  .astral-loading__guide,
  .astral-loading__stardust-img,
  .astral-loading__grain,
  .seal-ring,
  .astral-loading__progress i,
  .is-reveal .astral-loading__world,
  .is-reveal .astral-loading__content,
  .is-reveal .reveal-core,
  .is-reveal .reveal-ring,
  .is-reveal .reveal-bursts span,
  .is-reveal .reveal-light,
  .is-reveal .reveal-flash {
    animation: none;
  }

  .astral-loading__art {
    transform: none;
  }

  .astral-loading__guide-float,
  .astral-loading__guide {
    transform: none;
  }

  .astral-loading__canvas {
    display: none;
  }

  .astral-loading__retry {
    transition: none;
  }

  .astral-loading__reveal {
    display: none;
  }
}
</style>
