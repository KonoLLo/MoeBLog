<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  BookOpen,
  Cloud,
  Flame,
  Frown,
  Github,
  IdCard,
  Leaf,
  Loader2,
  Mail,
  MessageCircle,
  Moon,
  MoonStar,
  Sun,
  Tv,
  Twitter,
  type Component,
} from 'lucide-vue-next'
import Avatar from '@/components/Avatar.vue'
import Hitokoto from '@/components/Hitokoto.vue'
import MusicCard from '@/components/MusicCard.vue'
import { api, put } from '@/lib/api'
import { useSiteConfig } from '@/lib/siteConfig'

const cfg = useSiteConfig()

/** 后台配了地址才显示，没配的图标不占位 */
const socials = computed(() => {
  const c = cfg.value
  return [
    { key: 'qq', title: 'QQ', icon: MessageCircle, href: c.social_qq },
    { key: 'bilibili', title: 'bilibili', icon: Tv, href: c.social_bilibili },
    { key: 'github', title: 'GitHub', icon: Github, href: c.social_github },
    { key: 'twitter', title: 'Twitter', icon: Twitter, href: c.social_twitter },
    { key: 'email', title: '邮箱', icon: Mail, href: c.social_email },
  ].filter((s) => s.href)
})

/** 状态徽章：图标 + 配色 + 微动画，照抄 Ethereal 的八种状态 */
interface StatusDef {
  key: string
  label: string
  icon: Component
  cls: string
  anim: string
  /** site_config 里对应的自定义文案键 */
  textKey: string
}
const STATUSES: StatusDef[] = [
  { key: 'online', label: '在线中', icon: Leaf, cls: 'text-ok', anim: 'st-pulse', textKey: 'status_text_online' },
  { key: 'energetic', label: '元气满满', icon: Sun, cls: 'text-amber-500', anim: 'st-spin', textKey: 'status_text_energetic' },
  { key: 'emo', label: 'emo中', icon: Frown, cls: 'text-violet-400', anim: 'st-float', textKey: 'status_text_emo' },
  { key: 'study', label: '学习中', icon: BookOpen, cls: 'text-sky-500', anim: 'st-drift', textKey: 'status_text_study' },
  { key: 'busy', label: '忙碌中', icon: Flame, cls: 'text-orange-500', anim: 'st-wiggle', textKey: 'status_text_busy' },
  { key: 'dnd', label: '请勿打扰', icon: Moon, cls: 'text-indigo-400', anim: 'st-float', textKey: 'status_text_dnd' },
  { key: 'sleep', label: '睡觉中', icon: MoonStar, cls: 'text-blue-500', anim: 'st-pulse', textKey: 'status_text_sleep' },
  { key: 'away', label: '暂时离开', icon: Cloud, cls: 'text-faint', anim: 'st-drift', textKey: 'status_text_away' },
]

const statusOn = computed(() => cfg.value.status_enable !== 'false')
const cur = computed(() => {
  const want = cfg.value.status_current || 'online'
  return STATUSES.find((s) => s.key === want) ?? STATUSES[0]
})
/** 后台没写文案就用状态名 */
const statusTip = computed(() => cfg.value[cur.value.textKey] || cur.value.label)

/** 只有管理员能点着玩，访客看到的是静态徽章 */
const admin = ref(false)
const switching = ref(false)

async function cycleStatus() {
  if (!admin.value || switching.value) return
  const i = STATUSES.findIndex((s) => s.key === cur.value.key)
  const next = STATUSES[(i + 1) % STATUSES.length]
  switching.value = true
  try {
    await put('/api/blog/admin/config/status_current', { value: next.key })
    cfg.value.status_current = next.key
  } catch {
    // 写失败就不动，下次点击再试
  } finally {
    switching.value = false
  }
}

onMounted(async () => {
  try {
    const me = await api<{ admin: boolean }>('/api/auth/me')
    admin.value = !!me.admin
  } catch {
    admin.value = false
  }
})
</script>

<template>
  <!-- 侧栏三个视觉层级：个人介绍 / 一言 / 音乐 -->
  <div class="flex flex-col gap-4">
    <section class="card p-3">
      <RouterLink
        :to="cfg.profile_url || '/about'"
        aria-label="关于我"
        class="group relative mx-auto mb-3 mt-1 block max-w-[12rem] overflow-hidden rounded-[14px] active:scale-95 lg:mx-0 lg:mt-0 lg:max-w-none"
      >
        <span
          class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center transition group-hover:bg-black/30 group-active:bg-black/50"
        >
          <IdCard
            class="size-10 scale-90 text-white opacity-0 transition group-hover:scale-100 group-hover:opacity-100"
          />
        </span>
        <span class="relative mx-auto block aspect-square overflow-hidden lg:w-full">
          <Avatar square :src="cfg.avatar_url" class="h-full w-full object-cover" />
        </span>
      </RouterLink>

      <div class="px-2">
        <div class="mb-1 text-center">
          <span class="relative inline-block">
            <b class="text-[19px] font-bold text-text">{{ cfg.profile_name || 'KLein' }}</b>
            <button
              v-if="statusOn"
              type="button"
              class="absolute top-1/2 -right-7 flex size-5 -translate-y-1/2 items-center justify-center text-lg transition hover:scale-110 active:scale-95"
              :class="{ 'cursor-pointer': admin }"
              :title="admin ? `切换状态：${statusTip}` : statusTip"
              :aria-label="admin ? '切换当前状态' : statusTip"
              @click="cycleStatus"
            >
              <Loader2 v-if="switching" class="size-[18px] animate-spin text-faint" />
              <component
                :is="cur.icon"
                v-else
                class="size-[18px]"
                :class="[cur.cls, cur.anim]"
              />
            </button>
          </span>
        </div>

        <div class="mx-auto mb-2 h-1 w-5 rounded-full bg-primary transition"></div>

        <p v-if="cfg.profile_bio" class="mb-2.5 text-center text-[13.5px] leading-relaxed text-faint">
          {{ cfg.profile_bio }}
        </p>

        <div v-if="socials.length" class="mb-1 flex flex-wrap justify-center gap-2">
          <a
            v-for="s in socials"
            :key="s.key"
            :href="s.href"
            target="_blank"
            rel="noopener noreferrer"
            class="social flex size-10 items-center justify-center rounded-[10px] text-dim duration-200 active:scale-90"
            :title="s.title"
            :aria-label="s.title"
          >
            <component :is="s.icon" class="size-[18px]" />
          </a>
        </div>

      </div>
    </section>

    <Hitokoto />
    <MusicCard />
  </div>
</template>

<style scoped>
.social {
  background: var(--color-surface-muted);
  transition:
    background var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out),
    transform var(--dur-fast) var(--ease);
}
.social:hover {
  background: var(--color-surface-strong);
  color: var(--color-primary);
  transform: translateY(-2px) scale(1.05);
}

@keyframes st-spin {
  to {
    transform: rotate(360deg);
  }
}
@keyframes st-wiggle {
  0%,
  100% {
    transform: translateY(0) rotate(-4deg);
  }
  50% {
    transform: translateY(-1.5px) rotate(4deg);
  }
}
@keyframes st-float {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-2px);
  }
}
@keyframes st-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.6;
  }
}
@keyframes st-drift {
  0%,
  100% {
    transform: translateX(0);
  }
  50% {
    transform: translateX(3px);
  }
}
.st-spin {
  animation: 8s linear infinite st-spin;
}
.st-wiggle {
  animation: 2.4s ease-in-out infinite st-wiggle;
}
.st-float {
  animation: 3s ease-in-out infinite st-float;
}
.st-pulse {
  animation: 3.5s ease-in-out infinite st-pulse;
}
.st-drift {
  animation: 6s ease-in-out infinite st-drift;
}
@media (prefers-reduced-motion: reduce) {
  .st-spin,
  .st-wiggle,
  .st-float,
  .st-pulse,
  .st-drift {
    animation: none;
  }
}
</style>
