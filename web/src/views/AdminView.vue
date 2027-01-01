<script setup lang="ts">
import { notifyOwnerAuthChanged } from '@/lib/guestHint'
import { computed, defineAsyncComponent, h, nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'
import {
  ChevronLeft, ChevronRight, MessageCircleMore, FileText, FolderOpen, Home, Loader2, LogOut, Menu, PanelLeftClose,
  PanelLeftOpen, Pencil, Puzzle, SlidersHorizontal, X,
} from 'lucide-vue-next'
import '@/styles/admin-mint.css'
import SelectMenu from '@/components/SelectMenu.vue'
import AdminSketch from '@/features/admin/AdminSketch.vue'
import { api, post } from '@/lib/api'
import { toast } from '@/lib/toast'
import { assetDisplayUrl, SITE_DEFAULTS, useSiteConfig } from '@/lib/siteConfig'
import Avatar from '@/components/Avatar.vue'
import SiteLogo from '@/components/SiteLogo.vue'
import { useDraftGuard } from '@/features/admin/draft'
import AdminNav from '@/features/admin/AdminNav.vue'
import PostsPanel from '@/features/admin/PostsPanel.vue'
import CommentsPanel from '@/features/admin/CommentsPanel.vue'

// 文章和评论列表随后台入口加载，其他工作区按需下载。
function lazyPanel(loader: () => Promise<{ default: Component }>) {
  return defineAsyncComponent({
    loader,
    loadingComponent: () => h('div', { class: 'empty', role: 'status' }, '正在加载面板…'),
    errorComponent: () => h('div', { class: 'empty', role: 'alert' }, '面板加载失败，请刷新重试'),
  })
}
const SiteSettingsPanel = lazyPanel(() => import('@/features/admin/SiteSettingsPanel.vue'))

const MENU = [
  {
    group: '内容管理', icon: FileText,
    items: [
      { id: 'posts', label: '文章管理' },
      { id: 'cmt', label: '评论管理' },
      { id: 'img', label: '图片管理' },
    ],
  },
  {
    group: '媒体资源', icon: FolderOpen,
    items: [
      { id: 'bsrc', label: '小说源' },
      { id: 'csrc', label: '漫画源' },
      { id: 'lsrc', label: '听书源' },
      { id: 'vsites', label: '视频源' },
    ],
  },
  {
    group: '服务与扩展', icon: Puzzle,
    items: [
      { id: 'ai', label: 'AI 服务' },
      { id: 'drive', label: '网盘服务' },
      { id: 'extensions', label: '扩展服务' },
    ],
  },
  {
    group: '系统管理', icon: SlidersHorizontal,
    items: [
      { id: 'site', label: '站点设置' },
      { id: 'maintenance', label: '系统维护' },
      { id: 'monitor', label: '探针监控' },
      { id: 'dnshe', label: '域名续期' },
      { id: 'security', label: '修改密码' },
    ],
  },
]

const PANELS: Record<string, Component> = {
  desk: PostsPanel,
  posts: PostsPanel,
  write: lazyPanel(() => import('@/features/admin/WritePanel.vue')),
  cmt: CommentsPanel,
  lsrc: lazyPanel(() => import('@/features/admin/ListenSourcesPanel.vue')),
  vsites: lazyPanel(() => import('@/features/admin/VideoSitesPanel.vue')),
  drive: lazyPanel(() => import('@/features/admin/DrivePanel.vue')),
  img: lazyPanel(() => import('@/features/admin/ImagesPanel.vue')),
  csrc: lazyPanel(() => import('@/features/admin/ComicSourcesPanel.vue')),
  bsrc: lazyPanel(() => import('@/features/admin/BookSourcesPanel.vue')),
  monitor: lazyPanel(() => import('@/features/admin/MonitorPanel.vue')),
  dnshe: lazyPanel(() => import('@/features/admin/DnshePanel.vue')),
  security: lazyPanel(() => import('@/features/admin/SecurityPanel.vue')),
  site: SiteSettingsPanel,
  extensions: SiteSettingsPanel,
  maintenance: SiteSettingsPanel,
  ai: lazyPanel(() => import('@/features/admin/AiPanel.vue')),
}

const canLeave = useDraftGuard()
const checking = ref(true)
const admin = ref(false)
const cfg = useSiteConfig()
const siteName = computed(() => cfg.value.site_name || SITE_DEFAULTS.siteName)
const owner = computed(() => cfg.value.profile_name?.trim() || '博主')
const avatar = ref('')
watch(() => cfg.value.avatar_url, url => { avatar.value = assetDisplayUrl(url) }, { immediate: true })
const requestedTab = new URLSearchParams(location.search).get('tab') ?? ''
const tab = ref(MENU.some(g => g.items.some(m => m.id === requestedTab)) ? requestedTab : 'desk')
const editing = ref<any>(null)
const group = computed(() => MENU.find(g => g.items.some(m => m.id === tab.value)))
const currentGroup = computed(() => tab.value === 'write' ? '内容管理' : group.value?.group ?? '工作台')
const pageTitle = computed(() => tab.value === 'write' ? (editing.value ? '编辑文章' : '新建文章') : currentGroup.value)
const options = computed(() => group.value?.items.map(m => ({ value: m.id, label: m.label })) ?? [])
const pending = ref<number | null>(null)
const drawer = ref(false)
/** 侧栏折叠状态记在本地：后台天天开，每次都要展开很烦 */
const collapsed = ref(localStorage.getItem('moehub-adm-side') === '1')
watch(collapsed, (v) => localStorage.setItem('moehub-adm-side', v ? '1' : '0'))

const pwd = ref('')
const logging = ref(false)
const loggingOut = ref(false)
const loginMsg = ref('')

const panel = computed(() => PANELS[tab.value])
const menuBox = ref<HTMLElement>()
const menuButton = ref<HTMLButtonElement>()
const pageHeading = ref<HTMLElement>()
const wide = window.matchMedia('(min-width: 960px)')
const startsPending = ref(false)

watch(tab, async () => {
  window.scrollTo({ top: 0, behavior: 'instant' })
  await nextTick()
  pageHeading.value?.focus({ preventScroll: true })
})

function dismiss(event: Event) {
  if (drawer.value && !menuBox.value?.contains(event.target as Node)) drawer.value = false
}
function closeMenu() {
  drawer.value = false
  menuButton.value?.focus({ preventScroll: true })
}
function resizeMenu() {
  if (wide.matches) drawer.value = false
}
async function checkAuth() {
  checking.value = true
  try {
    const me = await api<{ admin: boolean }>('/api/auth/me')
    admin.value = me.admin
  } catch {
    admin.value = false
  } finally {
    checking.value = false
  }
}

async function login() {
  if (logging.value) return
  if (!pwd.value) return (loginMsg.value = '先填密码')
  logging.value = true
  loginMsg.value = '验证中…'
  try {
    await post('/api/auth/login', { password: pwd.value })
    notifyOwnerAuthChanged()
    pwd.value = ''
    loginMsg.value = ''
    await checkAuth()
  } catch (e) {
    loginMsg.value = e instanceof Error ? e.message : '登录失败'
  } finally {
    logging.value = false
  }
}

async function logout() {
  if (loggingOut.value) return
  drawer.value = false
  loggingOut.value = true
  try {
    if (!await canLeave()) return
    await post('/api/auth/logout')
  } catch {
    toast('未能确认退出登录，请重试', 'err')
    return
  } finally {
    loggingOut.value = false
  }
  notifyOwnerAuthChanged()
  admin.value = false
  drawer.value = false
  resetWorkspace()
  toast('已退出')
}

function resetWorkspace() {
  editing.value = null
  tab.value = 'desk'
  pending.value = null
  startsPending.value = false
}

async function select(id: string, article: unknown = null, review = false) {
  drawer.value = false
  if (tab.value === id && (id !== 'write' || !editing.value)) return
  if (!await canLeave()) return
  startsPending.value = review
  editing.value = article
  tab.value = id
}

function onSaved() {
  editing.value = null
  tab.value = 'posts'
}

function onUnauthorized() {
  drawer.value = false
  admin.value = false
  resetWorkspace()
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && drawer.value) closeMenu()
}

onMounted(() => {
  checkAuth()
  window.addEventListener('keydown', onKey)
  document.addEventListener('pointerdown', dismiss)
  document.addEventListener('focusin', dismiss)
  wide.addEventListener('change', resizeMenu)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  document.removeEventListener('pointerdown', dismiss)
  document.removeEventListener('focusin', dismiss)
  wide.removeEventListener('change', resizeMenu)
})
</script>

<template>
  <div v-if="checking" class="flex items-center justify-center gap-2 py-24 text-faint">
    <Loader2 class="size-5 animate-spin" />检查登录状态…
  </div>

  <!-- 登录 -->
  <div v-else-if="!admin" class="adm-login">
    <RouterLink to="/" class="adm-back"><ChevronLeft class="size-5" />返回首页</RouterLink>
    <form class="card" @submit.prevent="login">
      <div class="mb-5 flex items-center gap-3">
        <SiteLogo class="size-11" />
        <div>
          <h1 class="adm-title">后台登录</h1>
          <p class="text-[12.5px] text-faint">写操作需要管理员密码</p>
        </div>
      </div>

      <input
        v-model="pwd"
        class="inp"
        type="password"
        aria-label="管理员密码" placeholder="输入管理员密码"
        autocomplete="current-password"
      />

      <button class="btn mt-3 w-full" type="submit" :disabled="logging">
        <Loader2 v-if="logging" class="size-4 animate-spin" />
        登录
      </button>

      <p role="status" class="mt-3 min-h-[1.4em] text-center text-[13px]" :class="loginMsg.includes('失败') || loginMsg.includes('不对') ? 'text-err' : 'text-faint'">
        {{ loginMsg }}
      </p>

      <p class="mt-4 text-[12px] leading-relaxed text-faint">
        首次部署请先在 Worker 设置 <code>ADMIN_PASSWORD</code> 密钥，登录后可在「修改密码」更新。
      </p>
    </form>
  </div>

  <div v-else class="adm" :class="{ 'is-collapsed': collapsed }">
    <aside class="adm-side">
      <div class="adm-side-head">
        <button v-if="!collapsed" type="button" class="adm-brand" aria-label="回到工作台" @click="select('desk')">
          <SiteLogo class="size-9 shrink-0" /><span class="truncate">{{ siteName }}</span>
        </button>
        <button class="ico" type="button" :aria-label="collapsed ? '展开菜单' : '收起菜单'"
          :title="collapsed ? '展开菜单' : '收起菜单'" @click="collapsed = !collapsed">
          <PanelLeftOpen v-if="collapsed" class="size-5" />
          <PanelLeftClose v-else class="size-5" />
        </button>
      </div>
      <AdminNav :menu="MENU" :current="currentGroup" :collapsed="collapsed" @select="select" />
      <div class="adm-spacer">
        <AdminSketch v-if="!collapsed" kind="plant" />
      </div>
      <div class="adm-account">
        <Avatar v-if="!collapsed" class="adm-avatar" :src="avatar" @error="avatar = ''" />
        <div v-if="!collapsed" class="adm-owner"><b>{{ owner }}</b><small>管理员</small></div>
        <RouterLink to="/" class="ico" title="返回首页" aria-label="返回首页"><Home class="size-5" /></RouterLink>
        <button class="ico" type="button" title="退出登录" aria-label="退出登录" :disabled="loggingOut" @click="logout">
          <LogOut class="size-5" />
        </button>
      </div>
    </aside>

    <div class="adm-work">
      <header class="adm-top">
        <div ref="menuBox" class="adm-mobile">
          <button ref="menuButton" type="button" class="adm-burger" aria-controls="adm-menu"
            :aria-expanded="drawer" @click="drawer = !drawer">
            <X v-if="drawer" class="size-5" /><Menu v-else class="size-5" />
            {{ drawer ? '关闭' : '菜单' }}
          </button>
          <div v-if="drawer" id="adm-menu" class="adm-drawer">
            <div class="adm-account">
              <Avatar class="adm-avatar" :src="avatar" @error="avatar = ''" />
              <div class="adm-owner"><b>{{ owner }}</b><small>管理员</small></div>
              <button class="ico" type="button" title="退出登录" aria-label="退出登录" :disabled="loggingOut" @click="logout">
                <LogOut class="size-5" />
              </button>
            </div>
            <AdminNav :menu="MENU" :current="currentGroup" @select="select" />
            <RouterLink to="/" class="adm-back" @click="drawer = false"><Home class="size-5" />返回首页</RouterLink>
          </div>
        </div>
        <h1 ref="pageHeading" class="adm-title" tabindex="-1">{{ pageTitle }}</h1>
        <div id="admin-page-actions">
          <button v-if="tab === 'desk' || tab === 'posts'" type="button" class="btn adm-write" @click="select('write')">
            <Pencil class="size-4" />写文章
          </button>
          <button v-else-if="tab === 'write'" type="button" class="adm-back" @click="select('posts')">
            <ChevronLeft class="size-4" />返回
          </button>
        </div>
      </header>

      <main class="adm-main">
        <div v-if="group" class="adm-section" :class="{ 'many-tabs': options.length > 4 }">
          <nav class="adm-pages" :aria-label="group.group">
            <button v-for="item in group.items" :key="item.id" type="button"
              :aria-current="tab === item.id ? 'page' : undefined" @click="select(item.id)">
              {{ item.label }}<span v-if="item.id === 'cmt' && pending" class="adm-badge">{{ pending }}</span>
            </button>
          </nav>
          <div v-if="options.length > 4" class="adm-compact-pages">
            <SelectMenu block :options="options" :sr-label="group.group" :model-value="tab"
              @update:model-value="select(String($event))" />
          </div>
        </div>
        <section v-if="tab === 'desk'" class="adm-welcome">
          <div>
            <h2>你好，{{ owner }}</h2>
            <button type="button" class="adm-link" @click="select('cmt', null, !!pending)">
              <MessageCircleMore class="size-4" />
              {{ pending == null ? '评论管理' : pending ? pending + ' 条评论待审核' : '暂无待审评论' }}
              <ChevronRight class="size-4" />
            </button>
          </div>
          <AdminSketch kind="welcome" />
        </section>
        <component
          :is="panel"
          :key="panel === PostsPanel ? 'posts' : tab === 'write' ? 'write-' + (editing?.id ?? 'new') : tab"
          v-bind="tab === 'write' ? { editing } : panel === SiteSettingsPanel ? { scope: tab }
            : panel === PostsPanel ? { overview: tab === 'desk' } : tab === 'cmt' ? { review: startsPending } : {}"
          @saved="onSaved"
          @cancel="select('posts')"
          @show-all="select('posts')"
          @edit="select('write', $event)"
          @pending-total="pending = $event"
          @unauthorized="onUnauthorized"
        />
      </main>
    </div>
  </div>
</template>
