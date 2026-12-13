<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { prefs } from '@/lib/prefs'

const props = defineProps<{ mode: 'full' | 'slim' }>()
const route = useRoute()

const covers = ref<string[]>([])
const cur = ref(0)
const ready = ref(false)
let timer: number | undefined

/** 全屏壁纸：头图铺满视口并固定在底下，内容浮在它上面 */
const fullscreen = computed(() => prefs.wallpaper === 'full' || prefs.wallpaper === 'transparent')

/* ---------- 波浪 ----------
   三层 SVG，路径用 Q + T（二次贝塞尔 + 平滑反射），周期起点切线天然连续，
   所以横向循环时没有接缝。动画改的是 viewBox 的 x，不是 transform，
   这样 SVG 视口不动，内容在视口里滚，边缘不会露出亚像素缝。 */
const waveEls = ref<(SVGSVGElement | null)[]>([])
const WAVE_SPEEDS = [18, 12, 8]
let raf = 0
let waveRunning = false

function stepWave() {
  const t = performance.now() / 1000
  waveEls.value.forEach((svg, i) => {
    svg?.setAttribute('viewBox', `${((t / WAVE_SPEEDS[i]) % 1) * 2880} 0 1440 200`)
  })
  if (waveRunning) raf = requestAnimationFrame(stepWave)
}

function startWave() {
  if (waveRunning) return
  waveRunning = true
  raf = requestAnimationFrame(stepWave)
}

function stopWave() {
  waveRunning = false
  cancelAnimationFrame(raf)
}

function onVisibility() {
  // 页面切到后台就停掉，回来再续上
  if (document.hidden) stopWave()
  else startWave()
}

const SPARKS = [
  { left: '11%', top: '20%', size: 22, delay: '0s' },
  { left: '86%', top: '16%', size: 16, delay: '-1.1s' },
  { left: '74%', top: '62%', size: 26, delay: '-2.3s' },
  { left: '22%', top: '66%', size: 14, delay: '-0.6s' },
  { left: '52%', top: '12%', size: 12, delay: '-1.7s' },
]

async function loadCovers() {
  try {
    const res = await fetch('/api/cover-list')
    if (!res.ok) return
    const data = await res.json()
    covers.value = (data.urls || []).slice(0, 12)
  } catch {
    /* 没有配图就用默认渐变底 */
  } finally {
    ready.value = true
  }
}

onMounted(() => {
  loadCovers()
  timer = window.setInterval(() => {
    if (!covers.value.length || !prefs.carousel) return
    cur.value = (cur.value + 1) % covers.value.length
  }, 6500)
  startWave()
  document.addEventListener('visibilitychange', onVisibility)
})

onBeforeUnmount(() => {
  clearInterval(timer)
  stopWave()
  document.removeEventListener('visibilitychange', onVisibility)
})
</script>

<template>
  <section class="hero" :class="fullscreen ? 'is-bg' : props.mode === 'full' ? 'is-full' : 'is-slim'">
    <!-- 底图：配了轮播图就用图，否则是粉蓝渐变 -->
    <div class="absolute inset-0 overflow-hidden">
      <img
        v-for="(u, i) in covers"
        :key="u"
        :src="u"
        alt=""
        referrerpolicy="no-referrer"
        class="absolute inset-0 h-full w-full object-cover transition-opacity duration-1000 ease-out"
        :class="i === cur ? 'opacity-100' : 'opacity-0'"
      />
      <div v-if="ready && !covers.length" class="hero-default absolute inset-0"></div>
    </div>

    <!-- 星光点缀 -->
    <svg
      v-for="(s, i) in SPARKS"
      :key="i"
      class="spark"
      viewBox="0 0 24 24"
      :style="{ left: s.left, top: s.top, width: s.size + 'px', height: s.size + 'px', animationDelay: s.delay }"
      aria-hidden="true"
    >
      <path d="M12 1.5l2.4 8.1 8.1 2.4-8.1 2.4-2.4 8.1-2.4-8.1L1.5 12l8.1-2.4z" fill="currentColor" />
    </svg>

    <div class="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/20 to-transparent"></div>

    <!-- 波浪关掉时，头图底部淡出到页面底色 -->
    <div
      v-if="!prefs.wave && !fullscreen"
      class="absolute inset-x-0 bottom-0 h-32"
      style="background: linear-gradient(to top, var(--surface), transparent)"
    ></div>

    <!-- 三层波浪。后两层用自上而下的透明度渐变填充，边缘是渐隐的，不会出现硬边 -->
    <div v-if="prefs.wave && !fullscreen" class="wave" aria-hidden="true">
      <svg :ref="(el) => (waveEls[0] = el as SVGSVGElement)" viewBox="0 0 1440 200" preserveAspectRatio="none">
        <path
          d="M0,120 Q360,160 720,120 T1440,120 T2160,120 T2880,120 T3600,120 T4320,120 L4320,200 L0,200 Z"
          fill="var(--surface)"
        />
      </svg>
      <svg
        :ref="(el) => (waveEls[1] = el as SVGSVGElement)"
        viewBox="0 0 1440 200"
        preserveAspectRatio="none"
        style="opacity: 0.75"
      >
        <defs>
          <linearGradient id="wave-g2" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style="stop-color: var(--surface); stop-opacity: 0.15" />
            <stop offset="100%" style="stop-color: var(--surface); stop-opacity: 0.75" />
          </linearGradient>
        </defs>
        <path
          d="M0,80 Q240,120 480,80 T960,80 T1440,80 T1920,80 T2400,80 T2880,80 T3360,80 T3840,80 T4320,80 L4320,200 L0,200 Z"
          fill="url(#wave-g2)"
        />
      </svg>
      <svg
        :ref="(el) => (waveEls[2] = el as SVGSVGElement)"
        viewBox="0 0 1440 200"
        preserveAspectRatio="none"
        style="opacity: 0.6"
      >
        <defs>
          <linearGradient id="wave-g3" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style="stop-color: var(--surface); stop-opacity: 0.12" />
            <stop offset="100%" style="stop-color: var(--surface); stop-opacity: 0.65" />
          </linearGradient>
        </defs>
        <path
          d="M0,60 Q180,95 360,60 T720,60 T1080,60 T1440,60 T1800,60 T2160,60 T2520,60 T2880,60 T3240,60 T3600,60 T3960,60 T4320,60 L4320,200 L0,200 Z"
          fill="url(#wave-g3)"
        />
      </svg>
    </div>

    <!-- 标题。全屏壁纸时内容会浮在图上，这里就不重复了 -->
    <div
      v-if="!fullscreen"
      class="page relative z-10 flex h-full flex-col items-center justify-center px-4 text-center"
    >
      <h1
        class="font-black leading-tight tracking-[-.02em] text-white drop-shadow-[0_2px_16px_rgba(0,0,0,.28)]"
        :class="props.mode === 'full' ? 'text-[clamp(32px,5vw,52px)]' : 'text-[clamp(22px,3vw,32px)]'"
      >
        {{ props.mode === 'full' ? 'MoeBLog' : route.meta.title || 'MoeBLog' }}
      </h1>
      <p v-if="props.mode === 'full'" class="mt-2.5 text-[clamp(13.5px,1.4vw,16px)] font-medium text-white/90 drop-shadow-[0_1px_8px_rgba(0,0,0,.3)]">
        一个人的二次元小站
      </p>
    </div>
  </section>
</template>

<style scoped>
.hero {
  position: relative;
  width: 100%;
  overflow: hidden;
}
.hero.is-full {
  height: clamp(270px, 34vh, 350px);
}
.hero.is-slim {
  height: clamp(165px, 20vh, 215px);
}
/* 全屏壁纸：铺满视口并固定在内容下面 */
.hero.is-bg {
  position: fixed;
  inset: 0;
  z-index: 0;
  height: 100dvh;
}

/* 手机上头图压矮，把首屏留给内容 */
@media (max-width: 640px) {
  .hero.is-full {
    height: 190px;
  }
  .hero.is-slim {
    height: 104px;
  }
  /* 波浪层不跟着压的话，120px 里有近一半是实心 surface，
     会把 body::before 的点状底纹整段盖掉，看着像头图和内容之间空了一条 */
  .wave {
    height: 56px;
  }
}

/* 三层波浪叠在头图底部，SVG 各自铺满容器。
   路径周期 1440、内容画了三个周期，动画把 viewBox 的 x 从 0 滚到 2880 再循环。 */
.wave {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 6;
  height: 120px;
  overflow: hidden;
  pointer-events: none;
}
.wave svg {
  position: absolute;
  left: 0;
  bottom: 0;
  width: 100%;
  height: 100%;
}

@media (max-width: 640px) {
  .wave {
    height: 84px;
  }
}

/* 没配轮播图时的默认底：粉到蓝的柔和渐变，叠一层细网格 */
.hero-default {
  background:
    radial-gradient(70% 90% at 14% 18%, color-mix(in oklch, var(--primary) 78%, transparent), transparent 66%),
    radial-gradient(64% 84% at 88% 24%, color-mix(in oklch, var(--accent) 78%, transparent), transparent 66%),
    linear-gradient(135deg, oklch(72% 0.13 var(--hue)), oklch(74% 0.1 calc(var(--hue) - 130)));
}
.hero-default::after {
  content: '';
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(to right, rgba(255, 255, 255, 0.1) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(255, 255, 255, 0.1) 1px, transparent 1px);
  background-size: 52px 52px;
  mask-image: radial-gradient(80% 75% at 50% 35%, #000, transparent 78%);
}

.spark {
  position: absolute;
  z-index: 5;
  color: rgba(255, 255, 255, 0.9);
  animation: twinkle 3.6s ease-in-out infinite;
}

@keyframes twinkle {
  0%,
  100% {
    opacity: 0.25;
    transform: scale(0.7) rotate(0deg);
  }
  50% {
    opacity: 1;
    transform: scale(1.1) rotate(20deg);
  }
}
</style>
