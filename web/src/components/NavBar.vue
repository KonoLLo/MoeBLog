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
import { clickDisclosure, type DisclosureState } from '@/lib/navDisclosure'
import { preloadAstralAssets } from '@/lib/astralAssets'
import { preloadRoute } from '@/router'
import { isTavernConfigured, warmTavernOrigin } from '@/features/tavern/tavern'

import { prefs } from '@/lib/prefs'
import { ui } from '@/lib/ui'
import { SITE_DEFAULTS, isInternalLink, useSiteConfig } from '@/lib/siteConfig'
import SectionArt from './SectionArt.vue'
import SiteLogo from '@/components/SiteLogo.vue'
import PrefPanel from '@/components/PrefPanel.vue'

const menuArt: Record<string, InstanceType<typeof SectionArt>['$props']['section'] | undefined> = {
  '/blog/': 'blog', '/gallery/': 'gallery', '/monitor/': 'monitor', '/drive/': 'drive',
  '/play/': 'games', '/gba/': 'gba', '/links/': 'links', '/about/': 'about',
}

/** 鼠标搭上/手指按到导航就取那个页面的 chunk；酒馆顺带先连上 iframe 源站 */
function preload(to: string) {
  if (!isInternalLink(to)) return
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection
  if (connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType || '')) return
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
const menu = computed(() => parseNavMenu(cfg.value.nav_menu))
const navMain = computed(() => menu.value.main)
const navMore = computed(() => menu.value.more)
const showTavern = computed(() => isTavernConfigured())

const q = ref('')
const moreState = ref<DisclosureState>('closed')
const moreOpen = computed(() => moreState.value !== 'closed')
const mobileOpen = ref(false)
const moreWrap = ref<HTMLElement>()
const moreButton = ref<HTMLButtonElement>()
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
  if (!moreOpen.value) moreState.value = 'hover'
}
function hideMore() {
  clearTimeout(closeTimer)
  moreState.value = 'closed'
}
function toggleMore(event: MouseEvent) {
  clearTimeout(closeTimer)
  moreState.value = clickDisclosure(moreState.value, event.detail > 0)
}
function closeMore() {
  // 留一点延迟：鼠标从按钮滑到菜单中间有间隙，立刻关掉就点不到了
  clearTimeout(closeTimer)
  closeTimer = window.setTimeout(hideMore, 160)
}
function outsideMore(event: PointerEvent) {
  if (moreOpen.value && event.target instanceof Node && !moreWrap.value?.contains(event.target)) hideMore()
}
function escapeMore() {
  hideMore()
  moreButton.value?.focus()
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
    hideMore()
    mobileOpen.value = false
  },
)

onMounted(() => {
  addEventListener('keydown', onKeydown)
  addEventListener('pointerdown', outsideMore)
})
onBeforeUnmount(() => {
  removeEventListener('keydown', onKeydown)
  removeEventListener('pointerdown', outsideMore)
  clearTimeout(closeTimer)
})
</script>

<template>
  <!-- 左右内边距和最大宽度跟主内容容器（.page）用同一套，导航条与内容左右边界才对得齐 -->
  <header class="site-nav fixed inset-x-0 top-0 z-50 pointer-events-none">
    <nav
      class="site-nav-bar mx-auto flex items-center gap-1 float px-2.5 pointer-events-auto" aria-label="主导航"
    >
      <!-- 品牌 -->
      <RouterLink to="/" :aria-label="siteName" class="site-brand min-w-0 flex items-center gap-2 rounded-[var(--r-s)] pl-1 pr-3 py-1">
        <SiteLogo class="size-8" />
        <span class="font-brand truncate text-[17px] font-semibold tracking-tight">{{ siteName }}</span>
      </RouterLink>

      <!-- 菜单（桌面） -->
      <div class="mx-auto hidden min-[1152px]:flex items-center gap-0.5">
        <component
          :is="isInternalLink(n.to) ? RouterLink : 'a'"
          v-for="n in navMain"
          :key="n.to + n.label"
          v-bind="navProps(n)"
          class="navitem"
          :aria-current="route.path === n.to ? 'page' : undefined"
          :class="{ on: route.path === n.to }"
          @mouseenter="preload(n.to)"
          @focus="preload(n.to)"
          @pointerdown="preload(n.to)"
        >
          <component :is="n.icon" class="size-4" />
          {{ n.label }}
        </component>

        <div v-if="navMore.length" ref="moreWrap" class="relative" @mouseenter="openMore" @mouseleave="closeMore" @keydown.esc.stop="escapeMore">
          <button ref="moreButton" class="navitem" :aria-expanded="moreOpen" :class="{ on: inMore || moreOpen }" @click="toggleMore">
            <LayoutGrid class="size-4" />
            更多
            <ChevronDown class="size-3.5 transition-transform duration-200" :class="{ 'rotate-180': moreOpen }" />
          </button>

          <Transition name="ui-menu">
            <div
              v-if="moreOpen"
              class="absolute left-1/2 top-[calc(100%+10px)] w-[300px] -translate-x-1/2 more-paper float p-2"
            >
              <div class="more-links grid grid-cols-2 gap-1">
                <component
                  :is="isInternalLink(m.to) ? RouterLink : 'a'"
                  v-for="m in navMore"
                  :key="m.to + m.label"
                  v-bind="navProps(m)"
                  @mouseenter="preload(m.to)"
                  @focus="preload(m.to)"
                  @pointerdown="preload(m.to)"
                  class="flex min-h-11 items-center gap-2.5 rounded-[var(--r-s)] px-3 py-2.5 text-[14px] font-medium text-dim transition-colors hover:bg-primary-soft hover:text-primary-deep"
                  :aria-current="route.path === m.to ? 'page' : undefined"
                  :class="{ 'bg-primary-soft text-primary-deep': route.path === m.to }"
                >
                  <SectionArt v-if="menuArt[m.to]" :section="menuArt[m.to]!" class="w-6" />
                  <component v-else :is="m.icon" class="size-4 shrink-0" />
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
          class="hidden sm:flex items-center gap-2 min-h-10 w-44 md:w-52 rounded-[var(--r-s)] border border-line bg-surface-2/70 px-3 transition-all focus-within:w-60 focus-within:border-primary focus-within:bg-surface"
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

        <button class="ico sm:hidden" title="搜索" aria-label="搜索" @click="ui.search = true">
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
            title="外观" aria-label="外观" :aria-expanded="ui.pref"
            @click="ui.pref = !ui.pref"
          >
            <Palette class="size-[18px]" />
          </button>
          <PrefPanel />
        </div>
        <button class="ico" :title="prefs.dark ? '切到亮色' : '切到暗色'" :aria-label="prefs.dark ? '切到亮色' : '切到暗色'" @click="prefs.dark = !prefs.dark">
          <Sun v-if="prefs.dark" class="size-[18px]" />
          <Moon v-else class="size-[18px]" />
        </button>
        <RouterLink to="/admin/" class="ico hidden sm:grid" title="后台" aria-label="后台">
          <Settings class="size-[18px]" />
        </RouterLink>
        <button class="ico min-[1152px]:hidden" title="菜单" aria-label="菜单" :aria-expanded="mobileOpen" @click="mobileOpen = !mobileOpen">
          <X v-if="mobileOpen" class="size-[18px]" />
          <Menu v-else class="size-[18px]" />
        </button>
      </div>
    </nav>

    <!-- 移动端抽屉 -->
    <Transition name="ui-menu">
      <div
        v-if="mobileOpen"
        class="mt-2 more-paper float p-3 pointer-events-auto min-[1152px]:hidden max-h-[calc(100dvh-var(--nav-height)-var(--nav-top)-24px)] overflow-y-auto overscroll-contain"
      >
        <form class="flex items-center gap-2 min-h-11 rounded-[var(--r-s)] border border-line bg-surface-2 px-3.5" @submit.prevent="submitSearch">
          <Search class="size-4 shrink-0 text-faint" />
          <input
            v-model="q"
            placeholder="搜索文章…"
            aria-label="搜索文章"
            class="w-full bg-transparent text-[16px] outline-none placeholder:text-faint"
          />
        </form>

        <div class="more-links mt-3 grid grid-cols-2 gap-1.5">
          <component
            :is="isInternalLink(n.to) ? RouterLink : 'a'"
            v-for="n in [...navMain, ...navMore]"
            :key="n.to + n.label"
            v-bind="navProps(n)"
            class="flex min-h-11 items-center gap-2.5 rounded-[var(--r-s)] px-3 py-2.5 text-left text-[14px] font-medium transition-colors"
            :aria-current="route.path === n.to ? 'page' : undefined"
            :class="route.path === n.to ? 'bg-primary-soft text-primary' : 'text-dim hover:bg-surface-3'"
            @pointerdown="preload(n.to)"
            @click="mobileOpen = false"
          >
            <SectionArt v-if="menuArt[n.to]" :section="menuArt[n.to]!" class="w-6" />
            <component v-else :is="n.icon" class="size-4 shrink-0" />
            {{ n.label }}
          </component>
        </div>
      </div>
    </Transition>
  </header>
</template>

<style scoped>
.site-nav .more-paper {
  border: 1px solid var(--line); border-radius: var(--radius-panel);
  background: var(--surface);
  box-shadow: 0 3px 0 var(--line), 0 10px 24px #17282014;
}
.more-links a {
  border-radius: 10px; color: var(--text); font-size: 15px;
  overflow-wrap: anywhere;
}
.more-links a .lucide { color: var(--primary); }
.more-links a:is(:hover, :focus-visible, [aria-current]) {
  background: var(--primary-soft); color: var(--primary-deep);
}
.more-links [aria-current] { font-weight: 700; }

.site-nav {
  max-width: var(--content-width);
  margin-inline: auto;
  padding-top: var(--nav-top);
  padding-left: max(var(--page-gutter), env(safe-area-inset-left, 0px));
  padding-right: max(var(--page-gutter), env(safe-area-inset-right, 0px));
}
.site-nav-bar {
  min-height: var(--nav-height);
}
.site-brand {
  min-height: var(--touch-target);
}
.navitem {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: var(--touch-target);
  padding-inline: 10px;
  border-radius: var(--radius-control);
  font-size: 15px;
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
.navitem:active {
  color: var(--color-primary);
  background: var(--color-primary-soft);
  transition-duration: 0ms;
}
.navitem.on {
  font-weight: 700;
  color: var(--color-primary);
  background: var(--color-primary-soft);
}

/* 窄屏优先保留完整的工具按钮，站名由首页链接的无障碍名称保留。 */
@media (max-width: 379px) {
  .site-brand { padding-inline: 0; min-width: var(--touch-target); justify-content: center; }
  .site-brand .font-brand { display: none; }
}
@media (max-width: 639px) {
  nav .ico { width: var(--touch-target); height: var(--touch-target); }
  .site-nav-bar { padding-inline: 6px; }
}
@media (pointer: coarse) { .navitem { min-height: var(--touch-target); } }
@media (min-width: 1152px) and (max-width: 1279px) {
  .navitem {
    padding-inline: 8px;
  }
}
</style>
