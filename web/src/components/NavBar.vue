<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  Search,
  Palette,
  Moon,
  Sun,
  Settings,
  ChevronDown,
  Menu,
  X,
  Sparkles,
  LayoutGrid,
} from 'lucide-vue-next'
import { parseNavMenu, type NavItem } from '@/lib/nav'
import { preloadAstralAssets } from '@/lib/astralAssets'
import { preloadRoute } from '@/router'
import { isTavernConfigured, warmTavernOrigin } from '@/lib/tavern'

import { prefs } from '@/lib/prefs'
import { ui } from '@/lib/ui'
import { SITE_DEFAULTS, assetDisplayUrl, isInternalLink, useSiteConfig } from '@/lib/siteConfig'
import PrefPanel from '@/components/PrefPanel.vue'

/** 鼠标搭上/手指按到导航就取那个页面的 chunk；酒馆顺带先连上 iframe 源站 */
function preload(to: string) {
  if (!isInternalLink(to)) return
  if (to === '/tavern/') {
    warmTavernOrigin()
    void preloadAstralAssets(true)
  }
  preloadRoute(to)
}

const route = useRoute()
const router = useRouter()
const cfg = useSiteConfig()
const siteName = computed(() => cfg.value.site_name || SITE_DEFAULTS.siteName)
const logoUrl = computed(() => assetDisplayUrl(cfg.value.site_logo_url))
const menu = computed(() => parseNavMenu(cfg.value.nav_menu))
const navMain = computed(() => menu.value.main)
const navMore = computed(() => menu.value.more)
const showTavern = computed(() => isTavernConfigured())

// 移动端没有悬停。头图发起请求后立即预热酒馆，不等慢图片触发 window.load。
watch([showTavern, () => cfg.value.asset_cdn_base], ([shown], _, cleanup) => {
  if (!shown) return
  const frame = requestAnimationFrame(() => {
    warmTavernOrigin()
    void preloadAstralAssets()
    void preloadRoute('/tavern/')
  })
  cleanup(() => cancelAnimationFrame(frame))
}, { immediate: true, flush: 'post' })

const q = ref('')
const moreOpen = ref(false)
const mobileOpen = ref(false)
let closeTimer: number | undefined

const inMore = computed(() => navMore.value.some((m) => m.to === route.path))

function navProps(n: NavItem) {
  if (isInternalLink(n.to)) return { to: n.to }
  return n.newTab
    ? { href: n.to, target: '_blank', rel: 'noopener noreferrer' }
    : { href: n.to }
}

function openMore() {
  clearTimeout(closeTimer)
  moreOpen.value = true
}
function closeMore() {
  // 留一点延迟：鼠标从按钮滑到菜单中间有间隙，立刻关掉就点不到了
  closeTimer = window.setTimeout(() => (moreOpen.value = false), 160)
}

function submitSearch() {
  const text = q.value.trim()
  ui.search = false
  mobileOpen.value = false
  router.push(text ? { path: '/blog/', query: { q: text } } : { path: '/blog/' })
}

function onKeydown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    ui.search = !ui.search
  }
}

watch(
  () => route.fullPath,
  () => {
    moreOpen.value = false
    mobileOpen.value = false
  },
)

onMounted(() => addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  removeEventListener('keydown', onKeydown)
  clearTimeout(closeTimer)
})
</script>

<template>
  <!-- 左右内边距和最大宽度跟主内容容器（.page）用同一套，导航条与内容左右边界才对得齐 -->
  <header class="fixed inset-x-0 top-0 z-50 px-[clamp(16px,3vw,36px)] pt-3 pointer-events-none">
    <nav
      class="mx-auto flex h-13 max-w-[var(--content-width)] items-center gap-1 float px-2.5 pointer-events-auto"
    >
      <!-- 品牌 -->
      <RouterLink to="/" :aria-label="siteName" class="site-brand min-w-0 flex items-center gap-2 rounded-[var(--r-s)] pl-1 pr-3 py-1 group">
        <img
          v-if="logoUrl"
          :src="logoUrl"
          alt=""
          class="size-8 shrink-0 rounded-[11px] object-contain"
        />
        <span
          v-else
          class="grid size-8 place-items-center rounded-[11px] bg-gradient-to-br from-primary to-accent text-on-primary shadow-1 transition-transform duration-300 ease-spring group-hover:rotate-[-8deg] group-hover:scale-110"
        >
          <Sparkles class="size-4" />
        </span>
        <span class="font-brand truncate text-[17px] tracking-tight">{{ siteName }}</span>
      </RouterLink>

      <!-- 菜单（桌面） -->
      <div class="mx-auto hidden min-[1152px]:flex items-center gap-0.5">
        <component
          :is="isInternalLink(n.to) ? RouterLink : 'a'"
          v-for="n in navMain"
          :key="n.to + n.label"
          v-bind="navProps(n)"
          class="navitem"
          :class="{ on: route.path === n.to }"
          @mouseenter="preload(n.to)"
          @focus="preload(n.to)"
          @pointerdown="preload(n.to)"
        >
          <component :is="n.icon" class="size-4" />
          {{ n.label }}
        </component>

        <div v-if="navMore.length" class="relative" @mouseenter="openMore" @mouseleave="closeMore">
          <button class="navitem" :class="{ on: inMore || moreOpen }" @click="moreOpen = !moreOpen">
            <LayoutGrid class="size-4" />
            更多
            <ChevronDown class="size-3.5 transition-transform duration-200" :class="{ 'rotate-180': moreOpen }" />
          </button>

          <Transition name="pop">
            <div
              v-if="moreOpen"
              class="absolute left-1/2 top-[calc(100%+10px)] w-[300px] -translate-x-1/2 float p-2"
            >
              <div class="grid grid-cols-2 gap-1">
                <component
                  :is="isInternalLink(m.to) ? RouterLink : 'a'"
                  v-for="m in navMore"
                  :key="m.to + m.label"
                  v-bind="navProps(m)"
                  @mouseenter="preload(m.to)"
                  @focus="preload(m.to)"
                  @pointerdown="preload(m.to)"
                  class="flex items-center gap-2.5 rounded-[var(--r-s)] px-3 py-2.5 text-[14px] font-medium text-dim transition-colors hover:bg-primary-soft hover:text-primary-deep"
                  :class="{ 'bg-primary-soft text-primary-deep': route.path === m.to }"
                >
                  <component :is="m.icon" class="size-4 shrink-0" />
                  {{ m.label }}
                </component>
              </div>
            </div>
          </Transition>
        </div>
      </div>

      <!-- 工具 -->
      <div class="ml-auto flex items-center gap-0.5 min-[1152px]:ml-0">
        <form
          class="hidden sm:flex items-center gap-2 h-9 w-44 md:w-52 rounded-[var(--r-s)] border border-line bg-surface-2/70 px-3 transition-all focus-within:w-60 focus-within:border-primary focus-within:bg-surface"
          @submit.prevent="submitSearch"
        >
          <Search class="size-4 shrink-0 text-faint" />
          <input
            v-model="q"
            placeholder="搜索文章…"
            maxlength="60"
            autocomplete="off"
            aria-label="搜索文章"
            class="w-full bg-transparent text-[13.5px] outline-none placeholder:text-faint"
          />
          <kbd class="hidden md:block rounded border border-line px-1 text-[10px] text-faint">⌘K</kbd>
        </form>

        <button class="ico sm:hidden" title="搜索" @click="ui.search = true">
          <Search class="size-[18px]" />
        </button>
        <RouterLink
          v-if="showTavern"
          to="/tavern/"
          class="ico"
          title="酒馆"
          aria-label="酒馆"
          @mouseenter="preload('/tavern/')"
          @focus="preload('/tavern/')"
          @pointerdown="preload('/tavern/')"
        >
          <Sparkles class="size-[18px]" />
        </RouterLink>
        <div class="relative" data-pref-wrap>
          <button
            class="ico"
            :class="{ 'text-primary bg-primary-soft': ui.pref }"
            title="外观"
            @click="ui.pref = !ui.pref"
          >
            <Palette class="size-[18px]" />
          </button>
          <PrefPanel />
        </div>
        <button class="ico" :title="prefs.dark ? '切到亮色' : '切到暗色'" @click="prefs.dark = !prefs.dark">
          <Sun v-if="prefs.dark" class="size-[18px]" />
          <Moon v-else class="size-[18px]" />
        </button>
        <RouterLink to="/admin/" class="ico hidden sm:grid" title="后台">
          <Settings class="size-[18px]" />
        </RouterLink>
        <button class="ico min-[1152px]:hidden" title="菜单" @click="mobileOpen = !mobileOpen">
          <X v-if="mobileOpen" class="size-[18px]" />
          <Menu v-else class="size-[18px]" />
        </button>
      </div>
    </nav>

    <!-- 移动端抽屉 -->
    <Transition name="pop">
      <div
        v-if="mobileOpen"
        class="mt-2 float p-3 pointer-events-auto min-[1152px]:hidden max-h-[calc(100dvh-88px)] overflow-y-auto overscroll-contain"
      >
        <form class="flex items-center gap-2 h-10 rounded-[var(--r-s)] border border-line bg-surface-2 px-3.5" @submit.prevent="submitSearch">
          <Search class="size-4 shrink-0 text-faint" />
          <input
            v-model="q"
            placeholder="搜索文章…"
            class="w-full bg-transparent text-[14px] outline-none placeholder:text-faint"
          />
        </form>

        <div class="mt-3 grid grid-cols-2 gap-1.5">
          <component
            :is="isInternalLink(n.to) ? RouterLink : 'a'"
            v-for="n in [...navMain, ...navMore]"
            :key="n.to + n.label"
            v-bind="navProps(n)"
            class="flex items-center gap-2.5 rounded-[var(--r-s)] px-3 py-2.5 text-left text-[14px] font-medium transition-colors"
            :class="route.path === n.to ? 'bg-primary-soft text-primary' : 'text-dim hover:bg-surface-3'"
            @pointerdown="preload(n.to)"
            @click="mobileOpen = false"
          >
            <component :is="n.icon" class="size-4 shrink-0" />
            {{ n.label }}
          </component>
        </div>
      </div>
    </Transition>
  </header>
</template>

<style scoped>
.navitem {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding-inline: 12px;
  border-radius: var(--radius-control);
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text-muted);
  white-space: nowrap;
  transition:
    background var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}
.navitem:hover {
  color: var(--color-text);
  background: color-mix(in oklch, var(--color-primary) 8%, transparent);
}
.navitem.on {
  position: relative;
  color: var(--color-primary);
  background: var(--color-primary-soft);
}
/* 选中态的小指示线：不用实心按钮也能一眼看出当前页 */
.navitem.on::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: 3px;
  width: 16px;
  height: 2px;
  margin-left: -8px;
  border-radius: 99px;
  background: var(--color-primary);
}

/* 窄屏优先保留完整的工具按钮，站名由首页链接的无障碍名称保留。 */
@media (max-width: 379px) {
  .site-brand { padding-inline: 0; }
  .site-brand .font-brand { display: none; }
}
@media (max-width: 639px) {
  nav .ico { height: 40px; }
}
@media (min-width: 1152px) and (max-width: 1279px) {
  .navitem {
    padding-inline: 8px;
  }
}
</style>
