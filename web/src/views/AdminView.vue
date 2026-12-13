<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, type Component } from "vue"
import {
  Activity,
  ArrowLeft,
  KeyRound,
  Bot,
  BookOpen,
  Cloud,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Music,
  PenLine,
  Server,
  Settings,
  X,
} from 'lucide-vue-next'
import { api, post } from '@/lib/api'
import { toast } from '@/lib/toast'
import AdminNav from '@/components/admin/AdminNav.vue'
import PostsPanel from '@/components/admin/PostsPanel.vue'
const WritePanel = defineAsyncComponent(() => import("@/components/admin/WritePanel.vue"))
import CommentsPanel from '@/components/admin/CommentsPanel.vue'
import VideoSitesPanel from '@/components/admin/VideoSitesPanel.vue'
import DrivePanel from '@/components/admin/DrivePanel.vue'
import ImagesPanel from '@/components/admin/ImagesPanel.vue'
import ComicSourcesPanel from '@/components/admin/ComicSourcesPanel.vue'
import BookSourcesPanel from '@/components/admin/BookSourcesPanel.vue'
import MusicPanel from '@/components/admin/MusicPanel.vue'
import AiPanel from '@/components/admin/AiPanel.vue'
import MonitorPanel from '@/components/admin/MonitorPanel.vue'
import SecurityPanel from '@/components/admin/SecurityPanel.vue'
import SiteSettingsPanel from '@/components/admin/SiteSettingsPanel.vue'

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
    group: '内容',
    items: [
      { id: 'posts', label: '文章', icon: FileText },
      { id: 'write', label: '写文章', icon: PenLine },
      { id: 'cmt', label: '评论', icon: MessageSquare },
    ],
  },
  {
    group: '内容源',
    items: [
      { id: 'vsites', label: '视频源', icon: Film },
      { id: 'csrc', label: '漫画源', icon: Server },
      { id: 'bsrc', label: '小说源', icon: BookOpen },
      { id: 'music', label: '音乐歌单', icon: Music },
    ],
  },
  {
    group: '站点设置',
    items: [
      { id: 'site', label: '基本资料', icon: Settings },
      { id: 'img', label: '图床', icon: ImageIcon },
      { id: 'drive', label: '网盘对接', icon: Cloud },
      { id: 'ai', label: 'AI 接入', icon: Bot },
    ],
  },
  {
    group: '运维',
    items: [
      { id: 'monitor', label: '服务器监控', icon: Activity },
      { id: 'security', label: '修改密码', icon: KeyRound },
    ],
  },
]

const PANELS: Record<string, any> = {
  posts: PostsPanel,
  write: WritePanel,
  cmt: CommentsPanel,
  vsites: VideoSitesPanel,
  drive: DrivePanel,
  img: ImagesPanel,
  csrc: ComicSourcesPanel,
  bsrc: BookSourcesPanel,
  music: MusicPanel,
  monitor: MonitorPanel,
  security: SecurityPanel,
  site: SiteSettingsPanel,
  ai: AiPanel,
}

const checking = ref(true)
const admin = ref(false)
const tab = ref('posts')
const pending = ref(0)
const editing = ref<any>(null)
const drawer = ref(false)

const pwd = ref('')
const logging = ref(false)
const loginMsg = ref('')

const panel = computed(() => PANELS[tab.value])
const currentLabel = computed(
  () => MENU.flatMap((g) => g.items).find((m) => m.id === tab.value)?.label ?? '',
)

async function checkAuth() {
  checking.value = true
  try {
    const me = await api<{ admin: boolean }>('/api/auth/me')
    admin.value = me.admin
    if (me.admin) await refreshPending()
  } catch {
    admin.value = false
  } finally {
    checking.value = false
  }
}

async function refreshPending() {
  try {
    const r = await api<{ comments: unknown[] }>('/api/blog/admin/comments?pending=1')
    pending.value = r.comments.length
  } catch {
    pending.value = 0
  }
}

async function login() {
  if (!pwd.value) return (loginMsg.value = '先填密码')
  logging.value = true
  loginMsg.value = '验证中…'
  try {
    await post('/api/auth/login', { password: pwd.value })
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
  await post('/api/auth/logout').catch(() => {})
  admin.value = false
  drawer.value = false
  toast('已退出')
}

function select(id: string) {
  if (id !== 'write') editing.value = null
  tab.value = id
  drawer.value = false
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
        <span class="grid size-11 place-items-center rounded-[14px] bg-gradient-to-br from-primary to-accent text-on-primary">
          <Lock class="size-5" />
        </span>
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
        首次登录的默认密码是 <code>admin</code>，登录后请到「修改密码」里换掉。
      </p>
    </form>
  </div>

  <!-- 后台 -->
  <div v-else class="adm">
    <header class="adm-top">
      <div class="adm-top-in">
        <button class="adm-burger lg:hidden" aria-label="打开菜单" @click="drawer = true">
          <Menu class="size-5" />
        </button>
        <span class="adm-brand">MoeBLog Admin</span>
        <span class="adm-cur">{{ currentLabel }}</span>
        <RouterLink to="/" class="adm-link" title="返回前台">
          <ArrowLeft class="size-4" /><span class="hidden sm:inline">返回前台</span>
        </RouterLink>
        <button class="adm-link" title="退出登录" @click="logout">
          <LogOut class="size-4" /><span class="hidden sm:inline">退出</span>
        </button>
      </div>
    </header>

    <div class="adm-body">
      <aside class="adm-side">
        <div class="card">
          <AdminNav :menu="MENU" :tab="tab" :pending="pending" @select="select" @logout="logout" />
        </div>
      </aside>

      <main class="adm-main">
        <component
          :is="panel"
          :editing="tab === 'write' ? editing : null"
          @saved="onSaved"
          @edit="(p: any) => { editing = p; tab = 'write' }"
          @changed="refreshPending"
          @unauthorized="onUnauthorized"
        />
      </main>
    </div>

    <!-- 窄屏导航抽屉：桌面端侧栏在 1024px 以下会整块堆在内容上面，占掉一屏 -->
    <Transition name="pop">
      <div v-if="drawer" class="adm-mask" @click.self="drawer = false">
        <div class="adm-drawer">
          <div class="adm-drawer-head">
            <b class="adm-brand">MoeBLog Admin</b>
            <button class="ico" aria-label="关闭菜单" @click="drawer = false"><X class="size-4" /></button>
          </div>
          <AdminNav :menu="MENU" :tab="tab" :pending="pending" @select="select" @logout="logout" />
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.adm-top {
  position: sticky;
  top: 0;
  z-index: var(--z-nav);
  border-bottom: 1px solid var(--color-border);
  background: color-mix(in oklch, var(--color-surface) 88%, transparent);
  backdrop-filter: blur(12px);
}
.adm-top-in {
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 1600px;
  margin-inline: auto;
  padding: 10px clamp(14px, 3vw, 36px);
}

.adm-brand {
  font-family: var(--font-brand);
  font-size: 17px;
  white-space: nowrap;
}
.adm-cur {
  min-width: 0;
  overflow: hidden;
  padding-left: 10px;
  border-left: 1px solid var(--color-border);
  color: var(--color-text-muted);
  font-size: 13.5px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.adm-burger {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex: none;
  margin-left: -6px;
  border-radius: var(--r-s);
  color: var(--color-text-muted);
}
.adm-burger:hover {
  background: color-mix(in oklch, var(--color-primary) 10%, transparent);
  color: var(--color-text);
}

.adm-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding-inline: 10px;
  border-radius: var(--r-s);
  color: var(--color-text-muted);
  font-size: 13.5px;
  font-weight: 600;
  white-space: nowrap;
  transition: background var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
}
.adm-link:hover {
  background: color-mix(in oklch, var(--color-primary) 10%, transparent);
  color: var(--color-text);
}
.adm-top-in > .adm-link:first-of-type {
  margin-left: auto;
}

.adm-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 20px;
  align-items: start;
  max-width: 1600px;
  margin-inline: auto;
  padding: 20px clamp(14px, 3vw, 36px) 48px;
}
.adm-main {
  min-width: 0;
}
/* 窄屏只留顶部汉堡和抽屉：侧栏整块堆在内容上面会占掉一屏 */
.adm-side {
  display: none;
}

@media (min-width: 1024px) {
  .adm-body {
    grid-template-columns: 220px minmax(0, 1fr);
  }
  .adm-side {
    display: block;
    position: sticky;
    top: 76px;
  }
}

.adm-mask {
  position: fixed;
  inset: 0;
  z-index: var(--z-dialog);
  background: oklch(0% 0 0 / 0.5);
}
.adm-drawer {
  width: min(280px, 84vw);
  height: 100%;
  overflow-y: auto;
  border-right: 1px solid var(--color-border);
  background: var(--color-surface);
}
.adm-drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 10px 4px 20px;
}
</style>
