<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watchEffect } from 'vue'
import { useRoute } from 'vue-router'
import NavBar from '@/components/NavBar.vue'
import HeroBanner from '@/components/HeroBanner.vue'
import SiteFooter from '@/components/SiteFooter.vue'
import ToastHost from '@/components/ToastHost.vue'
import ConfirmHost from '@/components/ConfirmHost.vue'
import BackTop from '@/components/BackTop.vue'
import SearchOverlay from '@/components/SearchOverlay.vue'
import SiteExtras from '@/components/SiteExtras.vue'
import SiteCodeInjector from '@/components/SiteCodeInjector.vue'
import SakuraPetals from '@/components/SakuraPetals.vue'
import DecoBackdrop from '@/components/DecoBackdrop.vue'
import TavernPortalTransition from '@/features/tavern/TavernPortalTransition.vue'
import { prefs } from '@/lib/prefs'
import { listeningNow } from '@/features/listen/now'
import { immersive } from '@/lib/immersive'

/**
 * 全局外壳分四种（设计案 4.1）：
 *   public  普通页面：导航 + 可选头图 + 版心 + 页脚
 *   reader  漫画/小说阅读器：隐藏导航、头图、页脚，取消版心宽度限制
 *   admin   后台：独立外壳，不显示站点头图和页脚
 *   workspace  应用型页面：隐藏站点导航、头图和页脚，高度交给页面（酒馆）
 * RouterView 全程只有一个，切换外壳只改外层 chrome，避免视图被卸载重建
 *（播放器状态、阅读位置、酒馆 iframe 都靠这一点不被清掉）。
 */
type Shell = 'public' | 'reader' | 'admin' | 'workspace' | 'workspace-immersive'

const route = useRoute()
const ListenBar = defineAsyncComponent(()=>import('@/features/listen/ListenBar.vue'))

/** 首屏路由解析前先按地址栏给出头图形态，避免 slim→full 切换把整页内容顶下去 */
const pendingHydrationPath = window.location.pathname.replace(/\/+$/, '') || '/'
const pendingHero: 'full' | 'slim' | 'none' =
  pendingHydrationPath === '/'
    ? 'full'
    : pendingHydrationPath === '/blog/post' ||
        pendingHydrationPath === '/tavern' ||
        pendingHydrationPath.startsWith('/tavern/') ||
        pendingHydrationPath === '/gba' ||
        pendingHydrationPath === '/about' ||
        pendingHydrationPath === '/admin' ||
        pendingHydrationPath.startsWith('/admin/')
      ? 'none'
      : 'slim'
const hero = computed(() => (route.name === undefined ? pendingHero : (route.meta.hero ?? 'slim')))

/** 路由解析完成前先按地址栏判断外壳，避免直接进酒馆时先挂出头图和导航抢带宽 */
const pendingShell: Shell = window.location.pathname.startsWith('/tavern')
  ? 'workspace'
  : window.location.pathname.startsWith('/admin')
    ? 'admin'
    : 'public'

const shell = computed<Shell>(() => {
  if (route.name === undefined) return pendingShell
  if (route.meta.chrome === false) return 'admin'
  if (route.meta.shell === 'workspace') return immersive.value ? 'workspace-immersive' : 'workspace'
  return immersive.value ? 'reader' : 'public'
})

const decoQuery = window.matchMedia('(min-width: 821px)')
const decoEnabled = ref(decoQuery.matches)
function syncDeco() {
  decoEnabled.value = decoQuery.matches
}
if (decoQuery.addEventListener) decoQuery.addEventListener('change', syncDeco)
else decoQuery.addListener(syncDeco)

// 影院只隐藏已加载的头图，退出时不重新请求封面列表。隐藏后视口监听会暂停轮播。
const mountHero = computed(() => prefs.wallpaper !== 'solid' && (shell.value === 'public' ||
  (shell.value === 'reader' && (route.name === 'video' || route.name === 'emby'))))

/** 只有横幅模式头图占文档流，内容从它下面开始；其余情况都要让开顶部导航 */
const padded = computed(() => hero.value === 'none' || prefs.wallpaper !== 'banner')

const mainClass = computed(() => {
  if (shell.value === 'reader') return 'w-full px-0 pt-14 pb-10'
  // 后台的版心由 AdminView 自己管：顶栏要通栏，工作区比前台版心更宽
  if (shell.value === 'admin') return 'w-full'
  // 酒馆自己算高度：酒馆页不显示站点导航，整块工作区贴着视口排
  if (shell.value === 'workspace') return 'w-full px-0 pt-5 pb-4'
  if (shell.value === 'workspace-immersive') return 'w-full p-0'
  return ['page', padded.value ? 'site-main-padded pb-12' : 'pt-8 pb-12']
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
  if (decoQuery.removeEventListener) decoQuery.removeEventListener('change', syncDeco)
  else decoQuery.removeListener(syncDeco)
})

function finishPageLeave(_el: Element, done: () => void) {
  done()
}

</script>

<template>
  <SakuraPetals />
  <DecoBackdrop v-if="decoEnabled && shell !== 'workspace' && shell !== 'workspace-immersive'" />

  <HeroBanner v-if="mountHero && hero !== 'none'" v-show="shell === 'public'" :mode="hero" />

  <NavBar v-if="shell === 'public'" />

  <main class="relative z-10 min-h-[60vh]" :class="mainClass">
    <RouterView v-slot="{ Component }">
      <Transition name="page" @leave="finishPageLeave">
        <component :is="Component" />
      </Transition>
    </RouterView>
  </main>

  <SiteFooter v-if="shell === 'public'" />

  <TavernPortalTransition />
  <ListenBar v-if="shell==='public' && listeningNow" />
  <BackTop />
  <SearchOverlay />
  <ToastHost />
  <ConfirmHost />
  <SiteExtras />
  <SiteCodeInjector />
</template>
