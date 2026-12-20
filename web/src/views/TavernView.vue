<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import TavernError from '@/components/tavern/TavernError.vue'
import TavernFrame from '@/components/tavern/TavernFrame.vue'
import TavernLoading from '@/components/tavern/TavernLoading.vue'
import TavernToolbar from '@/components/tavern/TavernToolbar.vue'
import { getTavernUrl, takeTavernSource, type TavernLoadState, type TavernStatus } from '@/lib/tavern'
import { loadSiteConfig } from '@/lib/siteConfig'
import { fitTavern, isAppleTouch } from '@/lib/iosPresentation'
import { immersive } from '@/lib/immersive'

type LayoutMode = 'normal' | 'immersive'

const router = useRouter()
const tavernUrl = computed(() => getTavernUrl())
const configReady = ref(false)
const mode = ref<LayoutMode>('normal')
const loadState = ref<TavernLoadState>('loading')
const isFullscreen = ref(false)

const pageRef = ref<HTMLElement | null>(null)
const frameRef = ref<InstanceType<typeof TavernFrame> | null>(null)

const isImmersive = computed(() => mode.value === 'immersive')
const status = computed<TavernStatus>(() =>
  tavernUrl.value ? loadState.value : configReady.value ? 'unconfigured' : 'loading',
)

// 酒馆是独立外壳：进入时先复位全局阅读态，离开时也必须复位，避免把导航藏到其他页面
immersive.value = false
watch(isImmersive, (on) => {
  immersive.value = on
})

function toggleLayout() {
  mode.value = isImmersive.value ? 'normal' : 'immersive'
}

function reloadTavern() {
  if (tavernUrl.value) frameRef.value?.reload()
}

/** 退出按钮回到进入酒馆前的站内页面，路由变化会触发全局离场过渡。 */
function exitTavern() {
  void router.push(takeTavernSource())
}

function onFrameState(next: TavernLoadState) {
  loadState.value = next
}

async function toggleBrowserFullscreen() {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen()
      return
    }
    const target = pageRef.value
    if (target?.requestFullscreen) await target.requestFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {
    // 浏览器拒绝全屏时不影响 iframe 和页面正常使用
  }
}

function syncFullscreen() {
  isFullscreen.value = Boolean(document.fullscreenElement)
}

function onKeydown(event: KeyboardEvent) {
  // 浏览器全屏下的 Esc 应该先退全屏，不要顺手把沉浸模式也关掉
  if (event.key === 'Escape' && isImmersive.value && !document.fullscreenElement) {
    mode.value = 'normal'
  }
}

let restoreViewport: (() => void) | undefined
onMounted(() => {
  if (pageRef.value && isAppleTouch()) restoreViewport = fitTavern(pageRef.value)
  document.addEventListener('fullscreenchange', syncFullscreen)
  document.addEventListener('keydown', onKeydown)
  loadSiteConfig().then(() => {
    configReady.value = true
  })
})

onBeforeUnmount(() => {
  restoreViewport?.()
  document.removeEventListener('fullscreenchange', syncFullscreen)
  document.removeEventListener('keydown', onKeydown)
  immersive.value = false
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
})
</script>

<template>
  <section
    ref="pageRef"
    class="tavern-page"
    :class="{ 'tavern-page--immersive': isImmersive }"
    aria-label="酒馆"
    data-testid="tavern-page"
  >
    <div class="tavern-shell">
      <TavernToolbar
        :immersive="isImmersive"
        :fullscreen="isFullscreen"
        :status="status"
        @toggle-layout="toggleLayout"
        @reload="reloadTavern"
        @toggle-fullscreen="toggleBrowserFullscreen"
        @exit="exitTavern"
      />

      <div
        class="tavern-stage"
        :aria-busy="status === 'loading'"
        data-testid="tavern-stage"
      >
        <TavernFrame
          v-if="tavernUrl"
          ref="frameRef"
          :src="tavernUrl"
          @state="onFrameState"
        />
        <TavernError v-else-if="configReady" kind="config" />
        <TavernLoading v-else />
      </div>
    </div>
  </section>
</template>

<style scoped>
.tavern-page {
  width: 100%;
  max-width: var(--content-width);
  margin-inline: auto;
  padding-inline: clamp(16px, 3vw, 36px);
  /* 酒馆页不显示站点导航：20px 顶距 + 16px 底距，正好一屏放下工作区 */
  height: max(420px, calc(100dvh - 36px));
  box-sizing: border-box;
}

.tavern-shell {
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  gap: 12px;
}

.tavern-stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  border: 1px solid color-mix(in oklch, var(--color-primary) 18%, var(--color-border));
  border-radius: var(--radius-panel-lg);
  background: #080a12;
  box-shadow:
    0 18px 54px color-mix(in oklch, var(--color-page) 55%, transparent),
    inset 0 1px 0 rgba(255, 255, 255, 0.05);
  isolation: isolate;
}

/* 舞台边缘的极细高光，暗色里勾出画框但不用重色 */
.tavern-stage::after {
  content: '';
  position: absolute;
  z-index: 4;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--color-primary) 12%, transparent);
}

.tavern-stage::before {
  content: '';
  position: absolute;
  z-index: 4;
  top: 0;
  left: 16%;
  right: 16%;
  height: 1px;
  pointer-events: none;
  background: linear-gradient(90deg, transparent, var(--color-primary), var(--color-accent), transparent);
  opacity: 0.7;
}

html[data-theme='dark'] .tavern-stage {
  box-shadow:
    0 22px 64px rgba(0, 0, 0, 0.36),
    inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

/* ---- 沉浸模式：只改外层布局，iframe 始终是同一个 DOM 节点 ---- */
.tavern-page--immersive {
  position: fixed;
  z-index: 100;
  inset: 0;
  width: 100vw;
  max-width: none;
  height: 100dvh;
  margin: 0;
  padding-top: max(8px, env(safe-area-inset-top));
  padding-right: max(8px, env(safe-area-inset-right));
  padding-bottom: max(8px, env(safe-area-inset-bottom));
  padding-left: max(8px, env(safe-area-inset-left));
  background:
    radial-gradient(900px 520px at 16% -4%, color-mix(in oklch, var(--color-primary) 13%, transparent), transparent 62%),
    radial-gradient(760px 440px at 86% 2%, color-mix(in oklch, var(--color-accent) 10%, transparent), transparent 60%),
    var(--color-page);
}

.tavern-page--immersive .tavern-shell {
  height: 100%;
  gap: 8px;
}

.tavern-page--immersive .tavern-stage {
  border-radius: 18px;
}

.tavern-page:fullscreen {
  width: 100vw;
  max-width: none;
  height: 100dvh;
  margin: 0;
  padding: 8px;
  background: var(--color-page);
}

.tavern-page:fullscreen .tavern-shell {
  height: 100%;
}

.tavern-page:fullscreen .tavern-stage {
  border-radius: 14px;
}

@media (prefers-reduced-motion: no-preference) {
  .tavern-stage {
    animation: tavern-stage-in 460ms var(--ease-out) both;
  }
  .tavern-page--immersive .tavern-stage {
    animation: tavern-stage-expand 320ms var(--ease-out) both;
  }
}

@keyframes tavern-stage-in {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.994);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@keyframes tavern-stage-expand {
  from {
    opacity: 0.55;
    transform: scale(0.992);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@media (max-width: 760px) {
  .tavern-shell {
    gap: 8px;
  }
}

@media (max-width: 640px) {
  .tavern-page {
    padding-inline: 12px;
    height: max(400px, calc(100dvh - 36px));
  }

  .tavern-page--immersive {
    height: 100dvh;
    padding: 0;
    padding-top: env(safe-area-inset-top);
    padding-bottom: env(safe-area-inset-bottom);
  }

  .tavern-page--immersive :deep(.tavern-bar) {
    border-top: 0;
    border-right: 0;
    border-left: 0;
    border-radius: 0;
  }

  .tavern-page--immersive .tavern-stage {
    border-right: 0;
    border-bottom: 0;
    border-left: 0;
    border-radius: 0;
  }

  .tavern-page:fullscreen {
    padding: 0;
  }

  .tavern-page:fullscreen .tavern-stage {
    border-radius: 0;
  }
}

/* 只锁住博客外壳。消息列表和输入区仍由 iframe 自行滚动。 */
:global(html.tavern-viewport-lock),
:global(html.tavern-viewport-lock body) {
  overflow: hidden;
  overscroll-behavior: none;
}
.tavern-page.fits-keyboard {
  position: fixed;
  inset: var(--tavern-top) 0 auto;
  height: var(--tavern-visible);
  padding-block: 20px 16px;
}
.tavern-page.fits-keyboard:is(.tavern-page--immersive, :fullscreen) {
  padding-block: env(safe-area-inset-top) env(safe-area-inset-bottom);
}
.tavern-page.fits-keyboard.keyboard-open {
  padding-block: 4px 0;
}
.tavern-page.keyboard-open .tavern-shell { gap: 4px; }
.tavern-page.keyboard-open .tavern-stage {
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}
</style>
