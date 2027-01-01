<script setup lang="ts">
import { notifyOwnerAuthChanged } from '@/lib/guestHint'
import { computed, defineAsyncComponent, h, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'
import {
  Activity,
  ArrowLeft,
  KeyRound,
  Bot,
  BookOpen,
  Cloud,
  FileText,
  Film,
  Globe,
  Headphones,
  Image as ImageIcon,
  Loader2,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  Wrench,
  Server,
  Settings,
  X,
} from 'lucide-vue-next'
import { api, post } from '@/lib/api'
import { toast } from '@/lib/toast'
import { SITE_DEFAULTS, useSiteConfig } from '@/lib/siteConfig'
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

interface MenuItem {
  id: string
  label: string
  icon: Component
}
interface MenuGroup {
  group: string
  items: MenuItem[]
}

const MENU: MenuGroup[] = [
  {
    group: '内容管理',
    items: [
      { id: 'posts', label: '文章管理', icon: FileText },
      { id: 'cmt', label: '评论管理', icon: MessageSquare },
      { id: 'img', label: '图片管理', icon: ImageIcon },
    ],
  },
  {
    group: '媒体资源',
    items: [
      { id: 'bsrc', label: '小说源', icon: BookOpen },
      { id: 'csrc', label: '漫画源', icon: Server },
      { id: 'lsrc', label: '听书源', icon: Headphones },
      { id: 'vsites', label: '视频源', icon: Film },
    ],
  },
  {
    group: '服务与扩展',
    items: [
      { id: 'ai', label: 'AI 服务', icon: Bot },
      { id: 'drive', label: '网盘服务', icon: Cloud },
      { id: 'extensions', label: '扩展服务', icon: Puzzle },
    ],
  },
  {
    group: '系统管理',
    items: [
      { id: 'site', label: '站点设置', icon: Settings },
      { id: 'maintenance', label: '系统维护', icon: Wrench },
      { id: 'monitor', label: '探针监控', icon: Activity },
      { id: 'dnshe', label: '域名续期', icon: Globe },
      { id: 'security', label: '修改密码', icon: KeyRound },
    ],
  },
]

const PANELS: Record<string, Component> = {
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
const requestedTab = new URLSearchParams(location.search).get('tab')
const tab = ref(requestedTab === 'vsites' || requestedTab === 'lsrc' ? requestedTab : 'posts')
watch(tab, () => window.scrollTo({ top: 0, behavior: 'instant' }))
const pending = ref(0)
const editing = ref<any>(null)
const drawer = ref(false)
/** 侧栏折叠状态记在本地：后台天天开，每次都要展开很烦 */
const collapsed = ref(localStorage.getItem('moehub-adm-side') === '1')
watch(collapsed, (v) => localStorage.setItem('moehub-adm-side', v ? '1' : '0'))

const pwd = ref('')
const logging = ref(false)
const loggingOut = ref(false)
const loginMsg = ref('')

const SOURCE_TABS = ['vsites', 'csrc', 'bsrc', 'lsrc']
const panel = computed(() => PANELS[tab.value])
const isSourceTab = computed(() => SOURCE_TABS.includes(tab.value))
const currentLabel = computed(
  () => tab.value === 'write' ? (editing.value ? '编辑文章' : '新建文章') : MENU.flatMap((g) => g.items).find((m) => m.id === tab.value)?.label ?? '',
)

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
  // 下次登录从文章列表重新获取待审数，不沿用上一会话的编辑状态。
  editing.value = null
  tab.value = 'posts'
  pending.value = 0
  toast('已退出')
}

async function select(id: string, article: unknown = null) {
  drawer.value = false
  if (tab.value === id && (id !== 'write' || !editing.value)) return
  if (!await canLeave()) return
  editing.value = article
  tab.value = id
}

function onSaved() {
  editing.value = null
  tab.value = 'posts'
}

function onUnauthorized() {
  admin.value = false
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') drawer.value = false
}

onMounted(() => {
  checkAuth()
  window.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div v-if="checking" class="flex items-center justify-center gap-2 py-24 text-faint">
    <Loader2 class="size-5 animate-spin" />检查登录状态…
  </div>

  <!-- 登录 -->
  <div v-else-if="!admin" class="mx-auto max-w-[380px] py-16">
    <form class="card p-8" @submit.prevent="login">
      <div class="mb-5 flex items-center gap-3">
        <SiteLogo class="size-11" />
        <div>
          <h1 class="text-[19px] font-extrabold">后台登录</h1>
          <p class="text-[12.5px] text-faint">写操作需要管理员密码</p>
        </div>
      </div>

      <input
        v-model="pwd"
        class="inp"
        type="password"
        placeholder="输入管理员密码"
        autocomplete="current-password"
      />

      <button class="btn mt-3 w-full" type="submit" :disabled="logging">
        <Loader2 v-if="logging" class="size-4 animate-spin" />
        登录
      </button>

      <p class="mt-3 min-h-[1.4em] text-center text-[13px]" :class="loginMsg.includes('失败') || loginMsg.includes('不对') ? 'text-err' : 'text-faint'">
        {{ loginMsg }}
      </p>

      <p class="mt-4 text-[12px] leading-relaxed text-faint">
        首次部署请先在 Worker 设置 <code>ADMIN_PASSWORD</code> 密钥，登录后可在「修改密码」更新。
      </p>
    </form>
  </div>

  <!-- 后台：左栏全高可折叠，右侧内容直接铺满 -->
  <div v-else class="adm" :class="{ 'is-collapsed': collapsed }">
    <aside class="adm-side">
      <div class="adm-side-head">
        <span v-if="!collapsed" class="adm-brand">
          <SiteLogo class="size-8" /><span class="truncate">{{ siteName }}</span>
        </span>
        <button
          class="ico"
          type="button"
          :aria-label="collapsed ? '展开菜单' : '收起菜单'"
          :title="collapsed ? '展开菜单' : '收起菜单'"
          @click="collapsed = !collapsed"
        >
          <PanelLeftOpen v-if="collapsed" class="size-4" />
          <PanelLeftClose v-else class="size-4" />
        </button>
      </div>

      <AdminNav :menu="MENU" :tab="tab" :pending="pending" :collapsed="collapsed" @select="select" />

      <div class="adm-side-foot">
        <RouterLink to="/" class="adm-foot-item" title="返回前台">
          <ArrowLeft class="size-4 shrink-0" /><span v-if="!collapsed">返回前台</span>
        </RouterLink>
        <button class="adm-foot-item" type="button" title="退出登录" :disabled="loggingOut" @click="logout">
          <LogOut class="size-4 shrink-0" /><span v-if="!collapsed">退出登录</span>
        </button>
      </div>
    </aside>

    <div class="adm-work" :class="{ 'is-source': isSourceTab }">
      <header class="adm-top">
        <button class="adm-burger" aria-label="打开菜单" @click="drawer = true">
          <Menu class="size-5" />
        </button>
        <h1 class="adm-title">{{ currentLabel }}</h1>
        <span v-if="pending && tab !== 'cmt'" class="chip hidden sm:inline-flex">待审评论 {{ pending }}</span>
        <div id="admin-page-actions"></div>
      </header>

      <main class="adm-main">
        <component
          :is="panel"
          :key="tab === 'write' ? 'write-' + (editing?.id ?? 'new') : tab"
          v-bind="tab === 'write' ? { editing } : panel === SiteSettingsPanel ? { scope: tab } : {}"
          @saved="onSaved"
          @cancel="select('posts')"
          @edit="select('write', $event)"
          @pending-total="pending = $event"
          @unauthorized="onUnauthorized"
        />
      </main>
    </div>

    <!-- 窄屏导航抽屉：侧栏在 1024px 以下收起，靠汉堡按钮拉出来 -->
    <Transition name="ui-layer">
      <div v-if="drawer" class="adm-mask" @click.self="drawer = false">
        <div class="adm-drawer ui-layer-panel ui-layer-panel--left">
          <div class="adm-drawer-head">
            <b class="adm-brand">
              <SiteLogo class="size-8" /><span class="truncate">{{ siteName }}</span>
            </b>
            <button class="ico" aria-label="关闭菜单" @click="drawer = false"><X class="size-4" /></button>
          </div>
          <AdminNav :menu="MENU" :tab="tab" :pending="pending" @select="select" />
          <div class="adm-side-foot">
            <RouterLink to="/" class="adm-foot-item" title="返回前台">
              <ArrowLeft class="size-4 shrink-0" /><span>返回前台</span>
            </RouterLink>
            <button class="adm-foot-item" type="button" title="退出登录" :disabled="loggingOut" @click="logout">
              <LogOut class="size-4 shrink-0" /><span>退出登录</span>
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
/* 两栏铺满：左栏全高自己滚，右侧顶栏 + 内容区跟着页面滚 */
.adm {
  display: grid;
  --adm-bar-height: calc(60px + env(safe-area-inset-top, 0px));
  grid-template-columns: 232px minmax(0, 1fr);
  min-height: 100dvh;
}
.adm.is-collapsed {
  grid-template-columns: 64px minmax(0, 1fr);
}

.adm-side {
  position: sticky;
  top: 0;
  display: flex;
  flex-direction: column;
  height: 100dvh;
  border-right: 1px solid var(--color-border);
  background: var(--color-surface);
}
.adm-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: var(--adm-bar-height);
  padding: env(safe-area-inset-top, 0px) 10px 0 20px;
  flex-shrink: 0;
  border-bottom: 1px solid var(--color-border);
}
.adm.is-collapsed .adm-side-head {
  justify-content: center;
  padding-inline: 0;
}
.adm-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  overflow: hidden;
  font-family: var(--font-brand);
  font-size: 18px;
  white-space: nowrap;
}

.adm-side-foot {
  display: flex;
  flex: none;
  gap: 4px;
  padding: 8px;
  padding-bottom: max(8px, env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--color-border);
}
.adm-foot-item {
  display: flex;
  align-items: center;
  flex: 1;
  justify-content: center;
  gap: 7px;
  min-height: var(--touch-target);
  padding: 6px 4px;
  border-radius: var(--r-s);
  color: var(--color-text-muted);
  font-size: 13.5px;
  font-weight: 600;
  white-space: nowrap;
  transition:
    background var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}
.adm-foot-item:hover {
  background: color-mix(in oklch, var(--color-primary) 10%, transparent);
  color: var(--color-text);
}
.adm.is-collapsed .adm-side .adm-side-foot { flex-direction: column; }

.ico {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  flex: none;
  border-radius: var(--r-s);
  color: var(--color-text-muted);
  transition:
    background var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}
.ico:hover {
  background: color-mix(in oklch, var(--color-primary) 12%, transparent);
  color: var(--color-primary);
}

.adm-work {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.adm-top {
  position: sticky;
  top: 0;
  z-index: var(--z-nav);
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: var(--adm-bar-height);
  padding: env(safe-area-inset-top, 0px) clamp(16px, 2.4vw, 28px) 0;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
}
#admin-page-actions {
  display: flex;
  margin-inline-start: auto;
}
.adm-title {
  font-size: var(--type-headline);
  font-weight: 650;
}

.adm-burger {
  display: none;
  place-items: center;
  width: var(--touch-target);
  height: var(--touch-target);
  flex: none;
  margin-left: -6px;
  border-radius: var(--r-s);
  color: var(--color-text-muted);
}
/* 汉堡只在侧栏收起的窄屏出现。这里不能用 lg:hidden 工具类：
   scoped 样式是无层 CSS，优先级压过 Tailwind 的 @layer utilities，工具类赢不了 */
@media (max-width: 1023px) {
  .adm-burger {
    display: grid;
  }
}
.adm-burger:hover {
  background: color-mix(in oklch, var(--color-primary) 10%, transparent);
  color: var(--color-text);
}

.adm-main {
  min-width: 0;
  padding: 24px clamp(16px, 2.4vw, 28px) 48px;
}

/* 窄屏收起左栏，靠顶栏汉堡拉抽屉。
   这里必须连 .adm.is-collapsed 一起写：它的特异性是 (0,2,0)，
   只写 .adm 压不过去，折叠态下手机上会残留 64px 轨道；
   而 .adm-side 是 display:none 不再占轨道，工作区就会被塞进那 64px，一个字一行 */
@media (max-width: 1023px) {
  .adm,
  .adm.is-collapsed {
    grid-template-columns: minmax(0, 1fr);
  }
  .adm-side {
    display: none;
  }
}

.adm-mask {
  position: fixed;
  inset: 0;
  z-index: var(--z-dialog);
  background: oklch(0% 0 0 / 0.5);
}
.adm-drawer {
  display: flex;
  flex-direction: column;
  width: min(280px, 84vw);
  height: 100%;
  border-right: 1px solid var(--color-border);
  background: var(--color-surface);
}
.adm-drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: var(--adm-bar-height);
  flex-shrink: 0;
  padding: env(safe-area-inset-top, 0px) 10px 0 20px;
  border-bottom: 1px solid var(--color-border);
}
</style>
