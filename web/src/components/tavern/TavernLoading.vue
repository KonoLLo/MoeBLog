<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{ slow?: boolean }>()
const emit = defineEmits<{ (event: 'retry'): void }>()

const elapsed = ref(0)
let ticker: number | undefined
let startedAt = 0

const title = computed(() => {
  if (props.slow) return '星界通道仍在等待回应'
  if (elapsed.value < 2) return '正在开启星界之门'
  if (elapsed.value < 5) return '正在寻找你的秘境'
  if (elapsed.value < 8) return '正在同步异世界'
  return '星门即将稳定'
})

const subtitle = computed(() => {
  if (props.slow) return '通道响应较慢，请检查酒馆服务；也可以重新尝试连接。'
  if (elapsed.value < 2) return '星月的光辉正在回应你的召唤……'
  if (elapsed.value < 5) return '引导者正在为你点亮前方的道路……'
  if (elapsed.value < 8) return '星轨交汇，空间通道逐渐稳定……'
  return '最后一道星界回响正在传来……'
})

function syncElapsed() {
  elapsed.value = Math.floor((Date.now() - startedAt) / 1000)
}

function restart() {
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

onMounted(() => {
  startedAt = Date.now()
  ticker = window.setInterval(syncElapsed, 500)
})

onBeforeUnmount(() => {
  window.clearInterval(ticker)
})
</script>

<template>
  <div class="astral-loading" :class="{ 'is-slow': slow }" data-testid="tavern-loading">
    <div class="astral-loading__art" aria-hidden="true"></div>
    <div class="astral-loading__shade" aria-hidden="true"></div>
    <div class="astral-loading__grain" aria-hidden="true"></div>
    <div class="astral-loading__content">
      <div class="astral-loading__eyebrow" aria-hidden="true">
        <span></span> MOEBLOG · PRIVATE DIMENSION <span></span>
      </div>
      <div class="astral-loading__heading" aria-hidden="true">
        <span class="astral-loading__ornament">✧　☾　✧</span>
        <h2>星月秘境</h2>
        <p>ASTRAL SANCTUARY</p>
      </div>
      <div class="astral-loading__status">
        <div class="astral-loading__seal" aria-hidden="true">
          <span class="seal-ring seal-ring--one"></span>
          <span class="seal-ring seal-ring--two"></span>
          <span class="seal-star">✦</span>
        </div>
        <div class="astral-loading__message" role="status" aria-live="polite" aria-atomic="true">
          <h3>{{ title }}</h3>
          <p>{{ subtitle }}</p>
        </div>
        <div class="astral-loading__progress" aria-hidden="true"><i></i></div>
        <div class="astral-loading__foot">
          <span aria-hidden="true">✦ 星轨同步</span>
          <span aria-hidden="true">月光指引</span>
          <span class="astral-loading__elapsed" aria-hidden="true">{{ elapsed }}s</span>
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
    </div>
    <div class="astral-loading__corner astral-loading__corner--tl" aria-hidden="true">✧</div>
    <div class="astral-loading__corner astral-loading__corner--tr" aria-hidden="true">☾</div>
    <div class="astral-loading__corner astral-loading__corner--bl" aria-hidden="true">✦</div>
    <div class="astral-loading__corner astral-loading__corner--br" aria-hidden="true">✧</div>
  </div>
</template>

<style scoped>
.astral-loading {
  position: absolute;
  z-index: 2;
  inset: 0;
  overflow: hidden;
  isolation: isolate;
  color: #f6edff;
  background: #090718;
  font-family: inherit;
}

.astral-loading__art {
  position: absolute;
  inset: -2%;
  background-image: url('/deco/astral-gateway.webp');
  background-position: center 48%;
  background-size: cover;
  transform: scale(1.035);
  animation: astral-drift 24s ease-in-out infinite alternate;
  will-change: transform;
}

.astral-loading__shade {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(90deg, rgba(7, 5, 22, 0.78) 0%, rgba(12, 7, 31, 0.38) 30%, rgba(12, 7, 31, 0.12) 58%, rgba(8, 5, 24, 0.28) 100%),
    linear-gradient(0deg, rgba(7, 5, 20, 0.74), transparent 34%, rgba(7, 5, 20, 0.24) 100%),
    radial-gradient(ellipse at 50% 48%, transparent 28%, rgba(5, 3, 18, 0.38) 100%);
}

.astral-loading__grain {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0.28;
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
  justify-content: space-between;
  align-items: flex-start;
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

.astral-loading__ornament {
  display: block;
  margin-bottom: 12px;
  color: #f0d69d;
  font-size: 18px;
  letter-spacing: 0.28em;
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
  background: linear-gradient(90deg, rgba(14, 8, 34, 0.55), rgba(14, 8, 34, 0.08));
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

.seal-star {
  font-size: 20px;
  text-shadow: 0 0 18px #e9c7ff;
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

@keyframes astral-drift {
  from {
    transform: scale(1.035) translate3d(0, 0, 0);
  }
  to {
    transform: scale(1.11) translate3d(-1.2%, 0.7%, 0);
  }
}

@keyframes star-drift {
  to {
    background-position: 80px -100px, -70px 90px, 110px -80px, -90px 120px;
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

@media (max-width: 700px) {
  .astral-loading__art {
    background-image: url('/deco/astral-gateway-mobile.webp');
    background-position: center;
  }

  .astral-loading__shade {
    background:
      linear-gradient(0deg, rgba(7, 5, 22, 0.86), rgba(7, 5, 22, 0.08) 75%),
      linear-gradient(90deg, rgba(7, 5, 22, 0.28), transparent);
  }

  .astral-loading__content {
    padding: 24px;
  }

  .astral-loading__heading {
    margin-top: 10vh;
  }

  .astral-loading__status {
    width: min(100%, 380px);
    margin-bottom: 5vh;
    padding: 17px 18px;
    background: rgba(12, 7, 31, 0.46);
  }

  .astral-loading__eyebrow {
    font-size: 8px;
    letter-spacing: 0.18em;
  }
}

@media (prefers-reduced-motion: reduce) {
  .astral-loading__art,
  .astral-loading__grain,
  .seal-ring,
  .astral-loading__progress i {
    animation: none;
  }

  .astral-loading__art {
    transform: none;
  }

  .astral-loading__retry {
    transition: none;
  }
}
</style>
