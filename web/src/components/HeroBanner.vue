<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import HeroLandscape from './HeroLandscape.vue'
import { RouterLink } from 'vue-router'
import { prefs } from '@/lib/prefs'
import { RequestScope } from '@/lib/abort'
import { publicAssetUrl } from '@/lib/assets'
import { useAmbientPolicy } from '@/lib/ambientPolicy'
import {
  SITE_DEFAULTS,
  isInternalLink,
  linkUrl,
  loadSiteConfig,
  siteCoverUrls,
  siteNumber,
  useSiteConfig,
} from '@/lib/siteConfig'

const props = defineProps<{ mode: 'full' | 'slim' }>()

const cfg = useSiteConfig()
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

const covers = ref<string[]>([])
const loaded = ref<boolean[]>([])
const cur = ref(0)
const ready = ref(false)
const { visible, reduced, saveData } = useAmbientPolicy()
const heroEl = ref<HTMLElement | null>(null)
const inView = ref(true)
const animate = computed(() => visible.value && inView.value && !reduced.value && !saveData.value)
const waveEl = ref<SVGSVGElement | null>(null)
watch([waveEl, animate], ([svg, running]) => {
  if (!svg) return
  if (running) svg.unpauseAnimations()
  else svg.pauseAnimations()
}, { flush: 'post' })

const fullscreen = computed(() => prefs.wallpaper === 'full' || prefs.wallpaper === 'transparent')
let observer: IntersectionObserver | undefined

// 只在头图可见时、临近换图才准备下一张，未加载完成前保留当前图片。
const decoded = ref<boolean[]>([])
const failed = ref<boolean[]>([])
const next = computed(() => {
  if (!prefs.carousel || !animate.value) return -1
  for (let offset = 1; offset < covers.value.length; offset++) {
    const i = (cur.value + offset) % covers.value.length
    if (!failed.value[i]) return i
  }
  return -1
})
const due = ref(false)
watch([cur, next, carouselSec], ([, index, seconds], _, onCleanup) => {
  due.value = false
  if (index < 0) return
  const interval = Math.round(seconds * 1000)
  const prepare = window.setTimeout(() => { loaded.value[index] = true }, interval - Math.min(1500, interval / 2))
  const rotate = window.setTimeout(() => { due.value = true }, interval)
  onCleanup(() => { clearTimeout(prepare); clearTimeout(rotate) })
})
watch(() => due.value && next.value >= 0 && decoded.value[next.value], canSwitch => {
  if (canSwitch) cur.value = next.value
})

const landscape = computed(() => ready.value && (!covers.value.length || failed.value[cur.value]))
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
    /* 获取失败时用手绘风景 */
  }
  if (signal.aborted) return
  covers.value = urls
  loaded.value = urls.map(() => false)
  cur.value = 0
  if (urls.length) loaded.value[0] = true
  ready.value = true
}

onMounted(() => {
  loadCovers()
  if (heroEl.value && typeof IntersectionObserver !== 'undefined') {
    observer = new IntersectionObserver(([entry]) => {
      inView.value = entry.isIntersecting
    })
    observer.observe(heroEl.value)
  }
})

onBeforeUnmount(() => {
  observer?.disconnect()
  coverScope.abort()
})
</script>

<template>
  <section
    ref="heroEl"
    class="hero"
    :class="[
      fullscreen ? 'is-bg' : props.mode === 'full' ? 'is-full' : 'is-slim',
      { 'has-copy': !!heroCopy, 'is-landscape': landscape },
    ]"
  >
    <!-- 底图：保留自定义封面与按需轮播，未配置或加载失败时显示手绘背景 -->
    <div class="absolute inset-0 overflow-hidden">
      <template v-for="(u, i) in covers" :key="u">
        <img
          v-if="loaded[i] && !failed[i]"
          :src="u"
          @load="decoded[i] = true"
          @error="failed[i] = true"
          alt=""
          referrerpolicy="no-referrer"
          decoding="async"
          :fetchpriority="i === cur ? 'high' : 'low'"
          class="absolute inset-0 h-full w-full object-cover object-[50%_8%] transition-opacity duration-1000 ease-out"
          :class="i === cur ? 'opacity-100' : 'opacity-0'"
        />
      </template>
      <HeroLandscape v-if="landscape" :decor="prefs.decor" />
    </div>

    <!-- 星光点缀 -->
    <svg
      v-for="(s, i) in (landscape ? [] : SPARKS)"
      :key="i"
      class="spark"
      viewBox="0 0 24 24"
      :style="{ left: s.left, top: s.top, width: s.size + 'px', height: s.size + 'px', animationDelay: s.delay }"
      aria-hidden="true"
    >
      <path d="M12 1.5l2.4 8.1 8.1 2.4-8.1 2.4-2.4 8.1-2.4-8.1L1.5 12l8.1-2.4z" fill="currentColor" />
    </svg>

    <div v-if="prefs.decor && !fullscreen && !landscape" class="sky" aria-hidden="true">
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

    <div v-else-if="landscape && props.mode === 'full' && !fullscreen" class="hero-copy signature">
      <h1>{{ cfg.site_name || SITE_DEFAULTS.siteName }}</h1>
      <p v-if="cfg.site_slogan">{{ cfg.site_slogan }}</p>
    </div>

    <div v-if="!landscape" class="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/20 to-transparent"></div>

    <!-- 固定 SVG 视口，仅移动内部曲线，避免移动端在整层回卷时闪烁。
         三条曲线的周期为 1440、960、720，横移 2880 后恰好衔接。 -->
    <svg v-if="prefs.wave" ref="waveEl" class="wave" viewBox="0 0 1440 200" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="wave-g1" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style="stop-color: var(--bg); stop-opacity: 0.24" />
          <stop offset="60%" style="stop-color: var(--bg); stop-opacity: 0.38" />
          <stop offset="94%" style="stop-color: var(--bg); stop-opacity: 1" />
        </linearGradient>
        <linearGradient id="wave-g2" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style="stop-color: var(--bg); stop-opacity: 0.22" />
          <stop offset="100%" style="stop-color: var(--bg); stop-opacity: 0.55" />
        </linearGradient>
        <linearGradient id="wave-g3" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style="stop-color: var(--bg); stop-opacity: 0.20" />
          <stop offset="100%" style="stop-color: var(--bg); stop-opacity: 0.45" />
        </linearGradient>
      </defs>
      <path
        d="M0,120 Q360,160 720,120 T1440,120 T2160,120 T2880,120 T3600,120 T4320,120 L4320,200 L0,200 Z"
        fill="url(#wave-g1)"
      >
        <animateTransform attributeName="transform" type="translate" from="0 0" to="-2880 0" dur="18s" repeatCount="indefinite" />
      </path>
      <path
        d="M0,80 Q240,120 480,80 T960,80 T1440,80 T1920,80 T2400,80 T2880,80 T3360,80 T3840,80 T4320,80 L4320,200 L0,200 Z"
        fill="url(#wave-g2)" fill-opacity="0.7"
      >
        <animateTransform attributeName="transform" type="translate" from="0 0" to="-2880 0" dur="12s" repeatCount="indefinite" />
      </path>
      <path
        d="M0,60 Q180,95 360,60 T720,60 T1080,60 T1440,60 T1800,60 T2160,60 T2520,60 T2880,60 T3240,60 T3600,60 T3960,60 T4320,60 L4320,200 L0,200 Z"
        fill="url(#wave-g3)" fill-opacity="0.55"
      >
        <animateTransform attributeName="transform" type="translate" from="0 0" to="-2880 0" dur="8s" repeatCount="indefinite" />
      </path>
    </svg>
  </section>
</template>

<style scoped>
.hero {
  position: relative;
  width: 100%;
  overflow: hidden;
}
.hero.is-full {
  height: clamp(270px, 26.7vw, 460px);
}
.hero.is-slim {
  height: clamp(180px, 18vw, 254px);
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

/* 底图先渐变到当前主题色，独立于波浪开关和轮播，文案保持清晰。 */
.hero { --wave-height: clamp(56px, 8vw, 120px); }
.hero.is-slim { --wave-height: clamp(36px, 6vw, 80px); }
.hero:not(.is-bg)::after {
  content: "";
  position: absolute;
  inset: auto 0 -1px;
  height: var(--wave-height);
  z-index: 4;
  pointer-events: none;
  background: linear-gradient(to bottom,
    transparent,
    color-mix(in srgb, var(--bg) 12%, transparent) 34%,
    color-mix(in srgb, var(--bg) 46%, transparent) 65%,
    var(--bg) calc(100% - 2px));
}
.wave {
  position: absolute;
  display: block;
  width: 100%;
  left: 0;
  bottom: -1px;
  z-index: 6;
  height: var(--wave-height);
  overflow: hidden;
  pointer-events: none;
}
.hero.is-slim .landscape { height: 111%; }
.hero { background-color: var(--surface-2); }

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
  min-height: clamp(270px, 26.7vw, 460px);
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
  padding: 88px clamp(20px, 5vw, 48px) 70px;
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

.hero-copy { overflow-wrap: anywhere; }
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
}

.is-landscape .hero-copy {
  color: var(--text);
  gap: 7px;
}
.is-landscape .hero-copy :is(h1, p) {
  font-family: var(--font-hand);
  color: inherit;
  text-shadow: 0 1px 5px var(--bg);
}
html[data-theme=dark] .is-landscape .hero-copy :is(h1, p) {
  text-shadow: 0 1px 6px #14242d;
}
.is-landscape .hero-btn.secondary {
  color: var(--primary-deep);
  background: var(--surface);
  border-color: var(--line);
}
.signature {
  padding-block: 72px 48px;
  overflow-wrap: anywhere;
}
.signature h1 { font-size: clamp(32px, 5vw, 64px); }
.signature :is(h1, p) {
  max-width: 100%;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow: hidden;
}
@media (max-width: 640px) {
  .hero.is-slim .landscape { height: 106%; }
  .hero.is-full .landscape { left: -1%; }
  .hero.is-full .signature p { padding-inline: 3px; max-width: 78%; }
  .hero.is-full .signature { padding-inline: 12%; }
}
@media (prefers-reduced-motion: reduce) {
  .cloud,
  .bird,
  .bird .wing,
  .plane {
    animation: none;
  }
  /* 纸飞机的关键帧把起点做成透明，停掉动画会剩个隐形元素，这里补回可见 */
  .plane {
    opacity: 0.9;
  }
}
</style>
