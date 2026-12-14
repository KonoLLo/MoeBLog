<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Sparkles } from 'lucide-vue-next'

type Phase = 'enter' | 'leave'

const phase = ref<Phase>('enter')
const visible = ref(false)
const run = ref(0)
const route = useRoute()
const router = useRouter()
let timer: number | undefined

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

function play(next: Phase) {
  if (reducedMotion()) return
  phase.value = next
  run.value += 1
  visible.value = true
  clearTimeout(timer)
  timer = window.setTimeout(() => {
    visible.value = false
  }, next === 'enter' ? 1180 : 980)
}

const stopGuard = router.beforeEach((to, from) => {
  if (to.name === 'tavern' && from.name !== 'tavern') play('enter')
  else if (from.name === 'tavern' && to.name !== 'tavern') play('leave')
})

onMounted(() => {
  // 直接打开 /tavern/ 时 App 的守卫可能还没来得及注册，这里补一次入场
  if (route.name === 'tavern' && !visible.value) play('enter')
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
    :class="`is-${phase}`"
    :data-phase="phase"
    data-testid="tavern-portal"
    aria-hidden="true"
  >
    <div class="tavern-portal__veil"></div>

    <div class="tavern-portal__content">
      <span class="tavern-portal__ring tavern-portal__ring--outer"></span>
      <span class="tavern-portal__ring tavern-portal__ring--inner"></span>

      <span class="tavern-portal__sigil"><Sparkles class="size-7" /></span>

      <div class="tavern-portal__caption">
        <span>TAVERN</span>
        <small>{{ phase === 'enter' ? '正在进入酒馆' : '正在离开酒馆' }}</small>
      </div>
    </div>

    <span class="tavern-portal__sweep"></span>
  </div>
</template>

<style scoped>
.tavern-portal {
  position: fixed;
  z-index: 140;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  contain: layout paint style;
}

.tavern-portal__veil {
  position: absolute;
  inset: -2px;
  background:
    radial-gradient(circle at 50% 48%, color-mix(in oklch, var(--color-primary) 34%, transparent) 0, transparent 33%),
    radial-gradient(circle at 50% 48%, color-mix(in oklch, var(--color-accent) 20%, transparent) 0, transparent 62%),
    radial-gradient(circle at 12% 4%, color-mix(in oklch, var(--color-primary) 20%, transparent), transparent 42%),
    radial-gradient(circle at 88% 96%, color-mix(in oklch, var(--color-accent) 16%, transparent), transparent 44%),
    #070812;
  will-change: clip-path, opacity;
}

/* 低对比度星点，营造深色二次元夜空而不是纯黑遮罩 */
.tavern-portal__veil::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image:
    radial-gradient(circle, rgba(255, 255, 255, 0.65) 0.7px, transparent 1px),
    radial-gradient(circle, color-mix(in oklch, var(--color-primary) 65%, transparent) 0.9px, transparent 1.2px),
    radial-gradient(circle, color-mix(in oklch, var(--color-accent) 60%, transparent) 0.8px, transparent 1.1px);
  background-position: 0 0, 22px 30px, 12px 16px;
  background-size: 54px 54px, 78px 78px, 112px 112px;
  opacity: 0.25;
}

.tavern-portal__veil::after {
  content: '';
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 50% 48%, transparent 18%, rgba(4, 5, 12, 0.42) 72%, rgba(3, 4, 10, 0.72) 100%);
}

.tavern-portal__content {
  position: absolute;
  z-index: 2;
  left: 50%;
  top: 48%;
  display: flex;
  width: 230px;
  height: 230px;
  align-items: center;
  justify-content: center;
  transform: translate(-50%, -50%);
  will-change: opacity, transform;
}

.tavern-portal__ring {
  position: absolute;
  border-radius: 50%;
}

.tavern-portal__ring--outer {
  inset: 0;
  border: 1px solid color-mix(in oklch, var(--color-primary) 50%, transparent);
  border-block-color: color-mix(in oklch, var(--color-accent) 78%, transparent);
  box-shadow:
    0 0 42px color-mix(in oklch, var(--color-primary) 18%, transparent),
    inset 0 0 32px color-mix(in oklch, var(--color-accent) 8%, transparent);
}

.tavern-portal__ring--inner {
  inset: 24px;
  border: 1px dashed color-mix(in oklch, var(--color-accent) 36%, transparent);
}

.tavern-portal__sigil {
  display: grid;
  width: 84px;
  height: 84px;
  place-items: center;
  border: 1px solid color-mix(in oklch, var(--color-primary) 62%, transparent);
  border-radius: 28px;
  color: color-mix(in oklch, var(--color-on-primary) 75%, white);
  background: linear-gradient(135deg, color-mix(in oklch, var(--color-primary) 88%, #0a0c17), color-mix(in oklch, var(--color-accent) 62%, #0a0c17));
  box-shadow:
    0 0 48px color-mix(in oklch, var(--color-primary) 38%, transparent),
    inset 0 1px 0 rgba(255, 255, 255, 0.3);
  transform: rotate(-6deg);
}

.tavern-portal__caption {
  position: absolute;
  top: calc(100% + 18px);
  text-align: center;
  white-space: nowrap;
}

.tavern-portal__caption span {
  display: block;
  background: linear-gradient(100deg, color-mix(in oklch, var(--color-primary) 55%, white), color-mix(in oklch, var(--color-accent) 55%, white));
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  font-family: var(--font-brand);
  font-size: 24px;
  letter-spacing: 0.24em;
  text-indent: 0.24em;
}

.tavern-portal__caption small {
  display: block;
  margin-top: 3px;
  color: color-mix(in oklch, var(--color-page) 42%, white);
  font-size: 10.5px;
  letter-spacing: 0.22em;
}

.tavern-portal__sweep {
  position: absolute;
  z-index: 3;
  top: -20%;
  left: -45%;
  width: 28%;
  height: 140%;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.14), transparent);
  transform: rotate(16deg);
  opacity: 0;
  will-change: transform, opacity;
}

/* ---- 入场：先合拢，再像传送门一样从中路展开 ---- */
.is-enter .tavern-portal__veil {
  animation: portal-enter 1.15s var(--ease-out) both;
}

.is-enter .tavern-portal__content {
  animation: portal-content 1.15s var(--ease-out) both;
}

.is-enter .tavern-portal__ring--outer {
  animation: portal-ring 1.15s var(--ease-out) both;
}

.is-enter .tavern-portal__ring--inner {
  animation: portal-ring-inner 1.15s linear both;
}

.is-enter .tavern-portal__sweep {
  animation: portal-sweep 0.9s var(--ease-out) 0.28s both;
}

/* ---- 离场：先合上，再淡出到目标页面 ---- */
.is-leave .tavern-portal__veil {
  animation: portal-leave 0.95s var(--ease) both;
}

.is-leave .tavern-portal__content {
  animation: portal-content-leave 0.95s var(--ease) both;
}

.is-leave .tavern-portal__ring--outer {
  animation: portal-ring-leave 0.95s var(--ease) both;
}

.is-leave .tavern-portal__ring--inner {
  animation: portal-ring-inner 0.95s linear both;
}

.is-leave .tavern-portal__sweep {
  animation: portal-sweep 0.78s var(--ease) both;
}

@keyframes portal-enter {
  0% {
    clip-path: circle(0% at 50% 48%);
    opacity: 0;
  }
  12% {
    opacity: 1;
  }
  27%,
  58% {
    clip-path: circle(142% at 50% 48%);
    opacity: 1;
  }
  100% {
    clip-path: circle(0% at 50% 48%);
    opacity: 0;
  }
}

@keyframes portal-leave {
  0% {
    clip-path: circle(0% at 50% 48%);
    opacity: 0;
  }
  18%,
  64% {
    clip-path: circle(142% at 50% 48%);
    opacity: 1;
  }
  100% {
    clip-path: circle(142% at 50% 48%);
    opacity: 0;
  }
}

@keyframes portal-content {
  0%,
  8% {
    opacity: 0;
    transform: translate(-50%, -46%) scale(0.9);
  }
  25%,
  52% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
  72%,
  100% {
    opacity: 0;
    transform: translate(-50%, -53%) scale(1.03);
  }
}

@keyframes portal-content-leave {
  0%,
  5% {
    opacity: 0;
    transform: translate(-50%, -47%) scale(0.94);
  }
  22%,
  58% {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -52%) scale(1.02);
  }
}

@keyframes portal-ring {
  0% {
    transform: rotate(-28deg) scale(0.56);
    opacity: 0;
  }
  30%,
  66% {
    transform: rotate(18deg) scale(1);
    opacity: 1;
  }
  100% {
    transform: rotate(46deg) scale(1.16);
    opacity: 0;
  }
}

@keyframes portal-ring-inner {
  from {
    transform: rotate(0deg);
    opacity: 0;
  }
  30% {
    opacity: 0.9;
  }
  to {
    transform: rotate(320deg);
    opacity: 0;
  }
}

@keyframes portal-ring-leave {
  0% {
    transform: rotate(-16deg) scale(1.1);
    opacity: 0;
  }
  22%,
  62% {
    transform: rotate(12deg) scale(1);
    opacity: 1;
  }
  100% {
    transform: rotate(34deg) scale(0.62);
    opacity: 0;
  }
}

@keyframes portal-sweep {
  0% {
    transform: translateX(0) rotate(16deg);
    opacity: 0;
  }
  18% {
    opacity: 0.8;
  }
  100% {
    transform: translateX(620%) rotate(16deg);
    opacity: 0;
  }
}

@media (max-width: 640px) {
  .tavern-portal__content {
    width: 190px;
    height: 190px;
  }
  .tavern-portal__sigil {
    width: 72px;
    height: 72px;
    border-radius: 24px;
  }
  .tavern-portal__caption span {
    font-size: 20px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .tavern-portal {
    display: none;
  }
}
</style>
