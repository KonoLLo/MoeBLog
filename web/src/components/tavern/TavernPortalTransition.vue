<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Martini } from 'lucide-vue-next'
import { clearTavernSource, rememberTavernSource, warmTavernOrigin } from '@/lib/tavern'

type Phase = 'enter' | 'leave'

const PORTAL_MS: Record<Phase, number> = { enter: 2100, leave: 1600 }
const COMPACT_PORTAL_MS: Record<Phase, number> = { enter: 800, leave: 500 }

const phase = ref<Phase>('enter')
const visible = ref(false)
const compact = ref(false)
const run = ref(0)
const route = useRoute()
const router = useRouter()
let timer: number | undefined

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const isCompactViewport = () => window.matchMedia('(max-width: 760px), (pointer: coarse)').matches

function play(next: Phase) {
  if (reducedMotion()) return
  compact.value = isCompactViewport()
  phase.value = next
  run.value += 1
  visible.value = true
  clearTimeout(timer)
  timer = window.setTimeout(() => {
    visible.value = false
  }, (compact.value ? COMPACT_PORTAL_MS : PORTAL_MS)[next])
}

const stopGuard = router.beforeEach((to, from) => {
  if (to.name === 'tavern' && from.name !== 'tavern') {
    // 刷新 /tavern/ 时 from 是 START_LOCATION，保留上次进入前的页面
    if (from.name !== undefined) rememberTavernSource(from.fullPath)
    warmTavernOrigin()
    play('enter')
  } else if (from.name === 'tavern' && to.name !== 'tavern') {
    clearTavernSource()
    play('leave')
  }
})

onMounted(() => {
  // 直接打开 /tavern/ 时 App 的守卫可能还没来得及注册，这里补一次入场
  if (route.name === 'tavern') {
    warmTavernOrigin()
    if (!visible.value) play('enter')
  }
})

onBeforeUnmount(() => {
  stopGuard()
  clearTimeout(timer)
})
</script>

<template>
  <div
    v-if="visible"
    :key="run"
    class="tavern-portal"
    :class="[`is-${phase}`, { 'is-compact': compact }]"
    :data-phase="phase"
    data-testid="tavern-portal"
    aria-hidden="true"
  >
    <div class="portal-veil"></div>
    <div v-if="!compact" class="portal-grid"></div>

    <div v-if="!compact" class="portal-hud">
      <span class="hud-corner hud-corner--tl"></span>
      <span class="hud-corner hud-corner--tr"></span>
      <span class="hud-corner hud-corner--bl"></span>
      <span class="hud-corner hud-corner--br"></span>
      <span class="hud-rule hud-rule--x"></span>
      <span class="hud-rule hud-rule--y"></span>
      <span class="hud-ticks hud-ticks--top"></span>
      <span class="hud-ticks hud-ticks--bottom"></span>
      <span class="hud-read hud-read--l">LINK // TAVERN-07</span>
      <span class="hud-read hud-read--r">SYNC 99.8%</span>
    </div>

    <div class="portal-orbit">
      <span v-if="!compact" class="portal-ring portal-ring--outer"></span>
      <span class="portal-ring portal-ring--mid"></span>
      <span v-if="!compact" class="portal-ring portal-ring--inner"></span>
      <span v-if="!compact" class="portal-ticks"></span>
    </div>

    <div class="portal-core">
      <span v-if="!compact" class="portal-core__glow"></span>
      <span v-if="!compact" class="portal-core__beam"></span>
      <span class="portal-core__sigil"><Martini class="portal-sigil-icon size-8" /></span>
    </div>

    <div v-if="!compact" class="portal-stars">
      <i v-for="n in 16" :key="n" :style="{ '--i': n }"></i>
    </div>

    <div v-if="!compact" class="portal-lines"></div>
    <div v-if="!compact" class="portal-scan"></div>
    <div v-if="!compact" class="portal-glitch"></div>

    <div class="portal-caption">
      <span>TAVERN</span>
      <small>{{ phase === 'enter' ? '正在进入酒馆' : '正在离开酒馆' }}</small>
    </div>

    <div v-if="!compact" class="portal-flash"></div>
  </div>
</template>

<style scoped>
.tavern-portal {
  --neon-cyan: oklch(88% 0.13 195);
  --neon-blue: oklch(70% 0.15 252);
  --neon-pink: var(--color-primary);
  --hud: color-mix(in oklch, var(--neon-cyan) 64%, transparent);
  --hud-soft: color-mix(in oklch, var(--neon-cyan) 20%, transparent);
  --portal-enter: 2s;
  --portal-leave: 1.5s;

  position: fixed;
  z-index: 140;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  background: transparent;
  contain: layout paint style;
  isolation: isolate;
}

.tavern-portal.is-compact {
  --portal-enter: 800ms;
  --portal-leave: 500ms;
}

.portal-veil {
  position: absolute;
  inset: -2px;
  opacity: 0;
  background:
    radial-gradient(120% 92% at 50% 48%, color-mix(in oklch, var(--neon-blue) 13%, transparent), transparent 58%),
    radial-gradient(82% 62% at 16% 6%, color-mix(in oklch, var(--neon-pink) 16%, transparent), transparent 56%),
    radial-gradient(70% 58% at 88% 96%, color-mix(in oklch, var(--neon-cyan) 12%, transparent), transparent 56%),
    #04050c;
  will-change: opacity, transform;
}

/* 低对比星野：只做夜空质感，不抢 HUD 信息 */
.portal-veil::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image:
    radial-gradient(circle, rgba(255, 255, 255, 0.6) 0.7px, transparent 1px),
    radial-gradient(circle, color-mix(in oklch, var(--neon-cyan) 55%, transparent) 0.9px, transparent 1.2px),
    radial-gradient(circle, color-mix(in oklch, var(--neon-pink) 45%, transparent) 0.8px, transparent 1.1px);
  background-position: 0 0, 23px 31px, 13px 17px;
  background-size: 58px 58px, 84px 84px, 122px 122px;
  opacity: 0.3;
}

.portal-veil::after {
  content: '';
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 50% 48%, transparent 16%, rgba(3, 4, 10, 0.5) 72%, rgba(2, 3, 8, 0.82) 100%);
}

/* 底部透视网格，给传送门一个“落脚面” */
.portal-grid {
  position: absolute;
  right: -22%;
  bottom: -30%;
  left: -22%;
  height: 82%;
  opacity: 0;
  background-image:
    linear-gradient(90deg, var(--hud-soft) 1px, transparent 1px),
    linear-gradient(0deg, var(--hud-soft) 1px, transparent 1px);
  background-size: 54px 54px;
  transform: perspective(700px) rotateX(62deg) translateY(12%);
  transform-origin: 50% 100%;
  -webkit-mask-image: radial-gradient(ellipse at 50% 68%, #000 0 32%, transparent 74%);
  mask-image: radial-gradient(ellipse at 50% 68%, #000 0 32%, transparent 74%);
  will-change: opacity, transform;
}

.portal-hud {
  position: absolute;
  inset: 0;
  opacity: 0;
  will-change: opacity;
}

.hud-corner {
  position: absolute;
  width: 74px;
  height: 74px;
  border: 0 solid var(--hud);
  filter: drop-shadow(0 0 7px color-mix(in oklch, var(--neon-cyan) 50%, transparent));
  opacity: 0;
}

.hud-corner--tl {
  top: 26px;
  left: 26px;
  border-top-width: 1px;
  border-left-width: 1px;
  transform-origin: 0 0;
}
.hud-corner--tr {
  top: 26px;
  right: 26px;
  border-top-width: 1px;
  border-right-width: 1px;
  transform-origin: 100% 0;
}
.hud-corner--bl {
  bottom: 26px;
  left: 26px;
  border-bottom-width: 1px;
  border-left-width: 1px;
  transform-origin: 0 100%;
}
.hud-corner--br {
  right: 26px;
  bottom: 26px;
  border-right-width: 1px;
  border-bottom-width: 1px;
  transform-origin: 100% 100%;
}

.hud-rule {
  position: absolute;
  opacity: 0;
}

.hud-rule--x {
  top: 48%;
  right: 5%;
  left: 5%;
  height: 1px;
  background: linear-gradient(
    90deg,
    transparent,
    var(--hud) 14%,
    color-mix(in oklch, var(--neon-cyan) 82%, transparent) 50%,
    var(--hud) 86%,
    transparent
  );
}
.hud-rule--y {
  top: 7%;
  bottom: 7%;
  left: 50%;
  width: 1px;
  background: linear-gradient(
    180deg,
    transparent,
    var(--hud) 14%,
    color-mix(in oklch, var(--neon-cyan) 82%, transparent) 50%,
    var(--hud) 86%,
    transparent
  );
}

.hud-ticks {
  position: absolute;
  right: 8%;
  left: 8%;
  height: 8px;
  background: repeating-linear-gradient(90deg, var(--hud) 0 1px, transparent 1px 32px);
  opacity: 0;
}
.hud-ticks--top {
  top: 30px;
}
.hud-ticks--bottom {
  bottom: 30px;
}

.hud-read {
  position: absolute;
  font-family: var(--font-code);
  font-size: 9px;
  letter-spacing: 0.22em;
  color: var(--hud);
  opacity: 0;
}
.hud-read--l {
  top: 108px;
  left: 28px;
}
.hud-read--r {
  top: 108px;
  right: 28px;
}

.portal-orbit {
  position: absolute;
  top: 48%;
  left: 50%;
  width: clamp(260px, 52vmin, 460px);
  aspect-ratio: 1;
  opacity: 0;
  transform: translate(-50%, -50%) scale(0.4);
  will-change: opacity, transform;
}

.portal-ring {
  position: absolute;
  border-radius: 50%;
}

.portal-ring--outer {
  inset: 0;
  background: conic-gradient(
    from -40deg,
    transparent 0 8%,
    var(--neon-cyan) 14%,
    transparent 20% 36%,
    var(--neon-pink) 45%,
    transparent 52% 70%,
    var(--neon-blue) 79%,
    transparent 86%
  );
  -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 2px), #000 calc(100% - 1px));
  mask: radial-gradient(farthest-side, transparent calc(100% - 2px), #000 calc(100% - 1px));
  filter: drop-shadow(0 0 10px color-mix(in oklch, var(--neon-cyan) 45%, transparent));
}

.portal-ring--mid {
  inset: 9%;
  border: 1px dashed color-mix(in oklch, var(--neon-cyan) 42%, transparent);
  opacity: 0.72;
}

.portal-ring--inner {
  inset: 20%;
  background: conic-gradient(
    from 90deg,
    transparent 0 16%,
    var(--neon-cyan) 23%,
    transparent 30% 64%,
    var(--neon-pink) 71%,
    transparent 79%
  );
  -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 1px), #000);
  mask: radial-gradient(farthest-side, transparent calc(100% - 1px), #000);
}

.portal-ticks {
  position: absolute;
  inset: -7%;
  border-radius: 50%;
  background: repeating-conic-gradient(
    from 0deg,
    color-mix(in oklch, var(--neon-cyan) 52%, transparent) 0 0.5deg,
    transparent 0.5deg 5deg
  );
  -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 9px), #000 calc(100% - 8px));
  mask: radial-gradient(farthest-side, transparent calc(100% - 9px), #000 calc(100% - 8px));
  opacity: 0.55;
}

.portal-core {
  position: absolute;
  top: 48%;
  left: 50%;
  width: 96px;
  height: 96px;
  opacity: 0;
  transform: translate(-50%, -50%) scale(0.25);
  will-change: opacity, transform, filter;
}

.portal-core__glow {
  position: absolute;
  inset: -86px;
  border-radius: 50%;
  background: radial-gradient(
    circle,
    color-mix(in oklch, var(--neon-cyan) 38%, transparent),
    color-mix(in oklch, var(--neon-blue) 16%, transparent) 46%,
    transparent 68%
  );
  filter: blur(6px);
  opacity: 0;
}

.portal-core__beam {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 2px;
  height: min(68vmin, 540px);
  background: linear-gradient(
    180deg,
    transparent,
    var(--neon-cyan) 30%,
    #f2feff 50%,
    var(--neon-cyan) 70%,
    transparent
  );
  filter: drop-shadow(0 0 9px var(--neon-cyan));
  opacity: 0;
  transform: translate(-50%, -50%) scaleY(0.1);
  will-change: opacity, transform;
}

.portal-core__sigil {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  border: 1px solid color-mix(in oklch, var(--neon-cyan) 76%, transparent);
  border-radius: 26px;
  color: #f2feff;
  background: linear-gradient(145deg, rgba(24, 70, 92, 0.94), rgba(7, 12, 26, 0.98));
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.24),
    inset 0 0 22px color-mix(in oklch, var(--neon-cyan) 18%, transparent),
    0 0 0 1px rgba(255, 255, 255, 0.06),
    0 0 44px color-mix(in oklch, var(--neon-cyan) 38%, transparent);
}

.portal-sigil-icon {
  filter: drop-shadow(0 0 7px color-mix(in oklch, var(--neon-cyan) 85%, white));
}

.portal-stars {
  position: absolute;
  top: 48%;
  left: 50%;
  width: 0;
  height: 0;
}

.portal-stars i {
  position: absolute;
  width: 3px;
  height: 3px;
  margin: -1.5px;
  border-radius: 50%;
  background: var(--neon-cyan);
  box-shadow: 0 0 8px var(--neon-cyan);
  opacity: 0;
  transform: rotate(calc(var(--i) * 24.6deg)) translateX(0) scale(0.4);
}
.portal-stars i:nth-child(3n) {
  background: #f4feff;
  box-shadow: 0 0 9px #bdf6ff;
}
.portal-stars i:nth-child(4n) {
  background: var(--neon-pink);
  box-shadow: 0 0 9px var(--neon-pink);
}

.portal-lines {
  position: absolute;
  inset: 0;
  background: repeating-linear-gradient(0deg, rgba(185, 245, 255, 0.055) 0 1px, transparent 1px 3px);
  mix-blend-mode: screen;
  opacity: 0;
}

.portal-scan {
  position: absolute;
  top: -6%;
  right: 0;
  left: 0;
  height: 2px;
  background: linear-gradient(
    90deg,
    transparent,
    color-mix(in oklch, var(--neon-cyan) 62%, transparent) 18%,
    #f4feff 50%,
    color-mix(in oklch, var(--neon-cyan) 62%, transparent) 82%,
    transparent
  );
  box-shadow:
    0 0 22px 4px color-mix(in oklch, var(--neon-cyan) 34%, transparent),
    0 0 60px 10px color-mix(in oklch, var(--neon-blue) 18%, transparent);
  opacity: 0;
}

.portal-glitch {
  position: absolute;
  inset: 0;
  mix-blend-mode: screen;
  opacity: 0;
}
.portal-glitch::before,
.portal-glitch::after {
  content: '';
  position: absolute;
  right: -4%;
  left: -4%;
  height: 9px;
  background: linear-gradient(
    90deg,
    transparent,
    color-mix(in oklch, var(--neon-cyan) 58%, transparent) 14%,
    rgba(255, 255, 255, 0.85) 48%,
    color-mix(in oklch, var(--neon-pink) 48%, transparent) 86%,
    transparent
  );
  transform: translateX(-102%) skewX(-14deg);
}
.portal-glitch::before {
  top: 27%;
}
.portal-glitch::after {
  top: 67%;
  height: 4px;
}

.portal-caption {
  position: absolute;
  top: calc(48% + clamp(132px, 24vmin, 214px));
  left: 50%;
  text-align: center;
  transform: translate(-50%, 8px);
  opacity: 0;
  white-space: nowrap;
  will-change: opacity, transform;
}

.portal-caption span {
  display: block;
  font-family: var(--font-brand);
  font-size: clamp(21px, 3.4vmin, 30px);
  letter-spacing: 0.34em;
  text-indent: 0.34em;
  background: linear-gradient(100deg, #c6fbff, var(--neon-blue) 46%, #ffd6f4);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  filter: drop-shadow(0 0 16px color-mix(in oklch, var(--neon-cyan) 40%, transparent));
}

.portal-caption small {
  display: block;
  margin-top: 7px;
  font-size: 10.5px;
  letter-spacing: 0.3em;
  text-indent: 0.3em;
  color: color-mix(in oklch, var(--neon-cyan) 26%, white);
}

.portal-flash {
  position: absolute;
  inset: 0;
  background: radial-gradient(
    circle at 50% 48%,
    rgba(240, 255, 255, 0.95) 0,
    rgba(150, 238, 255, 0.5) 16%,
    rgba(86, 176, 255, 0.14) 42%,
    transparent 68%
  );
  mix-blend-mode: screen;
  opacity: 0;
}

/* ---- 入场：合拢 → 展开 → 过门，2s 分层编排 ---- */
.is-enter .portal-veil {
  animation: portal-veil-enter var(--portal-enter) var(--ease-out) both;
}
.is-enter .portal-grid {
  animation: portal-grid-enter var(--portal-enter) var(--ease-out) both;
}
.is-enter .portal-hud {
  animation: portal-hud-enter var(--portal-enter) var(--ease-out) both;
}
.is-enter .hud-corner {
  animation: portal-corner-enter var(--portal-enter) var(--ease-out) both;
}
.is-enter .hud-rule--x {
  animation: portal-rule-x-enter var(--portal-enter) var(--ease-out) both;
}
.is-enter .hud-rule--y {
  animation: portal-rule-y-enter var(--portal-enter) var(--ease-out) both;
}
.is-enter .hud-ticks {
  animation: portal-ticks-enter var(--portal-enter) var(--ease-out) both;
}
.is-enter .hud-read {
  animation: portal-read-enter var(--portal-enter) var(--ease-out) both;
}
.is-enter .portal-orbit {
  animation: portal-orbit-enter var(--portal-enter) var(--ease-out) both;
}
.is-enter .portal-ring--outer {
  animation: portal-spin var(--portal-enter) linear both;
}
.is-enter .portal-ticks {
  animation: portal-spin-reverse var(--portal-enter) linear both;
}
.is-enter .portal-core {
  animation: portal-core-enter var(--portal-enter) var(--ease-out) both;
}
.is-enter .portal-core__glow {
  animation: portal-glow-enter var(--portal-enter) ease-in-out both;
}
.is-enter .portal-core__beam {
  animation: portal-beam-enter var(--portal-enter) var(--ease-out) both;
}
.is-enter .portal-stars i {
  animation: portal-star-burst 1.2s var(--ease-out) calc(220ms + var(--i) * 34ms) both;
}
.is-enter .portal-lines {
  animation: portal-lines-enter var(--portal-enter) ease-out both;
}
.is-enter .portal-scan {
  animation: portal-scan-enter 1.5s cubic-bezier(0.2, 0.7, 0.2, 1) 120ms both;
}
.is-enter .portal-glitch {
  animation: portal-glitch-enter var(--portal-enter) steps(1, end) both;
}
.is-enter .portal-glitch::before {
  animation: portal-glitch-bar var(--portal-enter) steps(1, end) both;
}
.is-enter .portal-glitch::after {
  animation: portal-glitch-bar-alt var(--portal-enter) steps(1, end) both;
}
.is-enter .portal-caption {
  animation: portal-caption-enter var(--portal-enter) var(--ease-out) both;
}
.is-enter .portal-flash {
  animation: portal-flash-enter var(--portal-enter) linear both;
}

/* ---- 离场：闪烁 → 收束 → 关灯，1.5s 完成 ---- */
.is-leave .portal-veil {
  animation: portal-veil-leave var(--portal-leave) var(--ease) both;
}
.is-leave .portal-grid {
  animation: portal-grid-leave var(--portal-leave) var(--ease) both;
}
.is-leave .portal-hud {
  animation: portal-hud-leave var(--portal-leave) var(--ease) both;
}
.is-leave .hud-corner {
  animation: portal-corner-leave var(--portal-leave) var(--ease) both;
}
.is-leave .hud-rule--x {
  animation: portal-rule-x-leave var(--portal-leave) var(--ease) both;
}
.is-leave .hud-rule--y {
  animation: portal-rule-y-leave var(--portal-leave) var(--ease) both;
}
.is-leave .hud-ticks {
  animation: portal-ticks-leave var(--portal-leave) var(--ease) both;
}
.is-leave .hud-read {
  animation: portal-read-leave var(--portal-leave) var(--ease) both;
}
.is-leave .portal-orbit {
  animation: portal-orbit-leave var(--portal-leave) var(--ease) both;
}
.is-leave .portal-ring--outer {
  animation: portal-spin-reverse var(--portal-leave) linear both;
}
.is-leave .portal-ticks {
  animation: portal-spin var(--portal-leave) linear both;
}
.is-leave .portal-core {
  animation: portal-core-leave var(--portal-leave) var(--ease) both;
}
.is-leave .portal-core__glow {
  animation: portal-glow-leave var(--portal-leave) ease-in-out both;
}
.is-leave .portal-core__beam {
  animation: portal-beam-leave var(--portal-leave) var(--ease) both;
}
.is-leave .portal-stars i {
  animation: portal-star-collapse 0.9s ease-in calc(var(--i) * 22ms) both;
}
.is-leave .portal-lines {
  animation: portal-lines-leave var(--portal-leave) ease-out both;
}
.is-leave .portal-scan {
  animation: portal-scan-leave 0.9s cubic-bezier(0.3, 0.6, 0.2, 1) both;
}
.is-leave .portal-glitch {
  animation: portal-glitch-leave var(--portal-leave) steps(1, end) both;
}
.is-leave .portal-glitch::before {
  animation: portal-glitch-bar var(--portal-leave) steps(1, end) both;
}
.is-leave .portal-glitch::after {
  animation: portal-glitch-bar-alt var(--portal-leave) steps(1, end) both;
}
.is-leave .portal-caption {
  animation: portal-caption-leave var(--portal-leave) var(--ease) both;
}
.is-leave .portal-flash {
  animation: portal-flash-leave var(--portal-leave) linear both;
}

/* 移动端/触屏只留轻量的纱幕、轨道、核心和标题，避开 blur / blend / 蒙版重绘 */
.is-compact.is-enter .portal-core {
  animation-name: portal-core-lite-enter;
}
.is-compact.is-leave .portal-core {
  animation-name: portal-core-lite-leave;
}
.is-compact .portal-caption span {
  filter: none;
}
.is-compact .portal-core__sigil {
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.24),
    0 0 22px color-mix(in oklch, var(--neon-cyan) 26%, transparent);
}

@keyframes portal-veil-enter {
  0% {
    opacity: 0;
  }
  6%,
  80% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}

@keyframes portal-veil-leave {
  0% {
    opacity: 1;
  }
  8%,
  68% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}

@keyframes portal-grid-enter {
  0%,
  8% {
    opacity: 0;
    transform: perspective(700px) rotateX(62deg) translateY(14%) scale(1.08);
  }
  24%,
  58% {
    opacity: 0.5;
    transform: perspective(700px) rotateX(62deg) translateY(8%) scale(1);
  }
  82% {
    opacity: 0.28;
  }
  100% {
    opacity: 0;
    transform: perspective(700px) rotateX(62deg) translateY(4%) scale(0.98);
  }
}

@keyframes portal-grid-leave {
  0%,
  6% {
    opacity: 0;
  }
  20%,
  55% {
    opacity: 0.45;
  }
  78% {
    opacity: 0.2;
  }
  100% {
    opacity: 0;
    transform: perspective(700px) rotateX(62deg) translateY(4%) scale(0.96);
  }
}

@keyframes portal-hud-enter {
  0%,
  10% {
    opacity: 0;
  }
  20%,
  74% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}

@keyframes portal-hud-leave {
  0%,
  4% {
    opacity: 0;
  }
  14%,
  56% {
    opacity: 1;
  }
  76% {
    opacity: 0.35;
  }
  100% {
    opacity: 0;
  }
}

@keyframes portal-corner-enter {
  0%,
  12% {
    opacity: 0;
    transform: scale(0.45);
  }
  26%,
  72% {
    opacity: 1;
    transform: scale(1);
  }
  100% {
    opacity: 0;
    transform: scale(1.08);
  }
}

@keyframes portal-corner-leave {
  0%,
  4% {
    opacity: 0;
    transform: scale(0.8);
  }
  16%,
  58% {
    opacity: 1;
    transform: scale(1);
  }
  100% {
    opacity: 0;
    transform: scale(0.45);
  }
}

@keyframes portal-rule-x-enter {
  0%,
  10% {
    opacity: 0;
    transform: scaleX(0);
  }
  20% {
    opacity: 0.8;
  }
  38%,
  70% {
    opacity: 0.5;
    transform: scaleX(1);
  }
  100% {
    opacity: 0;
    transform: scaleX(1);
  }
}

@keyframes portal-rule-x-leave {
  0% {
    opacity: 0;
    transform: scaleX(0);
  }
  14%,
  52% {
    opacity: 0.55;
    transform: scaleX(1);
  }
  100% {
    opacity: 0;
    transform: scaleX(0.2);
  }
}

@keyframes portal-rule-y-enter {
  0%,
  14% {
    opacity: 0;
    transform: scaleY(0);
  }
  24% {
    opacity: 0.65;
  }
  42%,
  70% {
    opacity: 0.36;
    transform: scaleY(1);
  }
  100% {
    opacity: 0;
    transform: scaleY(1);
  }
}

@keyframes portal-rule-y-leave {
  0% {
    opacity: 0;
    transform: scaleY(0);
  }
  16%,
  52% {
    opacity: 0.4;
    transform: scaleY(1);
  }
  100% {
    opacity: 0;
    transform: scaleY(0.2);
  }
}

@keyframes portal-ticks-enter {
  0%,
  14% {
    opacity: 0;
  }
  30%,
  68% {
    opacity: 0.55;
  }
  100% {
    opacity: 0;
  }
}

@keyframes portal-ticks-leave {
  0%,
  6% {
    opacity: 0;
  }
  18%,
  54% {
    opacity: 0.5;
  }
  100% {
    opacity: 0;
  }
}

@keyframes portal-read-enter {
  0%,
  20% {
    opacity: 0;
    transform: translateY(6px);
  }
  34%,
  68% {
    opacity: 0.72;
    transform: none;
  }
  100% {
    opacity: 0;
  }
}

@keyframes portal-read-leave {
  0%,
  12% {
    opacity: 0;
  }
  24%,
  54% {
    opacity: 0.6;
  }
  100% {
    opacity: 0;
  }
}

@keyframes portal-orbit-enter {
  0%,
  6% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.28) rotate(-28deg);
  }
  20% {
    opacity: 1;
  }
  38%,
  64% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1) rotate(0deg);
  }
  84% {
    opacity: 0.85;
    transform: translate(-50%, -50%) scale(1.05) rotate(16deg);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.86) rotate(28deg);
  }
}

@keyframes portal-orbit-leave {
  0%,
  4% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.66) rotate(22deg);
  }
  16% {
    opacity: 1;
  }
  32% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1) rotate(0deg);
  }
  62% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1.1) rotate(-24deg);
  }
  82% {
    opacity: 0.7;
    transform: translate(-50%, -50%) scale(1.14) rotate(-32deg);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.1) rotate(-64deg);
  }
}

@keyframes portal-spin {
  to {
    transform: rotate(130deg);
  }
}

@keyframes portal-spin-reverse {
  to {
    transform: rotate(-210deg);
  }
}

@keyframes portal-core-enter {
  0%,
  10% {
    opacity: 0;
    filter: blur(6px);
    transform: translate(-50%, -50%) scale(0.18);
  }
  26% {
    opacity: 1;
    filter: blur(0);
    transform: translate(-50%, -50%) scale(1);
  }
  33% {
    opacity: 0.45;
    transform: translate(-50%, -50%) scale(1.06);
  }
  37% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(0.98);
  }
  46%,
  66% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
  82% {
    opacity: 0.9;
    transform: translate(-50%, -50%) scale(1.04);
  }
  100% {
    opacity: 0;
    filter: blur(4px);
    transform: translate(-50%, -50%) scale(1.42);
  }
}

@keyframes portal-core-leave {
  0%,
  8% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.5);
  }
  20% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
  26% {
    opacity: 0.4;
  }
  30% {
    opacity: 1;
  }
  54% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1.04);
  }
  70% {
    opacity: 1;
    filter: brightness(1.7);
    transform: translate(-50%, -50%) scale(1.32);
  }
  100% {
    opacity: 0;
    filter: blur(6px);
    transform: translate(-50%, -50%) scale(0.08);
  }
}

@keyframes portal-glow-enter {
  0%,
  18% {
    opacity: 0;
    transform: scale(0.4);
  }
  36% {
    opacity: 0.9;
    transform: scale(1);
  }
  66% {
    opacity: 0.5;
    transform: scale(1.1);
  }
  100% {
    opacity: 0;
    transform: scale(1.6);
  }
}

@keyframes portal-glow-leave {
  0%,
  10% {
    opacity: 0;
    transform: scale(0.6);
  }
  30% {
    opacity: 0.7;
    transform: scale(1);
  }
  70% {
    opacity: 0.9;
    transform: scale(1.2);
  }
  100% {
    opacity: 0;
    transform: scale(0.3);
  }
}

@keyframes portal-beam-enter {
  0%,
  22% {
    opacity: 0;
    transform: translate(-50%, -50%) scaleY(0.05);
  }
  40% {
    opacity: 0.62;
    transform: translate(-50%, -50%) scaleY(1);
  }
  64% {
    opacity: 0.3;
    transform: translate(-50%, -50%) scaleY(1);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scaleY(1.2);
  }
}

@keyframes portal-beam-leave {
  0%,
  12% {
    opacity: 0;
    transform: translate(-50%, -50%) scaleY(0.4);
  }
  28% {
    opacity: 0.5;
    transform: translate(-50%, -50%) scaleY(1);
  }
  70% {
    opacity: 0.7;
    transform: translate(-50%, -50%) scaleY(1);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scaleY(0.1);
  }
}

@keyframes portal-star-burst {
  0% {
    opacity: 0;
    transform: rotate(calc(var(--i) * 24.6deg)) translateX(18px) scale(0.4);
  }
  18% {
    opacity: 1;
  }
  62% {
    opacity: 0.85;
  }
  100% {
    opacity: 0;
    transform: rotate(calc(var(--i) * 24.6deg)) translateX(calc(110px + var(--i) * 9px)) scale(1);
  }
}

@keyframes portal-star-collapse {
  0% {
    opacity: 0;
    transform: rotate(calc(var(--i) * 24.6deg)) translateX(calc(150px + var(--i) * 8px)) scale(1);
  }
  18% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: rotate(calc(var(--i) * 24.6deg)) translateX(8px) scale(0.2);
  }
}

@keyframes portal-lines-enter {
  0%,
  8% {
    opacity: 0;
  }
  22%,
  72% {
    opacity: 0.7;
  }
  100% {
    opacity: 0;
  }
}

@keyframes portal-lines-leave {
  0%,
  4% {
    opacity: 0;
  }
  14%,
  60% {
    opacity: 0.6;
  }
  100% {
    opacity: 0;
  }
}

@keyframes portal-scan-enter {
  0% {
    top: -6%;
    opacity: 0;
  }
  8% {
    opacity: 0.9;
  }
  72% {
    opacity: 0.7;
  }
  100% {
    top: 106%;
    opacity: 0;
  }
}

@keyframes portal-scan-leave {
  0% {
    top: -6%;
    opacity: 0;
  }
  10% {
    opacity: 0.8;
  }
  90% {
    opacity: 0.5;
  }
  100% {
    top: 106%;
    opacity: 0;
  }
}

@keyframes portal-glitch-enter {
  0% {
    opacity: 0.9;
  }
  3% {
    opacity: 0;
  }
  36% {
    opacity: 0;
  }
  37% {
    opacity: 0.6;
  }
  39% {
    opacity: 0;
  }
  82% {
    opacity: 0;
  }
  84% {
    opacity: 0.8;
  }
  87%,
  100% {
    opacity: 0;
  }
}

@keyframes portal-glitch-leave {
  0% {
    opacity: 0.9;
  }
  4% {
    opacity: 0;
  }
  18% {
    opacity: 0.6;
  }
  21% {
    opacity: 0;
  }
  56% {
    opacity: 0.4;
  }
  59%,
  100% {
    opacity: 0;
  }
}

@keyframes portal-glitch-bar {
  0% {
    transform: translateX(-30%) skewX(-14deg);
  }
  3% {
    transform: translateX(84%) skewX(-14deg);
  }
  4%,
  100% {
    transform: translateX(-102%) skewX(-14deg);
  }
}

@keyframes portal-glitch-bar-alt {
  0% {
    transform: translateX(72%) skewX(12deg);
  }
  3% {
    transform: translateX(-64%) skewX(12deg);
  }
  4%,
  100% {
    transform: translateX(102%) skewX(12deg);
  }
}

@keyframes portal-caption-enter {
  0%,
  26% {
    opacity: 0;
    transform: translate(-50%, 10px);
  }
  40%,
  68% {
    opacity: 1;
    transform: translate(-50%, 0);
  }
  84% {
    opacity: 0.75;
    transform: translate(-50%, -4px);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -10px);
  }
}

@keyframes portal-caption-leave {
  0%,
  12% {
    opacity: 0;
    transform: translate(-50%, 8px);
  }
  24%,
  54% {
    opacity: 1;
    transform: translate(-50%, 0);
  }
  72% {
    opacity: 0.5;
    transform: translate(-50%, -4px);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -8px);
  }
}

@keyframes portal-flash-enter {
  0% {
    opacity: 0.9;
  }
  4%,
  87% {
    opacity: 0;
  }
  91% {
    opacity: 0.72;
  }
  95%,
  100% {
    opacity: 0;
  }
}

@keyframes portal-flash-leave {
  0%,
  60% {
    opacity: 0;
  }
  68% {
    opacity: 0.85;
  }
  74% {
    opacity: 0.12;
  }
  100% {
    opacity: 0;
  }
}

@keyframes portal-core-lite-enter {
  0%,
  10% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.3);
  }
  28% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
  70% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(1.24);
  }
}

@keyframes portal-core-lite-leave {
  0%,
  8% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.6);
  }
  22%,
  60% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.5);
  }
}

@media (max-width: 720px) {
  .hud-corner {
    width: 46px;
    height: 46px;
  }
  .hud-corner--tl,
  .hud-corner--tr {
    top: 16px;
  }
  .hud-corner--bl,
  .hud-corner--br {
    bottom: 16px;
  }
  .hud-corner--tl,
  .hud-corner--bl {
    left: 16px;
  }
  .hud-corner--tr,
  .hud-corner--br {
    right: 16px;
  }
  .hud-ticks {
    right: 7%;
    left: 7%;
  }
  .hud-ticks--top {
    top: 20px;
  }
  .hud-ticks--bottom {
    bottom: 20px;
  }
  .hud-read {
    display: none;
  }
}

@media (max-height: 560px) {
  .portal-caption {
    top: calc(48% + 108px);
  }
  .portal-caption span {
    font-size: 19px;
  }
  .portal-caption small {
    margin-top: 4px;
    font-size: 9.5px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .tavern-portal {
    display: none;
  }
}
</style>
