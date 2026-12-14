<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watchEffect } from 'vue'
import { useRoute } from 'vue-router'
import { preloadIdle } from '@/router'
import NavBar from '@/components/NavBar.vue'
import HeroBanner from '@/components/HeroBanner.vue'
import SiteFooter from '@/components/SiteFooter.vue'
import ToastHost from '@/components/ToastHost.vue'
import ConfirmHost from '@/components/ConfirmHost.vue'
import BackTop from '@/components/BackTop.vue'
import AiPanel from '@/components/AiPanel.vue'
import SearchOverlay from '@/components/SearchOverlay.vue'
import SiteExtras from '@/components/SiteExtras.vue'
import SakuraPetals from '@/components/SakuraPetals.vue'
import DecoBackdrop from '@/components/DecoBackdrop.vue'
import TavernPortalTransition from '@/components/tavern/TavernPortalTransition.vue'
import { prefs } from '@/lib/prefs'
import { immersive } from '@/lib/immersive'

/**
 * 全局外壳分四种（设计案 4.1）：
 *   public  普通页面：导航 + 可选头图 + 版心 + 页脚
 *   reader  漫画/小说阅读器：隐藏导航、头图、页脚，取消版心宽度限制
 *   admin   后台：独立外壳，不显示站点头图和页脚
 *   workspace  应用型页面：保留导航，隐藏头图和页脚，高度交给页面（酒馆）
 * RouterView 全程只有一个，切换外壳只改外层 chrome，避免视图被卸载重建
 *（播放器状态、阅读位置、酒馆 iframe 都靠这一点不被清掉）。
 */
type Shell = 'public' | 'reader' | 'admin' | 'workspace' | 'workspace-immersive'

const route = useRoute()
const hero = computed(() => route.meta.hero ?? 'slim')
const shell = computed<Shell>(() => {
  if (route.meta.chrome === false) return 'admin'
  if (route.meta.shell === 'workspace') return immersive.value ? 'workspace-immersive' : 'workspace'
  return immersive.value ? 'reader' : 'public'
})

/** 纯色背景不画头图；阅读器和后台都不画 */
const showHero = computed(() => shell.value === 'public' && hero.value !== 'none' && prefs.wallpaper !== 'solid')

/** 只有横幅模式头图占文档流，内容从它下面开始；其余情况都要让开顶部导航 */
const padded = computed(() => hero.value === 'none' || prefs.wallpaper !== 'banner')

const mainClass = computed(() => {
  if (shell.value === 'reader') return 'w-full px-0 pt-14 pb-10'
  // 后台的版心由 AdminView 自己管：顶栏要通栏，工作区比前台版心更宽
  if (shell.value === 'admin') return 'w-full'
  // 酒馆自己算高度：顶栏让开固定导航，沉浸模式则整页 fixed 接管视口
  if (shell.value === 'workspace') return 'w-full px-0 pt-[76px] pb-4'
  if (shell.value === 'workspace-immersive') return 'w-full p-0'
  return ['page', padded.value ? 'pt-22 pb-12' : 'pt-8 pb-12']
})

// 外壳状态挂到 body 上，供 reader.css / admin.css 关装饰用
watchEffect(() => {
  document.body.classList.toggle('is-reader', shell.value === 'reader')
  document.body.classList.toggle('is-admin', shell.value === 'admin')
  document.body.classList.toggle('is-tavern', shell.value === 'workspace' || shell.value === 'workspace-immersive')
  document.body.classList.toggle('is-tavern-immersive', shell.value === 'workspace-immersive')
})
onBeforeUnmount(() => {
  document.body.classList.remove('is-reader', 'is-admin', 'is-tavern', 'is-tavern-immersive')
})

// 首屏之后闲时把其余页面的 chunk 补齐，用户点导航时就不用等下载
onMounted(preloadIdle)
</script>

<template>
  <SakuraPetals />
  <DecoBackdrop />

  <HeroBanner v-if="showHero" :mode="hero" />

  <NavBar v-if="shell === 'public' || shell === 'workspace'" />

  <main class="relative z-10 min-h-[60vh]" :class="mainClass">
    <RouterView v-slot="{ Component }">
      <Transition name="page" mode="out-in">
        <component :is="Component" />
      </Transition>
    </RouterView>
  </main>

  <SiteFooter v-if="shell === 'public'" />

  <TavernPortalTransition />
  <BackTop />
  <AiPanel />
  <SearchOverlay />
  <ToastHost />
  <ConfirmHost />
  <SiteExtras />
</template>
