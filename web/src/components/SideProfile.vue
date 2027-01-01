<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, type Component } from 'vue'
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
} from 'lucide-vue-next'
import Avatar from '@/components/Avatar.vue'
import Hitokoto from '@/components/Hitokoto.vue'
import { api, put } from '@/lib/api'
import { RequestScope } from '@/lib/abort'
import { whenPageLoaded } from '@/lib/postLoad'
import { knownGuest } from '@/lib/guestHint'
import { listeningNow } from '@/features/listen/now'
import { prefs } from '@/lib/prefs'
import { assetDisplayUrl, decorationPath, useSiteConfig } from '@/lib/siteConfig'

const cfg = useSiteConfig()
const charms = computed(() => assetDisplayUrl(decorationPath(cfg.value, 'deco_hero_url')))
const ListenCard = defineAsyncComponent(() => import('@/features/listen/ListenCard.vue'))
const MusicCard = defineAsyncComponent(() => import('@/features/music/MusicCard.vue'))

/**
 * 后台配了地址才显示，没配的图标不占位。
 * 每枚图标有自己的底色（参考图那种彩色方块图标），白色字形。
 * 底色是品牌色，所以深色下 GitHub 那颗会发暗，靠 .social 的一圈内描边兜住。
 */
const socials = computed(() => {
  const c = cfg.value
  return [
    { key: 'qq', title: 'QQ', icon: MessageCircle, href: c.social_qq, tint: '#12b7f5' },
    { key: 'bilibili', title: 'bilibili', icon: Tv, href: c.social_bilibili, tint: '#fb7299' },
    { key: 'github', title: 'GitHub', icon: Github, href: c.social_github, tint: '#39424e' },
    { key: 'twitter', title: 'Twitter', icon: Twitter, href: c.social_twitter, tint: '#1d9bf0' },
    { key: 'email', title: '邮箱', icon: Mail, href: c.social_email, tint: '#ea6a5a' },
  ].filter((s) => s.href)
})

/** 头像旁飘的小爱心：纯 SVG，不依赖任何外部素材 */
const HEARTS = [
  { left: '78%', top: '6%', size: 13, delay: '0s', dur: '4.2s' },
  { left: '88%', top: '16%', size: 9, delay: '-1.6s', dur: '5.1s' },
  { left: '70%', top: '20%', size: 7, delay: '-3.1s', dur: '4.7s' },
]

/** 状态徽章：图标 + 配色 + 微动画，照抄 Ethereal 的八种状态 */
interface StatusDef {
  key: string
  label: string
  icon: Component
  cls: string
  anim: string
  /** site_config 里对应的自定义文案键 */
  textKey: keyof typeof cfg.value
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

let unmounted = false
const meScope = new RequestScope()
onMounted(async () => {
  if (knownGuest() || !statusOn.value) return
  await whenPageLoaded()
  if (unmounted) return
  const signal = meScope.next()
  try {
    const me = await api<{ admin: boolean }>('/api/auth/me', { signal })
    if (!signal.aborted) admin.value = !!me.admin
  } catch {
    if (!signal.aborted) admin.value = false
  }
})
onBeforeUnmount(() => {
  unmounted = true
  meScope.abort()
})
</script>

<template>
  <!-- 侧栏三个视觉层级：个人介绍 / 一言 / 音乐 -->
  <div class="flex flex-col gap-4">
    <section class="card card-soft relative p-3">
      <!-- 飘浮小爱心：纯内联 SVG，不需要任何素材 -->
      <template v-if="prefs.decor && !charms">
        <svg
          v-for="(h, i) in HEARTS"
          :key="'heart' + i"
          class="heart"
          viewBox="0 0 24 24"
          :style="{
            left: h.left,
            top: h.top,
            width: h.size + 'px',
            height: h.size + 'px',
            animationDelay: h.delay,
            animationDuration: h.dur,
          }"
          aria-hidden="true"
        >
          <path
            d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
            fill="currentColor"
          />
        </svg>
      </template>

      <RouterLink
        :to="cfg.profile_url || '/about'"
        aria-label="关于我"
        class="portrait group relative mx-auto mb-3 mt-1 block rounded-[14px] active:scale-95"
        :class="{ decorated: charms }"
      >
        <span
          class="pointer-events-none absolute inset-0 z-10 rounded-[inherit] flex items-center justify-center transition group-hover:bg-black/30 group-active:bg-black/50"
        >
          <IdCard
            class="size-10 scale-90 text-white opacity-0 transition group-hover:scale-100 group-hover:opacity-100"
          />
        </span>
        <span class="relative mx-auto block aspect-square overflow-hidden rounded-[inherit] lg:w-full">
          <Avatar square class="h-full w-full" />
        </span>
        <img v-if="charms" :src="charms" alt="" class="avatar-charms" decoding="async" referrerpolicy="no-referrer" />
      </RouterLink>

      <div class="px-2">
        <div class="mb-1 text-center">
          <span class="relative inline-block">
            <b class="text-[19px] font-bold text-text">{{ cfg.profile_name || '博主' }}</b>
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
            class="social flex size-10 items-center justify-center rounded-[10px] text-white duration-200 active:scale-90"
            :style="{ background: s.tint }"
            :title="s.title"
            :aria-label="s.title"
          >
            <component :is="s.icon" class="size-[18px]" />
          </a>
        </div>

      </div>
    </section>


    <Hitokoto />
    <ListenCard v-if="listeningNow" />
    <MusicCard v-else-if="cfg.music_api" />
    <section v-else class="card card-soft pb-4">
      <h2 class="h-side">音乐</h2>
      <p class="px-5 text-[13px] text-faint">暂无音乐。在后台「扩展服务 → 音乐播放器」配置歌单。</p>
    </section>
  </div>
</template>

<style scoped>
.portrait { width: 100%; }
/* 四角装饰向外延伸，留出卡片边距和下方昵称的空间。 */
.portrait.decorated { width: 88%; margin-block: 16px 22px; }
.avatar-charms {
  position: absolute;
  z-index: 11;
  inset: -9%;
  width: 118%;
  max-width: none;
  height: 118%;
  object-fit: contain;
  pointer-events: none;
}
@media (max-width: 820px) {
  .portrait { max-width: 12rem; }
  .portrait.decorated { margin-block: 12px 18px; }
}

.social {
  /* 底色是内联给的品牌色，这里不能再写 background，否则 hover 也盖不动它。
     深色下 GitHub 那颗接近黑，用一圈很淡的内描边把它从卡底里拎出来 */
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.16);
  transition:
    transform var(--dur-fast) var(--ease-out),
    filter var(--dur-fast) var(--ease-out);
}
.social:hover {
  filter: brightness(1.09) saturate(1.06);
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
/* ---- 装饰件 ---- */

/* 爱心用主色调再掺白，跟着访客自己选的色相走，不会和主题脱节 */
.heart {
  position: absolute;
  z-index: 3;
  color: color-mix(in oklch, var(--color-primary) 65%, white);
  filter: drop-shadow(0 1px 2px rgba(30, 40, 80, 0.22));
  pointer-events: none;
  animation-name: heart-up;
  animation-timing-function: ease-out;
  animation-iteration-count: infinite;
}
@keyframes heart-up {
  0% {
    transform: translateY(6px) scale(0.6);
    opacity: 0;
  }
  22% {
    opacity: 0.95;
  }
  100% {
    transform: translateY(-28px) scale(1.05) rotate(9deg);
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .st-spin,
  .st-wiggle,
  .st-float,
  .st-pulse,
  .st-drift,
  .heart {
    animation: none;
  }
  /* 爱心的关键帧起止都是透明，停掉动画会整颗看不见，这里补一个静态可见态 */
  .heart {
    opacity: 0.85;
  }
}
</style>
