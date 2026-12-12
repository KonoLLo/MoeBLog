<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  Activity,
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
  MessageSquare,
  Music,
  PanelTop,
  PenLine,
  Server,
  Settings,
} from 'lucide-vue-next'
import { api, post } from '@/lib/api'
import { toast } from '@/lib/toast'
import PostsPanel from '@/components/admin/PostsPanel.vue'
import WritePanel from '@/components/admin/WritePanel.vue'
import CommentsPanel from '@/components/admin/CommentsPanel.vue'
import VideoSitesPanel from '@/components/admin/VideoSitesPanel.vue'
import DrivePanel from '@/components/admin/DrivePanel.vue'
import ImagesPanel from '@/components/admin/ImagesPanel.vue'
import ComicSourcesPanel from '@/components/admin/ComicSourcesPanel.vue'
import BookSourcesPanel from '@/components/admin/BookSourcesPanel.vue'
import MusicPanel from '@/components/admin/MusicPanel.vue'
import AiPanel from '@/components/admin/AiPanel.vue'
import HeadBannerPanel from '@/components/admin/HeadBannerPanel.vue'
import MonitorPanel from '@/components/admin/MonitorPanel.vue'
import SecurityPanel from '@/components/admin/SecurityPanel.vue'
import SiteSettingsPanel from '@/components/admin/SiteSettingsPanel.vue'

interface MenuItem {
  id: string
  label: string
  icon: any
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
    group: '模块',
    items: [
      { id: 'banner', label: '头图', icon: PanelTop },
      { id: 'vsites', label: '视频采集站', icon: Film },
      { id: 'drive', label: '网盘', icon: Cloud },
      { id: 'img', label: '图床', icon: ImageIcon },
      { id: 'csrc', label: '漫画源', icon: Server },
      { id: 'bsrc', label: '书源', icon: BookOpen },
      { id: 'music', label: '音乐', icon: Music },
    ],
  },
  {
    group: '系统',
    items: [
      { id: 'site', label: '站点设置', icon: Settings },
      { id: 'monitor', label: '监控', icon: Activity },
      { id: 'security', label: '修改密码', icon: KeyRound },
      { id: 'ai', label: 'AI 设置', icon: Bot },
    ],
  },
]

const PANELS: Record<string, any> = {
  posts: PostsPanel,
  write: WritePanel,
  cmt: CommentsPanel,
  banner: HeadBannerPanel,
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

const pwd = ref('')
const logging = ref(false)
const loginMsg = ref('')

const panel = computed(() => PANELS[tab.value])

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
  toast('已退出')
}

function select(id: string) {
  if (id !== 'write') editing.value = null
  tab.value = id
}

function onSaved() {
  editing.value = null
  tab.value = 'posts'
}

function onUnauthorized() {
  admin.value = false
}

onMounted(checkAuth)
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
  <div v-else class="grid grid-cols-1 gap-5 lg:grid-cols-[220px_1fr]">
    <aside class="lg:sticky lg:top-20 lg:self-start">
      <nav class="card p-3">
        <template v-for="g in MENU" :key="g.group">
          <div class="px-3 pb-1.5 pt-3 text-[11.5px] font-bold uppercase tracking-wide text-faint first:pt-1">
            {{ g.group }}
          </div>
          <button
            v-for="m in g.items"
            :key="m.id"
            class="mitem"
            :class="{ on: tab === m.id }"
            @click="select(m.id)"
          >
            <component :is="m.icon" class="size-4 shrink-0" />
            <span class="flex-1 text-left">{{ m.label }}</span>
            <span v-if="m.id === 'cmt' && pending" class="bdg">{{ pending }}</span>
          </button>
        </template>

        <div class="mt-2 border-t border-line pt-2">
          <button class="mitem text-faint" @click="logout">
            <LogOut class="size-4 shrink-0" />
            <span class="flex-1 text-left">退出登录</span>
          </button>
        </div>
      </nav>
    </aside>

    <main class="min-w-0">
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
</template>

<style scoped>
.mitem {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-radius: var(--r-s);
  color: var(--dim);
  font-size: 14px;
  font-weight: 600;
  transition: background 0.18s ease, color 0.18s ease;
}
.mitem:hover {
  background: color-mix(in oklch, var(--primary) 10%, transparent);
  color: var(--text);
}
.mitem.on {
  background: var(--primary);
  color: var(--on-primary);
  box-shadow: var(--sh-1);
}

.bdg {
  display: grid;
  place-items: center;
  min-width: 20px;
  height: 20px;
  padding-inline: 6px;
  border-radius: 99px;
  background: var(--err);
  color: #fff;
  font-size: 11.5px;
  font-weight: 800;
}
</style>
