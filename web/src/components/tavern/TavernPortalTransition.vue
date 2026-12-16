<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { clearTavernSource, rememberTavernSource, warmTavernOrigin } from '@/lib/tavern'
import { preloadAstralAssets, useAstralAssets } from '@/lib/astralAssets'

type Phase = 'enter' | 'leave'

const phase = ref<Phase>('enter')
const visible = ref(false)
const preparing = ref(false)
const simple = ref(false)
const withArtwork = computed(() => !preparing.value && !simple.value)
const compact = ref(false)
const run = ref(0)
const rootEl = ref<HTMLElement | null>(null)
const route = useRoute()
const router = useRouter()
const { astralAssets, astralBackgroundStyle } = useAstralAssets()
const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
let playToken = 0

const isCompactViewport = () => window.matchMedia('(max-width: 760px), (pointer: coarse)').matches

function stopPortal() {
  playToken += 1
  visible.value = false
}

async function play(next: Phase) {
  if (motionQuery.matches) {
    stopPortal()
    return
  }
  const token = ++playToken
  compact.value = isCompactViewport()
  phase.value = next
  run.value += 1
  // 不阻塞路由和 iframe。慢网先显示纯 CSS 星光，超时则整段使用轻量过场。
  preparing.value = true
  visible.value = true
  let timer: number | undefined
  const ready = await Promise.race([
    preloadAstralAssets(true),
    new Promise<boolean>((resolve) => { timer = window.setTimeout(() => resolve(false), 800) }),
  ])
  window.clearTimeout(timer)
  if (token !== playToken) return
  simple.value = !ready
  preparing.value = false
  await nextTick()
  if (token !== playToken || !rootEl.value) return
  const root = rootEl.value
  const animations = root.getAnimations({ subtree: true }).filter((animation) => {
    // 星环旋转、引导者摇摆是无限循环装饰，不参与整体收尾判定
    const timing = animation.effect?.getComputedTiming()
    return Boolean(timing && Number.isFinite(timing.endTime))
  })
  if (!animations.length) {
    if (token === playToken) visible.value = false
    return
  }
  await Promise.all(animations.map((animation) => animation.finished.catch(() => undefined)))
  if (token === playToken && rootEl.value === root) visible.value = false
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

function onMotionChange() {
  if (motionQuery.matches) stopPortal()
}

onMounted(() => {
  if (motionQuery.addEventListener) motionQuery.addEventListener('change', onMotionChange)
  else motionQuery.addListener(onMotionChange)
  // 直接打开 /tavern/ 时 App 的守卫可能还没来得及注册，这里补一次入场
  if (route.name === 'tavern') {
    warmTavernOrigin()
    if (!visible.value) play('enter')
  }
})

onBeforeUnmount(() => {
  stopGuard()
  if (motionQuery.removeEventListener) motionQuery.removeEventListener('change', onMotionChange)
  else motionQuery.removeListener(onMotionChange)
  stopPortal()
})
</script>

<template>
  <div
    v-if="visible"
    :key="run"
    ref="rootEl"
    class="tavern-portal"
    :class="[preparing ? 'is-preparing' : `is-${phase}`, { 'is-compact': compact, 'is-simple': simple }]"
    :data-phase="phase"
    data-testid="tavern-portal"
    aria-hidden="true"
    :style="astralBackgroundStyle"
  >
    <div class="portal-veil"></div>

    <div v-if="withArtwork" class="portal-scene">
      <div class="portal-scene__art"></div>
      <div class="portal-scene__shade"></div>
    </div>

    <div v-if="withArtwork" class="portal-stardust"></div>

    <div v-if="withArtwork" class="portal-gate-stage">
      <img :src="astralAssets.gate" alt="" draggable="false" />
    </div>

    <div v-if="withArtwork" class="portal-rings">
      <img class="portal-ring portal-ring--outer" :src="astralAssets.ring" alt="" draggable="false" />
      <img class="portal-ring portal-ring--inner" :src="astralAssets.ring" alt="" draggable="false" />
    </div>

    <div class="portal-runes">
      <span v-for="n in 12" :key="n" :style="{ '--n': n }"></span>
    </div>

    <div v-if="withArtwork" class="portal-guide-stage">
      <div class="portal-guide-float">
        <img class="portal-guide" :src="astralAssets.guide" alt="" draggable="false" />
      </div>
    </div>

    <div v-if="withArtwork" class="portal-light">
      <img :src="astralAssets.portalLight" alt="" draggable="false" />
    </div>

    <span class="portal-star">✦</span>

    <div class="portal-copy">
      <img v-if="withArtwork" class="portal-copy__emblem" :src="astralAssets.emblem" alt="" draggable="false" />
      <strong>{{ phase === 'enter' ? 'ASTRAL SANCTUARY' : 'UNTIL WE MEET AGAIN' }}</strong>
      <span class="portal-copy__cn">{{ phase === 'enter' ? '星月秘境' : '星门正在关闭' }}</span>
      <p>{{ phase === 'enter' ? '引导者正在唤醒星门……' : '愿星光指引下一次相逢。' }}</p>
    </div>

    <div class="portal-flash"></div>
  </div>
</template>

<style scoped>
.tavern-portal {
  --gold: #d9b978;
  --gold-hi: #fff0ce;
  --moon: #e8e5ff;
  --violet: #8d79c9;
  --ink: #08091b;
  --portal-enter: 3.1s;
  --portal-leave: 2.5s;
  position: fixed;
  z-index: 140;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  isolation: isolate;
  color: #f5edff;
}

.tavern-portal.is-compact {
  --portal-enter: 3.5s;
  --portal-leave: 2.8s;
}

.portal-veil {
  position: absolute;
  inset: 0;
  background: radial-gradient(ellipse at 50% 45%, rgba(41, 26, 86, 0.88) 0%, rgba(23, 19, 47, 0.94) 38%, rgba(8, 9, 27, 0.98) 78%);
  opacity: 0;
}

.portal-scene {
  position: absolute;
  inset: 0;
  overflow: hidden;
  opacity: 0;
  transform-origin: 50% 47%;
  will-change: transform, opacity, filter;
}

.portal-scene__art {
  position: absolute;
  inset: 0;
  background-image: var(--astral-scene-desktop);
  background-position: center;
  background-size: cover;
}

.portal-scene__shade {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(180deg, rgba(8, 9, 27, 0.44) 0%, transparent 24%),
    linear-gradient(0deg, rgba(8, 9, 27, 0.9) 0%, rgba(8, 9, 27, 0.36) 26%, transparent 58%),
    radial-gradient(ellipse at 50% 45%, transparent 34%, rgba(8, 9, 27, 0.46) 100%);
}

.portal-stardust {
  position: absolute;
  inset: -6%;
  background: var(--astral-stardust) center / cover;
  mix-blend-mode: screen;
  opacity: 0;
  will-change: transform, opacity;
}

.portal-gate-stage {
  position: absolute;
  top: 46%;
  left: 50%;
  width: min(46vmin, 470px);
  aspect-ratio: 1;
  opacity: 0;
  mix-blend-mode: screen;
  filter: drop-shadow(0 0 24px rgba(217, 185, 120, 0.35));
  will-change: transform, opacity;
}

.portal-gate-stage img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.portal-rings {
  position: absolute;
  top: 44%;
  left: 50%;
  width: min(68vmin, 660px);
  aspect-ratio: 1;
  opacity: 0;
  transform-origin: 50% 50%;
  will-change: transform, opacity;
}

.portal-ring {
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

.portal-ring--outer {
  width: 100%;
  height: 100%;
  opacity: 0.52;
  filter: drop-shadow(0 0 14px rgba(217, 185, 120, 0.35));
  animation: portal-spin 58s linear infinite;
}

.portal-ring--inner {
  width: 66%;
  height: 66%;
  opacity: 0.36;
  animation: portal-spin 42s linear infinite reverse;
}

.portal-runes {
  --ring-radius: min(30vmin, 292px);
  position: absolute;
  top: 44%;
  left: 50%;
  width: min(60vmin, 584px);
  aspect-ratio: 1;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.portal-runes span {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 7px;
  height: 7px;
  margin: -3.5px;
  border-radius: 1px;
  background: linear-gradient(135deg, #fff3d8, #d9b978);
  box-shadow: 0 0 10px rgba(255, 240, 206, 0.85);
  opacity: 0;
  transform: rotate(calc(var(--n) * 30deg)) translateY(calc(var(--ring-radius) * -1)) rotate(45deg);
}

.portal-guide-stage {
  position: absolute;
  bottom: 27.5%;
  left: 50%;
  height: 31%;
  aspect-ratio: 949 / 1417;
  transform: translateX(-50%);
}

.portal-guide-float {
  width: 100%;
  height: 100%;
  opacity: 0;
  transform-origin: 50% 94%;
  will-change: transform, opacity;
}

.portal-guide {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: center bottom;
  transform-origin: 50% 94%;
  filter: drop-shadow(0 0 14px rgba(214, 196, 255, 0.38));
  animation: portal-guide-sway 6.2s ease-in-out infinite alternate;
}

.portal-light {
  position: absolute;
  inset: 0;
  opacity: 0;
  mix-blend-mode: screen;
  transform-origin: 50% 44%;
  will-change: transform, opacity;
}

.portal-light img {
  position: absolute;
  top: 44%;
  left: 50%;
  display: block;
  width: 140%;
  max-width: none;
  height: auto;
  transform: translate(-50%, -50%);
}

.portal-star {
  position: absolute;
  top: 44%;
  left: 50%;
  color: #fff8e8;
  font-size: clamp(24px, 4vmin, 40px);
  line-height: 1;
  opacity: 0;
  text-shadow:
    0 0 18px #fff0ce,
    0 0 42px #d9b978,
    0 0 70px #bca0ff;
  transform: translate(-50%, -50%) scale(0.2);
}

.is-preparing .portal-veil {
  opacity: 1;
}
.is-preparing .portal-star,
.is-simple.is-enter .portal-star {
  animation: portal-glow 1.5s ease-in-out both;
}
.is-simple .portal-star::before {
  content: '';
  position: absolute;
  inset: -12vmin;
  border-radius: 50%;
  border: 1px solid #d9b978;
  box-shadow: 0 0 40px #8d79c9, inset 0 0 40px #8d79c9;
}
@keyframes portal-glow {
  0% { opacity: 0; transform: translate(-50%, -50%) scale(.6); }
  45% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
  100% { opacity: 0; transform: translate(-50%, -50%) scale(1.4); }
}

.portal-copy {
  position: absolute;
  bottom: clamp(38px, 9vh, 96px);
  left: 50%;
  width: min(90%, 680px);
  text-align: center;
  opacity: 0;
  text-shadow: 0 2px 24px rgba(8, 9, 27, 0.95);
  transform: translateX(-50%);
  will-change: transform, opacity;
}

.portal-copy__emblem {
  display: block;
  width: clamp(28px, 4vmin, 42px);
  height: auto;
  margin: 0 auto 12px;
  filter: drop-shadow(0 0 14px rgba(255, 240, 206, 0.45));
}

.portal-copy strong {
  display: block;
  color: #f7e7c4;
  font-family: Georgia, 'Noto Serif SC', serif;
  font-size: clamp(18px, 3.2vmin, 32px);
  font-weight: 500;
  letter-spacing: 0.28em;
  line-height: 1.2;
}

.portal-copy__cn {
  display: block;
  margin-top: 10px;
  color: #fff3e2;
  font-family: 'Noto Serif SC', Georgia, serif;
  font-size: clamp(15px, 2.4vmin, 22px);
  letter-spacing: 0.32em;
}

.portal-copy p {
  margin: 10px 0 0;
  color: rgba(230, 217, 250, 0.82);
  font-size: clamp(11px, 1.5vmin, 14px);
  letter-spacing: 0.18em;
}

.portal-flash {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 50% 44%, #fffdf6 0%, #f4ead7 8%, #d9c8ff 26%, rgba(141, 121, 201, 0.32) 48%, transparent 70%);
  mix-blend-mode: screen;
  opacity: 0;
}

/* ---------- 入场：Portal Awakening ---------- */
.is-enter .portal-veil {
  animation: portal-veil-in var(--portal-enter) ease both;
}
.is-enter .portal-scene {
  animation: portal-scene-in var(--portal-enter) cubic-bezier(0.22, 0.61, 0.36, 1) both;
}
.is-enter .portal-guide-float {
  animation: portal-guide-in var(--portal-enter) cubic-bezier(0.22, 0.61, 0.36, 1) both;
}
.is-enter .portal-rings {
  animation: portal-rings-in var(--portal-enter) cubic-bezier(0.16, 0.8, 0.2, 1) both;
}
.is-enter .portal-gate-stage {
  animation: portal-gate-in var(--portal-enter) cubic-bezier(0.16, 0.8, 0.2, 1) both;
}
.is-enter .portal-runes span {
  animation: portal-rune-in 0.42s ease both;
  animation-delay: calc(var(--portal-enter) * 0.48 + var(--n) * 0.04s);
}
.is-enter .portal-stardust {
  animation: portal-stardust-in var(--portal-enter) ease both;
}
.is-enter .portal-light {
  animation: portal-light-in var(--portal-enter) ease-out both;
}
.is-enter .portal-flash {
  animation: portal-flash-in var(--portal-enter) ease-out both;
}
.is-enter .portal-copy {
  animation: portal-copy-in var(--portal-enter) ease both;
}

/* ---------- 离场：Portal Farewell ---------- */
.is-leave .portal-veil {
  animation: portal-veil-out var(--portal-leave) ease both;
}
.is-leave .portal-scene {
  animation: portal-scene-out var(--portal-leave) ease both;
}
.is-leave .portal-guide-float {
  animation: portal-guide-out var(--portal-leave) ease both;
}
.is-leave .portal-rings {
  animation: portal-rings-out var(--portal-leave) cubic-bezier(0.4, 0, 0.2, 1) both;
}
.is-leave .portal-gate-stage {
  animation: portal-gate-out var(--portal-leave) ease both;
}
.is-leave .portal-runes span {
  animation: portal-rune-out calc(var(--portal-leave) * 0.52) ease both;
  animation-delay: calc(var(--portal-leave) * 0.26 + var(--n) * 0.02s);
}
.is-leave .portal-stardust {
  animation: portal-stardust-out var(--portal-leave) ease both;
}
.is-leave .portal-light {
  animation: portal-light-out var(--portal-leave) ease-out both;
}
.is-leave .portal-flash {
  animation: portal-flash-out var(--portal-leave) ease-out both;
}
.is-leave .portal-copy {
  animation: portal-copy-out var(--portal-leave) ease both;
}
.is-leave .portal-star {
  animation: portal-star-out var(--portal-leave) ease-out both;
}

@keyframes portal-spin {
  from {
    transform: translate(-50%, -50%) rotate(0deg);
  }
  to {
    transform: translate(-50%, -50%) rotate(360deg);
  }
}

@keyframes portal-guide-sway {
  from {
    transform: rotate(-0.7deg) translateY(0);
  }
  to {
    transform: rotate(0.7deg) translateY(-3px);
  }
}

@keyframes portal-veil-in {
  0% {
    opacity: 0;
  }
  11% {
    opacity: 1;
  }
  90% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}

@keyframes portal-scene-in {
  0% {
    opacity: 0;
    filter: blur(10px);
    transform: scale(1.12);
  }
  11% {
    opacity: 0;
    filter: blur(10px);
    transform: scale(1.1);
  }
  27% {
    opacity: 1;
    filter: blur(0);
    transform: scale(1.03);
  }
  72% {
    opacity: 1;
    filter: blur(0);
    transform: scale(1.07);
  }
  89% {
    opacity: 1;
    filter: blur(0);
    transform: scale(1.17);
  }
  100% {
    opacity: 0;
    filter: blur(4px);
    transform: scale(1.5);
  }
}

@keyframes portal-guide-in {
  0%,
  27% {
    opacity: 0;
    transform: translateY(24px) scale(0.97);
  }
  47% {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
  72% {
    opacity: 1;
    transform: translateY(-4px) scale(1);
  }
  89% {
    opacity: 1;
    transform: translateY(0) scale(1.03);
  }
  100% {
    opacity: 0;
    transform: translateY(0) scale(1.22);
  }
}

@keyframes portal-rings-in {
  0%,
  45% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.38) rotate(-36deg);
  }
  56% {
    opacity: 0.8;
    transform: translate(-50%, -50%) scale(1.03) rotate(0deg);
  }
  72% {
    opacity: 0.85;
    transform: translate(-50%, -50%) scale(1) rotate(0deg);
  }
  89% {
    opacity: 0.7;
    transform: translate(-50%, -50%) scale(1.06) rotate(12deg);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(1.45) rotate(20deg);
  }
}

@keyframes portal-gate-in {
  0%,
  45% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.55);
  }
  58% {
    opacity: 0.55;
    transform: translate(-50%, -50%) scale(1);
  }
  72% {
    opacity: 0.45;
    transform: translate(-50%, -50%) scale(1);
  }
  89% {
    opacity: 0.35;
    transform: translate(-50%, -50%) scale(1.06);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(1.35);
  }
}

@keyframes portal-rune-in {
  0% {
    opacity: 0;
    box-shadow: 0 0 0 rgba(255, 240, 206, 0);
  }
  60% {
    opacity: 1;
    box-shadow: 0 0 16px rgba(255, 240, 206, 1);
  }
  100% {
    opacity: 0.85;
    box-shadow: 0 0 10px rgba(255, 240, 206, 0.85);
  }
}

@keyframes portal-rune-out {
  from {
    opacity: 0.85;
  }
  to {
    opacity: 0;
  }
}

@keyframes portal-stardust-in {
  0% {
    opacity: 0;
    transform: scale(1.12);
  }
  25% {
    opacity: 0.72;
    transform: scale(1.02);
  }
  72% {
    opacity: 0.82;
    transform: scale(1.04);
  }
  100% {
    opacity: 0;
    transform: scale(1.18);
  }
}

@keyframes portal-stardust-out {
  0%,
  14% {
    opacity: 0;
    transform: scale(1.28);
  }
  36% {
    opacity: 0.75;
    transform: scale(1.1);
  }
  62% {
    opacity: 0.8;
    transform: scale(0.82);
  }
  84% {
    opacity: 0.35;
    transform: scale(0.42);
  }
  100% {
    opacity: 0;
    transform: scale(0.12);
  }
}

@keyframes portal-copy-in {
  0%,
  16% {
    opacity: 0;
    transform: translate(-50%, 12px);
  }
  30% {
    opacity: 1;
    transform: translate(-50%, 0);
  }
  86% {
    opacity: 1;
    transform: translate(-50%, 0);
  }
  97% {
    opacity: 0;
    transform: translate(-50%, -6px);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -6px);
  }
}

@keyframes portal-copy-out {
  0%,
  14% {
    opacity: 0;
    transform: translate(-50%, 10px);
  }
  36% {
    opacity: 1;
    transform: translate(-50%, 0);
  }
  82% {
    opacity: 1;
    transform: translate(-50%, 0);
  }
  96% {
    opacity: 0;
    transform: translate(-50%, -6px);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -6px);
  }
}

@keyframes portal-light-in {
  0%,
  70% {
    opacity: 0;
    transform: scale(0.6);
  }
  80% {
    opacity: 0.95;
    transform: scale(1);
  }
  90% {
    opacity: 0.5;
    transform: scale(1.14);
  }
  100% {
    opacity: 0;
    transform: scale(1.4);
  }
}

@keyframes portal-light-out {
  0%,
  54% {
    opacity: 0;
    transform: scale(1.45);
  }
  64% {
    opacity: 0.28;
    transform: scale(1.16);
  }
  78% {
    opacity: 0.95;
    transform: scale(0.78);
  }
  86% {
    opacity: 0.82;
    transform: scale(0.28);
  }
  93% {
    opacity: 0.4;
    transform: scale(0.1);
  }
  100% {
    opacity: 0;
    transform: scale(0.02);
  }
}

@keyframes portal-flash-in {
  0%,
  70% {
    opacity: 0;
  }
  80% {
    opacity: 0.85;
  }
  90% {
    opacity: 0.32;
  }
  100% {
    opacity: 0;
  }
}

@keyframes portal-flash-out {
  0%,
  76% {
    opacity: 0;
  }
  84% {
    opacity: 0.88;
  }
  93% {
    opacity: 0.3;
  }
  100% {
    opacity: 0;
  }
}

@keyframes portal-scene-out {
  0%,
  14% {
    opacity: 0;
    filter: blur(6px);
    transform: scale(1.1);
  }
  36% {
    opacity: 1;
    filter: blur(0);
    transform: scale(1);
  }
  62% {
    opacity: 1;
    filter: blur(0);
    transform: scale(1.02);
  }
  84% {
    opacity: 1;
    filter: blur(0);
    transform: scale(1.02);
  }
  100% {
    opacity: 0;
    filter: blur(2px);
    transform: scale(0.94);
  }
}

@keyframes portal-guide-out {
  0%,
  14% {
    opacity: 0;
    transform: translateY(12px) scale(0.98);
  }
  36% {
    opacity: 0.9;
    transform: translateY(0) scale(1);
  }
  62% {
    opacity: 0.9;
    transform: translateY(-2px) scale(1);
  }
  84% {
    opacity: 0.4;
    transform: translateY(4px) scale(0.99);
  }
  100% {
    opacity: 0;
    transform: translateY(14px) scale(0.95);
  }
}

@keyframes portal-rings-out {
  0%,
  14% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(1.12) rotate(8deg);
  }
  36% {
    opacity: 0.78;
    transform: translate(-50%, -50%) scale(1) rotate(0deg);
  }
  62% {
    opacity: 0.8;
    transform: translate(-50%, -50%) scale(0.86) rotate(-8deg);
  }
  84% {
    opacity: 0.36;
    transform: translate(-50%, -50%) scale(0.55) rotate(-18deg);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.2) rotate(-30deg);
  }
}

@keyframes portal-gate-out {
  0%,
  14% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(1.08);
  }
  36% {
    opacity: 0.55;
    transform: translate(-50%, -50%) scale(1);
  }
  62% {
    opacity: 0.5;
    transform: translate(-50%, -50%) scale(0.9);
  }
  84% {
    opacity: 0.24;
    transform: translate(-50%, -50%) scale(0.55);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.24);
  }
}

@keyframes portal-star-out {
  0%,
  84% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.2) rotate(0deg);
  }
  89% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1.06) rotate(45deg);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.04) rotate(120deg);
  }
}

@keyframes portal-veil-out {
  0% {
    opacity: 0;
  }
  14% {
    opacity: 1;
  }
  84% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}

@media (max-width: 760px) {
  .portal-scene__art {
    background-image: var(--astral-scene-mobile);
  }

  .portal-scene__shade {
    background:
      linear-gradient(180deg, rgba(8, 9, 27, 0.42) 0%, transparent 22%),
      linear-gradient(0deg, rgba(8, 9, 27, 0.9) 0%, rgba(8, 9, 27, 0.32) 28%, transparent 58%);
  }

  .portal-rings {
    top: 37%;
    width: min(86vmin, 420px);
  }

  .portal-runes {
    --ring-radius: min(37vmin, 150px);
    top: 37%;
    width: min(82vmin, 340px);
  }

  .portal-gate-stage {
    top: 38%;
    width: min(58vmin, 260px);
  }

  .portal-guide-stage {
    bottom: 18.5%;
    height: 38%;
  }

  .portal-copy {
    bottom: clamp(24px, 6vh, 56px);
    width: min(92%, 360px);
  }

  .portal-copy strong {
    font-size: 17px;
    letter-spacing: 0.2em;
  }

  .portal-copy__cn {
    margin-top: 8px;
    font-size: 14px;
  }

  .portal-copy p {
    margin-top: 8px;
    font-size: 11px;
    letter-spacing: 0.12em;
  }

  .portal-light img {
    width: 190%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .tavern-portal {
    display: none;
  }
}
</style>
