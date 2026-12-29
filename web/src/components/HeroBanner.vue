<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { prefs } from '@/lib/prefs'
import { RequestScope } from '@/lib/abort'
import { publicAssetUrl } from '@/lib/assets'
import { whenPageLoaded } from '@/lib/postLoad'
import {
  SITE_DEFAULTS,
  assetDisplayUrl,
  isInternalLink,
  linkUrl,
  loadSiteConfig,
  siteCoverUrls,
  siteNumber,
  useSiteConfig,
} from '@/lib/siteConfig'

const props = defineProps<{ mode: 'full' | 'slim' }>()

const cfg = useSiteConfig()
const decoHero = computed(() => assetDisplayUrl(cfg.value.deco_hero_url))
const heroCopy = computed(() => {
  if (props.mode !== 'full') return null
  const title = (cfg.value.hero_title || '').trim()
  const subtitle = (cfg.value.hero_subtitle || '').trim()
  const primaryText = (cfg.value.hero_primary_text || '').trim()
  const primaryUrl = linkUrl(cfg.value.hero_primary_url)
  const secondaryText = (cfg.value.hero_secondary_text || '').trim()
  const secondaryUrl = linkUrl(cfg.value.hero_secondary_url)
  const primary = primaryText && primaryUrl ? { text: primaryText, url: primaryUrl } : null
  const secondary = secondaryText && secondaryUrl ? { text: secondaryText, url: secondaryUrl } : null
  if (!title && !subtitle && !primary && !secondary) return null
  return { title, subtitle, primary, secondary }
})
const carouselSec = computed(() =>
  siteNumber(cfg.value.hero_carousel_seconds, SITE_DEFAULTS.heroCarouselSeconds, 2, 60),
)

function ctaProps(item: { text: string; url: string }) {
  return isInternalLink(item.url) ? { to: item.url } : { href: item.url }
}

const sky = '/deco/hero-sky.jpg'
function isSky(url:string) {
  return url === publicAssetUrl(sky)
}
function skySources(url:string) {
  if (!isSky(url)) return undefined
  return publicAssetUrl('/deco/hero-sky-mobile.webp') + ' 1200w, ' +
    publicAssetUrl('/deco/hero-sky-hd.webp') + ' 2172w'
}
/** Built-in responsive sky images retain the original JPEG fallback. */
function fallbackSkySource(event: Event): void {
  (event.target as HTMLImageElement)?.removeAttribute('srcset')
}
const covers = ref<string[]>([])
const loaded = ref<boolean[]>([])
const cur = ref(0)
const ready = ref(false)
let timer: number | undefined
let unmounted = false
let nextCoverToken = 0

function ensureCover(index: number) {
  if (index < 0 || index >= covers.value.length || loaded.value[index]) return
  loaded.value[index] = true
}

function scheduleNextCover() {
  const token = ++nextCoverToken
  void whenPageLoaded().then(() => {
    if (unmounted || token !== nextCoverToken) return
    if (!prefs.carousel || covers.value.length <= 1) return
    ensureCover((cur.value + 1) % covers.value.length)
  })
}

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
let waveStarted = false
let inView = true
const heroEl = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | undefined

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
  if (document.hidden || !inView || !prefs.wave) stopWave()
  else if (waveStarted) startWave()
}

const SPARKS = [
  { left: '12%', top: '22%', size: 18, delay: '0s' },
  { left: '84%', top: '18%', size: 14, delay: '-1.4s' },
  { left: '70%', top: '60%', size: 20, delay: '-2.6s' },
]

/** 三只远近不同的飞鸟：size 兼作视差（远的更小更慢），delay 用负值错开相位 */
const BIRDS = [
  { style: { top: '26%', width: '26px', animationDuration: '26s', animationDelay: '-4s' } },
  { style: { top: '38%', width: '18px', animationDuration: '34s', animationDelay: '-17s' } },
  { style: { top: '17%', width: '13px', animationDuration: '44s', animationDelay: '-29s' } },
]

const coverScope = new RequestScope()
async function loadCovers() {
  const signal = coverScope.next()
  let urls: string[] = []
  try {
    const cfg = await loadSiteConfig()
    if (signal.aborted) return
    if (!cfg.cover_album && typeof cfg.cover_urls === 'string') {
      urls = siteCoverUrls(cfg.cover_urls, 12).map(publicAssetUrl)
    } else {
      const res = await fetch('/api/cover-list', { signal, ...(cfg.cover_album?{cache:'no-store' as const}:{}) })
      if (res.ok) {
        const data = await res.json()
        urls = siteCoverUrls(JSON.stringify(data.urls??[]),12).map(publicAssetUrl)
      }
    }
  } catch {
    /* 没有配图就用默认渐变底 */
  }
  if (unmounted || signal.aborted) return
  covers.value = urls
  loaded.value = urls.map(() => false)
  cur.value = 0
  if (urls.length) ensureCover(0)
  scheduleNextCover()
  ready.value = true
}

onMounted(() => {
  loadCovers()
  startTimer()
  if (heroEl.value && typeof IntersectionObserver !== 'undefined') {
    observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting
      onVisibility()
    })
    observer.observe(heroEl.value)
  }
  void whenPageLoaded().then(() => {
    if (unmounted) return
    waveStarted = true
    onVisibility()
  })
  document.addEventListener('visibilitychange', onVisibility)
})

function startTimer() {
  clearInterval(timer)
  timer = window.setInterval(() => {
    if (document.hidden || !covers.value.length || !prefs.carousel) return
    cur.value = (cur.value + 1) % covers.value.length
  }, Math.round(carouselSec.value * 1000))
}

watch(carouselSec, startTimer)
watch(() => prefs.wave, onVisibility)

watch(cur, (index) => {
  ensureCover(index)
  scheduleNextCover()
})

watch(
  () => prefs.carousel,
  (on) => {
    if (on) scheduleNextCover()
  },
)

onBeforeUnmount(() => {
  unmounted = true
  observer?.disconnect()
  coverScope.abort()
  clearInterval(timer)
  stopWave()
  document.removeEventListener('visibilitychange', onVisibility)
})
</script>

<template>
  <section
    ref="heroEl"
    class="hero"
    :class="[
      fullscreen ? 'is-bg' : props.mode === 'full' ? 'is-full' : 'is-slim',
      { 'has-copy': !!heroCopy },
    ]"
  >
    <!-- 底图：配了轮播图就用图，否则是粉蓝渐变 -->
    <div class="absolute inset-0 overflow-hidden">
      <template v-for="(u, i) in covers" :key="u">
        <img
          v-if="loaded[i]"
          :src="u"
          :srcset="skySources(u)"
          sizes="100vw"
          :data-sky="isSky(u) || undefined"
          @error="fallbackSkySource"
          alt=""
          referrerpolicy="no-referrer"
          decoding="async"
          :fetchpriority="i === cur ? 'high' : 'low'"
          class="absolute inset-0 h-full w-full object-cover object-[50%_8%] transition-opacity duration-1000 ease-out"
          :class="i === cur ? 'opacity-100' : 'opacity-0'"
        />
      </template>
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

    <!-- ===== 天空装饰层 =====
         纯叠加：全部绝对定位 + pointer-events:none，不参与任何布局计算，
         关掉开关或 prefers-reduced-motion 时只剩静态图形，不会留动画开销。
         素材是手画 SVG 而不是图片：站内现在没有任何可用插画
         （/api/cover-list 返回空、文章封面全是 picsum 占位），
         走图片就得依赖外部素材和后台槽位，先用矢量件把视觉密度补上来。 -->
    <div v-if="prefs.decor && !fullscreen" class="sky" aria-hidden="true">
      <svg class="cloud c1" viewBox="0 0 120 44">
        <g fill="currentColor">
          <ellipse cx="34" cy="29" rx="25" ry="13" />
          <ellipse cx="62" cy="21" rx="21" ry="16" />
          <ellipse cx="88" cy="29" rx="19" ry="12" />
          <rect x="14" y="28" width="92" height="13" rx="6.5" />
        </g>
      </svg>
      <svg class="cloud c2" viewBox="0 0 120 44">
        <g fill="currentColor">
          <ellipse cx="30" cy="30" rx="22" ry="11" />
          <ellipse cx="56" cy="23" rx="19" ry="14" />
          <ellipse cx="80" cy="30" rx="17" ry="10" />
          <rect x="12" y="29" width="82" height="11" rx="5.5" />
        </g>
      </svg>
      <svg class="cloud c3" viewBox="0 0 120 44">
        <g fill="currentColor">
          <ellipse cx="44" cy="26" rx="26" ry="14" />
          <ellipse cx="76" cy="29" rx="20" ry="11" />
          <rect x="20" y="26" width="80" height="13" rx="6.5" />
        </g>
      </svg>

      <svg v-for="(b, i) in BIRDS" :key="'b' + i" class="bird" :style="b.style" viewBox="0 0 32 14">
        <path class="wing" d="M2 10c4.5-7 9-7 13 0 4.5-7 9-7 13 0" />
      </svg>

      <!-- 纸飞机沿这条虚线弧划过，飞机本身用位移＋旋转近似 -->
      <svg class="trail" viewBox="0 0 400 160" preserveAspectRatio="none">
        <path d="M6 152C96 152 156 112 208 72s112-58 188-58" />
      </svg>
      <svg class="plane" viewBox="0 0 32 32">
        <path d="M30 2 2 13.5 12.6 17.8 16.8 29 22 18.6Z" fill="currentColor" />
        <path d="M12.6 17.8 30 2 18.4 21.4Z" fill="rgba(0,0,0,.18)" />
      </svg>
    </div>

    <!-- 后台「装饰插画 → 头图立绘」配了才贴。绝对定位，不参与任何布局计算 -->
    <img
      v-if="decoHero"
      :src="decoHero"
      alt=""
      referrerpolicy="no-referrer"
      class="deco-hero"
      :class="{ floating: prefs.decor }"
    />

    <div v-if="heroCopy" class="hero-copy">
      <h1 v-if="heroCopy.title">{{ heroCopy.title }}</h1>
      <p v-if="heroCopy.subtitle">{{ heroCopy.subtitle }}</p>
      <div v-if="heroCopy.primary || heroCopy.secondary" class="hero-actions">
        <component
          :is="heroCopy.primary && isInternalLink(heroCopy.primary.url) ? RouterLink : 'a'"
          v-if="heroCopy.primary"
          v-bind="ctaProps(heroCopy.primary)"
          class="hero-btn primary"
        >
          {{ heroCopy.primary.text }}
        </component>
        <component
          :is="heroCopy.secondary && isInternalLink(heroCopy.secondary.url) ? RouterLink : 'a'"
          v-if="heroCopy.secondary"
          v-bind="ctaProps(heroCopy.secondary)"
          class="hero-btn secondary"
        >
          {{ heroCopy.secondary.text }}
        </component>
      </div>
    </div>

    <div class="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/20 to-transparent"></div>

    <!-- 波浪关掉时，头图底部淡出到页面底色 -->
    <div
      v-if="!prefs.wave && !fullscreen"
      class="absolute inset-x-0 bottom-0 h-32"
      style="background: linear-gradient(to top, var(--color-page), transparent)"
    ></div>

    <!-- 三层波浪。全部用自上而下的透明度渐变填充，边缘渐隐、能透出头图内容，
         只在最贴底的位置加深到页面底色，和下方内容衔接不出硬边 -->
    <!-- 波浪只是效果层：横幅和全屏壁纸都画，位置贴各自容器的底边 -->
    <div v-if="prefs.wave" class="wave" aria-hidden="true">
      <svg :ref="(el) => (waveEls[0] = el as SVGSVGElement)" viewBox="0 0 1440 200" preserveAspectRatio="none">
        <defs>
          <linearGradient id="wave-g1" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style="stop-color: var(--color-page); stop-opacity: 0.05" />
            <stop offset="60%" style="stop-color: var(--color-page); stop-opacity: 0.38" />
            <stop offset="100%" style="stop-color: var(--color-page); stop-opacity: 0.92" />
          </linearGradient>
        </defs>
        <path
          d="M0,120 Q360,160 720,120 T1440,120 T2160,120 T2880,120 T3600,120 T4320,120 L4320,200 L0,200 Z"
          fill="url(#wave-g1)"
        />
      </svg>
      <svg
        :ref="(el) => (waveEls[1] = el as SVGSVGElement)"
        viewBox="0 0 1440 200"
        preserveAspectRatio="none"
        style="opacity: 0.7"
      >
        <defs>
          <linearGradient id="wave-g2" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style="stop-color: var(--color-page); stop-opacity: 0.08" />
            <stop offset="100%" style="stop-color: var(--color-page); stop-opacity: 0.55" />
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
        style="opacity: 0.55"
      >
        <defs>
          <linearGradient id="wave-g3" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style="stop-color: var(--color-page); stop-opacity: 0.06" />
            <stop offset="100%" style="stop-color: var(--color-page); stop-opacity: 0.45" />
          </linearGradient>
        </defs>
        <path
          d="M0,60 Q180,95 360,60 T720,60 T1080,60 T1440,60 T1800,60 T2160,60 T2520,60 T2880,60 T3240,60 T3600,60 T3960,60 T4320,60 L4320,200 L0,200 Z"
          fill="url(#wave-g3)"
        />
      </svg>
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
  height: clamp(320px, 46vh, 520px);
}
.hero.is-slim {
  height: clamp(180px, 24vh, 260px);
}
/* 内置头图的视线在图高约 21%，给悬浮导航留出空间。 */
.hero:not(.is-bg) img[data-sky] {
  object-position: 50% 0;
  background: #2389ee;
}
.hero.is-slim img[data-sky] {
  object-position: 50% min(0px, 124px - 7vw);
}
@media (max-width: 1440px) {
  .hero:not(.is-bg) img[data-sky] {
    padding-top: clamp(0px, 103px - 7vw, 52px);
  }
}
@media (max-width: 640px) {
  .hero.is-slim img[data-sky] {
    padding-top: clamp(36px, 80px - 7vw, 56px);
  }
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
.hero.is-slim .wave {
  height: 80px;
}
.wave svg {
  position: absolute;
  left: 0;
  bottom: 0;
  width: 100%;
  height: 100%;
}
/* 手机上头图和波浪同步压矮，避免 120px 的大波浪盖住整张头图 */
@media (max-width: 640px) {
  .wave {
    height: 56px;
  }
  .hero.is-slim .wave {
    height: 36px;
  }
}

/* 没配轮播图时的默认底：改成上深下浅的天空向渐变。
   原来是 135° 的粉蓝对撞、整体偏亮，白色装饰件压上去完全看不见；
   顶部压到 58% 亮度后，云／飞鸟／纸飞机才有依托，底部仍淡到接近页面底色，
   和波浪衔接不会出一条硬边。叠一层细网格 */
.hero-default {
  background:
    radial-gradient(70% 90% at 14% 18%, color-mix(in oklch, var(--primary) 78%, transparent), transparent 66%),
    radial-gradient(64% 84% at 88% 24%, color-mix(in oklch, var(--accent) 78%, transparent), transparent 66%),
    linear-gradient(
      180deg,
      oklch(58% 0.14 var(--hue)) 0%,
      oklch(70% 0.12 calc(var(--hue) - 45)) 55%,
      oklch(86% 0.07 calc(var(--hue) - 70)) 100%
    );
}
.hero-default::after {
  content: '';
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(to right, rgba(255, 255, 255, 0.06) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(255, 255, 255, 0.06) 1px, transparent 1px);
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

/* ================= 天空装饰层 ================= */
.sky {
  position: absolute;
  inset: 0;
  z-index: 4;
  overflow: hidden;
  pointer-events: none;
}

/* 云：越远越小越淡越慢，形成视差。位移用 transform，不走 left 以免触发重排。
   白色件在浅色底上会糊成一片，所以每层都压一道冷调投影，
   这样配了深色插画头图和不配图用默认底时都读得出来 */
.cloud {
  position: absolute;
  color: rgba(255, 255, 255, 0.95);
  filter: drop-shadow(0 3px 8px rgba(70, 100, 170, 0.4));
}

/* --o 是这朵云全程的峰值透明度。写成变量而不是直接 opacity，
   是因为 keyframes 里的 opacity 会盖掉静态声明，两边得能配合；
   关掉动画时 keyframes 不生效，就退回这条声明的静态值 */
.c1 {
  --o: 0.68;
  opacity: var(--o);
  top: 16%;
  left: -22%;
  width: 170px;
  animation: sky-drift 78s linear infinite;
}
.c2 {
  --o: 0.42;
  opacity: var(--o);
  top: 48%;
  left: -26%;
  width: 116px;
  animation: sky-drift 112s linear infinite;
  animation-delay: -46s;
}
.c3 {
  --o: 0.28;
  opacity: var(--o);
  top: 6%;
  left: -32%;
  width: 216px;
  animation: sky-drift 146s linear infinite;
  animation-delay: -95s;
}

/* 淡入淡出而不是硬切：.sky 是 overflow:hidden，云走到头会被容器直接裁掉，
   看着就是「突然消失」。所以位移还没走完就先淡出——60% 处开始减，
   86% 处归零，这时它离容器右边还有一段距离，切不到边 */
@keyframes sky-drift {
  0% {
    transform: translateX(0);
    opacity: 0;
  }
  12% {
    opacity: var(--o);
  }
  60% {
    opacity: var(--o);
  }
  86% {
    opacity: 0;
  }
  100% {
    transform: translateX(calc(100vw + 260px));
    opacity: 0;
  }
}

/* 飞鸟：横移途中带一点起伏，翅膀单独做 scaleY 扇动 */
.bird {
  position: absolute;
  left: -8%;
  height: auto;
  aspect-ratio: 32 / 14;
  color: rgba(255, 255, 255, 0.98);
  filter: drop-shadow(0 1px 2px rgba(30, 45, 95, 0.6));
  animation-name: sky-fly;
  animation-timing-function: linear;
  animation-iteration-count: infinite;
}
.bird .wing {
  fill: none;
  stroke: currentColor;
  stroke-width: 2.6;
  stroke-linecap: round;
  transform-origin: 16px 10px;
  animation: flap 1.15s ease-in-out infinite;
}
@keyframes sky-fly {
  0% {
    transform: translate(0, 0);
  }
  50% {
    transform: translate(calc(52vw + 90px), -16px);
  }
  100% {
    transform: translate(calc(104vw + 200px), 8px);
  }
}
@keyframes flap {
  0%,
  100% {
    transform: scaleY(1);
  }
  50% {
    transform: scaleY(0.4);
  }
}

/* 纸飞机沿虚线弧的走向反复掠过。飞机只有 22px，位移直接用 px 而不是百分比，
   百分比是相对自身尺寸的，算出来几乎不动 */
.trail {
  position: absolute;
  left: 5%;
  bottom: 12%;
  width: 66%;
  height: auto;
  aspect-ratio: 400 / 160;
  color: rgba(255, 255, 255, 0.5);
}
.trail path {
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-dasharray: 7 10;
  stroke-linecap: round;
}
.plane {
  position: absolute;
  left: 12%;
  bottom: 30%;
  width: 22px;
  height: auto;
  aspect-ratio: 1;
  color: #fff;
  filter: drop-shadow(0 1px 3px rgba(30, 40, 80, 0.35));
  animation: plane-fly 9s ease-in-out infinite;
}
@keyframes plane-fly {
  0% {
    transform: translate(0, 24px) rotate(-4deg);
    opacity: 0;
  }
  14% {
    opacity: 0.95;
  }
  78% {
    opacity: 0.95;
  }
  100% {
    transform: translate(190px, -104px) rotate(-18deg);
    opacity: 0;
  }
}

/* 配了首页文案的横幅按内容撑高，长副标题在手机也不会被压出容器 */
.hero.is-full.has-copy {
  height: auto;
  min-height: clamp(320px, 46vh, 520px);
}
.hero.is-full.has-copy .hero-copy {
  position: relative;
  inset: auto;
  min-height: inherit;
}

/* 后台配的首页文案：只在首页横幅出现，全部留空时不生成节点 */
.hero-copy {
  position: absolute;
  inset: 0;
  z-index: 7;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 92px clamp(20px, 5vw, 48px) 110px;
  color: #fff;
  text-align: center;
  pointer-events: none;
}
.hero-copy h1 {
  max-width: 900px;
  font-size: clamp(30px, 5vw, 54px);
  font-weight: 800;
  line-height: 1.16;
  letter-spacing: -0.02em;
  text-shadow: 0 2px 20px rgba(20, 30, 60, 0.38);
}
.hero-copy p {
  max-width: 640px;
  font-size: clamp(14px, 2vw, 18px);
  line-height: 1.7;
  color: rgba(255, 255, 255, 0.92);
  text-shadow: 0 1px 10px rgba(20, 30, 60, 0.42);
}
.hero-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 4px;
  pointer-events: auto;
}
.hero-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 42px;
  padding: 8px 22px;
  border-radius: var(--radius-control);
  font-size: 14px;
  font-weight: 700;
  transition:
    transform var(--dur-fast) var(--ease-out),
    filter var(--dur-fast) var(--ease-out);
}
.hero-btn:hover {
  transform: translateY(-2px);
  filter: brightness(1.05);
}
.hero-btn.primary {
  border: 1px solid color-mix(in oklch, var(--color-primary) 70%, white);
  background: var(--color-primary);
  color: var(--on-primary);
  box-shadow: 0 6px 22px color-mix(in oklch, var(--color-primary) 40%, transparent);
}
.hero-btn.secondary {
  border: 1px solid rgba(255, 255, 255, 0.55);
  background: rgba(255, 255, 255, 0.18);
  color: #fff;
  backdrop-filter: blur(8px);
}

/* 后台配的头图立绘：贴在右下，浮在波浪之上、导航之下 */
.deco-hero {
  position: absolute;
  right: 3%;
  bottom: 8%;
  z-index: 5;
  width: auto;
  max-height: min(200px, 66%);
  pointer-events: none;
  filter: drop-shadow(0 10px 20px rgba(20, 30, 60, 0.3));
}
.deco-hero.floating {
  animation: deco-float 6.5s ease-in-out infinite;
}
@keyframes deco-float {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-9px);
  }
}
@media (max-width: 640px) {
  .hero.is-full.has-copy {
    min-height: 280px;
  }
  .hero-copy {
    gap: 8px;
    padding: 68px 18px 56px;
  }
  .hero-actions {
    gap: 8px;
  }
  .hero-btn {
    min-height: 36px;
    padding: 6px 16px;
    font-size: 13px;
  }
  .deco-hero {
    right: 2%;
    bottom: 16%;
    max-height: 118px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .cloud,
  .bird,
  .bird .wing,
  .plane,
  .deco-hero.floating {
    animation: none;
  }
  /* 纸飞机的关键帧把起点做成透明，停掉动画会剩个隐形元素，这里补回可见 */
  .plane {
    opacity: 0.9;
  }
}
</style>
