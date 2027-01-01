<script setup lang="ts">
import { computed } from 'vue'
import { prefs } from '@/lib/prefs'
import { preloadRoute } from '@/router'
import { PROJECT_REPOSITORY, SITE_DEFAULTS, assetDisplayUrl, hasRss, useSiteConfig } from '@/lib/siteConfig'

/**
 * 页脚照 Ethereal 的 .footer 结构重做，两处关键差异要交代：
 *   1. 它没有 border-top。分隔「线」是一条 1px 高的渐变，两端收到 transparent，
 *      所以线在右下角插画那个位置本来就看不见了——不会横切插画。
 *      我们原来写死一条通栏 border-line，正好压在固定背景插画身上。
 *   2. 线中间压一枚圆形星光徽章，底色取页面底色，把线从中间断开。
 *      Ethereal 在全屏壁纸模式下把这块底色清掉（.footer-star-badge{background:0 0}），
 *      否则头图铺满时中间会浮一个不透明的圆饼，这里跟着做。
 */
const cfg = useSiteConfig()
const year = new Date().getFullYear()
const siteName = computed(() => cfg.value.site_name || SITE_DEFAULTS.siteName)
const since = computed(() => {
  const n = Number(cfg.value.footer_since)
  return Number.isInteger(n) && n >= 1900 && n <= year ? n : 0
})
const copyright = computed(() => {
  const custom = (cfg.value.footer_copyright || '').trim()
  if (custom) return custom
  const years = since.value && since.value < year ? `${since.value}–${year}` : String(year)
  return `© ${years} ${siteName.value}. All Rights Reserved.`
})
const icp = computed(() => (cfg.value.footer_icp || '').trim())

/** 壁纸铺满视口时，徽章不能用不透明底色压住底下的图 */
const overWall = computed(() => prefs.wallpaper === 'full' || prefs.wallpaper === 'transparent')
const decoFooter = computed(() => assetDisplayUrl(cfg.value.deco_footer_url))
</script>

<template>
  <footer class="ft relative z-10 mt-14">
    <!-- 后台配了「页脚剪影」才贴；留空一个节点都不生成 -->
    <img
      v-if="decoFooter"
      :src="decoFooter"
      alt=""
      loading="lazy"
      decoding="async"
      fetchpriority="low"
      referrerpolicy="no-referrer"
      class="deco-foot"
      :class="{ 'has-backdrop': cfg.deco_bg_url }"
    />

    <!-- ===== 星光分隔线 ===== -->
    <div class="ft-div" aria-hidden="true">
      <span class="ft-rule"></span>
      <span class="ft-star s1"></span>
      <span class="ft-badge" :class="{ plain: overWall }">
        <span class="ft-ring"></span>
        <svg viewBox="0 0 24 24">
          <path
            fill="currentColor"
            d="M12 0c.7 5.3 6.7 10.7 12 12-5.3 1.3-11.3 6.7-12 12-.7-5.3-6.7-10.7-12-12C5.3 10.7 11.3 5.3 12 0z"
          />
        </svg>
      </span>
      <span class="ft-star s2"></span>
    </div>

    <div class="page flex flex-col items-center gap-2 pb-10 text-center">
      <!-- 链接行：hover 是文字底下长出一枚圆角药丸，不是下划线 -->
      <nav class="ft-links">
        <RouterLink to="/about/" class="ft-link" @mouseenter="preloadRoute('/about/')" @focus="preloadRoute('/about/')" @pointerdown="preloadRoute('/about/')">关于</RouterLink>
        <i>/</i>
        <RouterLink to="/links/" class="ft-link" @mouseenter="preloadRoute('/links/')" @focus="preloadRoute('/links/')" @pointerdown="preloadRoute('/links/')">友链</RouterLink>
        <i>/</i>
        <a :href="PROJECT_REPOSITORY" target="_blank" rel="noopener noreferrer" class="ft-link">GitHub</a>
        <template v-if="hasRss(cfg)">
          <i>/</i>
          <a href="/rss.xml" target="_blank" rel="noopener" class="ft-link">RSS</a>
        </template>
      </nav>

      <p class="ft-line-text">
        {{ copyright }}
        <template v-if="!cfg.footer_copyright && cfg.site_slogan"> · {{ cfg.site_slogan }}</template>
      </p>

      <p v-if="icp" class="ft-line-text ft-icp">
        <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">{{ icp }}</a>
      </p>

      <p class="ft-line-text ft-powered">
        Powered by
        <svg class="ft-heart" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="currentColor"
            d="M12 21.35 10.55 20C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54z"
          />
        </svg>
        <span class="font-brand">{{ siteName }}</span>
      </p>
    </div>
  </footer>
</template>

<style scoped>
.ft-div {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-inline: clamp(24px, 12vw, 160px);
  height: 46px;
}

/* 两端渐隐的主题色细线。写成渐变而不是 border，才能「收在空气里」，
   不会在右下角背景插画上横一刀 */
.ft-rule {
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  height: 1px;
  transform: translateY(-50%);
  background: linear-gradient(
    to right,
    transparent,
    color-mix(in oklch, var(--color-primary) 25%, transparent) 50%,
    transparent
  );
  pointer-events: none;
}

/* 徽章两侧的碎星：给一条纯线加一点纵深，越远越小越淡。
   必须是四角星而不是圆点——圆点在这个位置读作屏幕脏点。
   用 clip-path 剪形，省掉两个 SVG 节点。 */
.ft-star {
  position: absolute;
  top: 50%;
  width: 9px;
  height: 9px;
  background: color-mix(in oklch, var(--color-primary) 62%, transparent);
  clip-path: polygon(50% 0, 62% 38%, 100% 50%, 62% 62%, 50% 100%, 38% 62%, 0 50%, 38% 38%);
  transform: translateY(-50%);
  animation: ft-twinkle 3.4s ease-in-out infinite;
}
.ft-star.s1 {
  left: calc(50% - 62px);
}
.ft-star.s2 {
  right: calc(50% - 62px);
  width: 6px;
  height: 6px;
  animation-delay: -1.7s;
}

.ft-badge {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 99px;
  /* 用页面底色把线断干净，看着像一枚浮在线上的星徽 */
  background: var(--color-page);
  color: var(--color-primary);
}
.ft-badge.plain {
  background: transparent;
}
.ft-badge svg {
  width: 14px;
  height: 14px;
  filter: drop-shadow(0 1px 2px color-mix(in oklch, var(--color-primary) 45%, transparent));
}
.ft-ring {
  position: absolute;
  inset: 0;
  border-radius: 99px;
  border: 1px solid color-mix(in oklch, var(--color-primary) 30%, transparent);
  transition: transform 0.35s var(--ease-out);
}
.ft-div:hover .ft-ring {
  transform: scale(1.22);
}
.ft-div:hover .ft-badge {
  color: var(--color-primary-hover);
}

.ft-links {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px;
  font-size: 13.5px;
}
.ft-links i {
  color: var(--color-text-subtle);
  font-style: normal;
}

/*
 * 对齐 Ethereal 的 .link：负 margin 抵消 padding，让热区比文字大一圈；
 * ::before 是一枚缩到 0.85 的圆角底，hover 时才撑满并上色。
 * 底色的值取自它的 --btn-plain-bg-hover（亮 oklch(.95 .025 H) / 暗 oklch(.3 .035 H)），
 * 正好是我们的 --primary-soft，所以直接用令牌而不另立新值。
 */
.ft-link {
  position: relative;
  z-index: 0;
  margin: -4px;
  padding: 4px;
  border-radius: var(--r-s);
  color: var(--color-primary);
  font-weight: 600;
  transition: color 0.2s var(--ease-out);
}
.ft-link::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 0;
  border-radius: inherit;
  transform: scale(0.85);
  transition:
    transform 0.25s var(--ease-out),
    background-color 0.2s var(--ease-out);
}
.ft-link:hover {
  color: var(--color-primary-hover);
}
.ft-link:hover::before {
  transform: scale(1);
  background: var(--primary-soft);
}

.ft-line-text {
  font-size: 13px;
  color: var(--color-text-subtle);
}
.ft-powered {
  display: flex;
  align-items: center;
  gap: 5px;
}
.ft-icp a {
  transition: color 0.2s var(--ease-out);
}
.ft-icp a:hover {
  color: var(--color-primary);
}
.ft-heart {
  width: 12px;
  height: 12px;
  color: var(--color-primary);
  animation: ft-beat 2.6s ease-in-out infinite;
}

@keyframes ft-twinkle {
  0%,
  100% {
    opacity: 0.25;
    transform: translateY(-50%) scale(0.8);
  }
  50% {
    opacity: 0.9;
    transform: translateY(-50%) scale(1.15);
  }
}
@keyframes ft-beat {
  0%,
  100% {
    transform: scale(1);
  }
  30% {
    transform: scale(1.18);
  }
}

@media (max-width: 640px) {
  .ft-div {
    margin-inline: 28px;
    height: 38px;
  }
  /* 窄屏两条碎星会挤到徽章身上，只留中间那枚 */
  .ft-star {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ft-star,
  .ft-heart {
    animation: none;
  }
  .ft-star {
    opacity: 0.5;
  }
}

.deco-foot {
  position: absolute;
  right: 7%;
  bottom: calc(100% - 23px);
  max-width: 34%;
  width: auto;
  max-height: 64px;
  pointer-events: none;
  opacity: 0.92;
  filter: drop-shadow(0 3px 7px rgba(20, 30, 60, 0.18));
}
@media (min-width: 821px) {
  .deco-foot.has-backdrop { left: 7%; right: auto }
}
@media (max-width: 640px) {
  .deco-foot {
    right: 4%;
    bottom: calc(100% - 19px);
    max-height: 44px;
    opacity: 0.7;
  }
}
</style>
