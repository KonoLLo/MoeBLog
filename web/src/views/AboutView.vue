<script setup lang="ts">
import {
  BookOpen,
  Cloud,
  Database,
  FileText,
  Film,
  Gamepad2,
  Github,
  Image,
  Layers,
  Mail,
  MessageCircle,
  Rss,
  Server,
  Sparkles,
  Tv,
  Twitter,
} from 'lucide-vue-next'
import Avatar from '@/components/Avatar.vue'
import { toast } from '@/lib/toast'
import { assetDisplayUrl, useSiteConfig } from '@/lib/siteConfig'

const cfg = useSiteConfig()

const MODS = [
  { icon: FileText, name: '博客', desc: '文章、标签、全文搜索、评论、AI 摘要' },
  { icon: Film, name: '视频', desc: '采集站聚合搜索，优先直连播放' },
  { icon: Cloud, name: '网盘', desc: 'OpenList 挂载多个网盘，直链下载' },
  { icon: BookOpen, name: '漫画', desc: 'Venera 书源，浏览器里执行' },
  { icon: Sparkles, name: '小说', desc: '阅读书源规则，正文安全渲染' },
  { icon: Image, name: '图床', desc: '外部后端存储，元数据入库' },
  { icon: Gamepad2, name: '小游戏 / 模拟器', desc: '静态内容，点开即用' },
]

const TIMELINE = [
  { at: '2026-12', text: '站点迁到边缘函数，模块逐个上线' },
  { at: '2026-10', text: '加入番剧与相册' },
  { at: '2026-08', text: '博客与内容模块上线' },
]

/** 都是这个仓库现在实际在用的，换了栈这里要跟着改 */
const STACK = [
  { icon: Layers, name: '前端', desc: 'Vue 3 · Vue Router · TypeScript' },
  { icon: Sparkles, name: '样式', desc: 'Tailwind CSS 4，OKLCH 主题变量' },
  { icon: Server, name: '后端', desc: 'Hono 跑在 Cloudflare Workers 上' },
  { icon: Database, name: '数据', desc: 'D1 数据库，KV 做缓存' },
  { icon: Film, name: '播放', desc: 'ArtPlayer · HLS.js' },
  { icon: Gamepad2, name: '模拟器', desc: 'EmulatorJS，核心从 CDN 加载' },
]
</script>

<template>
  <div class="mx-auto max-w-4xl space-y-5">
    <!-- 个人卡 -->
    <section class="profile">
      <div class="relative z-10 flex flex-col items-center text-center">
        <Avatar class="size-24 ring-4 ring-white/40" :src="assetDisplayUrl(cfg.avatar_url)" />
        <h1 class="mt-4 text-[26px] font-black text-white drop-shadow-[0_2px_12px_rgba(0,0,0,.3)]">
          {{ cfg.profile_name || '博主' }}
        </h1>
        <p v-if="cfg.profile_bio" class="mt-1 text-[14px] text-white/85">{{ cfg.profile_bio }}</p>

        <p
          v-if="cfg.site_description || cfg.site_slogan"
          class="mt-4 max-w-md text-[14px] leading-relaxed text-white/80"
        >
          {{ cfg.site_description || cfg.site_slogan }}
        </p>

        <div class="mt-6 flex flex-wrap justify-center gap-2">
          <a v-if="cfg.social_github" :href="cfg.social_github" target="_blank" rel="noopener noreferrer" class="pill">
            <Github class="size-4" />GitHub
          </a>
          <a v-if="cfg.social_bilibili" :href="cfg.social_bilibili" target="_blank" rel="noopener noreferrer" class="pill">
            <Tv class="size-4" />哔哩哔哩
          </a>
          <a v-if="cfg.social_twitter" :href="cfg.social_twitter" target="_blank" rel="noopener noreferrer" class="pill">
            <Twitter class="size-4" />Twitter
          </a>
          <a v-if="cfg.social_qq" :href="cfg.social_qq" class="pill"><MessageCircle class="size-4" />QQ</a>
          <a v-if="cfg.social_email" :href="cfg.social_email" class="pill"><Mail class="size-4" />邮箱</a>
          <a href="/rss.xml" class="pill"><Rss class="size-4" />订阅</a>
        </div>
      </div>
    </section>

    <!-- 模块 -->
    <section class="card p-6">
      <h2 class="h-sec mb-4">这个站有什么</h2>
      <div class="stagger grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div v-for="m in MODS" :key="m.name" class="mod">
          <span class="ic"><component :is="m.icon" class="size-4" /></span>
          <div class="min-w-0">
            <b class="text-[14.5px] font-bold">{{ m.name }}</b>
            <span class="mt-0.5 block text-[12.5px] leading-relaxed text-faint">{{ m.desc }}</span>
          </div>
        </div>
      </div>
    </section>

    <!-- 技术信息 -->
    <section class="card p-6">
      <h2 class="h-sec mb-4">技术信息</h2>
      <div class="stagger grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div v-for="s in STACK" :key="s.name" class="mod">
          <span class="ic"><component :is="s.icon" class="size-4" /></span>
          <div class="min-w-0">
            <b class="text-[14.5px] font-bold">{{ s.name }}</b>
            <span class="mt-0.5 block text-[12.5px] leading-relaxed text-faint">{{ s.desc }}</span>
          </div>
        </div>
      </div>
    </section>

    <!-- 时间轴 -->
    <section class="card p-6">
      <h2 class="h-sec mb-5">时间轴</h2>
      <ol class="relative ml-2 space-y-5 border-l-2 border-line pl-6">
        <li v-for="t in TIMELINE" :key="t.at" class="relative">
          <span class="dot"></span>
          <div class="font-mono text-[12.5px] text-faint">{{ t.at }}</div>
          <div class="mt-0.5 text-[14.5px] font-semibold">{{ t.text }}</div>
        </li>
      </ol>
    </section>
  </div>
</template>

<style scoped>
.profile {
  position: relative;
  overflow: hidden;
  padding: 44px 28px;
  border-radius: var(--r-xl);
  background:
    radial-gradient(80% 90% at 85% 10%, color-mix(in oklch, var(--accent) 70%, transparent), transparent 60%),
    radial-gradient(70% 80% at 12% 100%, color-mix(in oklch, var(--primary-deep) 85%, transparent), transparent 70%),
    linear-gradient(135deg, oklch(52% 0.19 var(--hue)), oklch(34% 0.13 calc(var(--hue) + 40)));
  box-shadow: var(--sh-2);
}
.profile::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image:
    radial-gradient(circle at 20% 25%, rgba(255, 255, 255, 0.22), transparent 22%),
    radial-gradient(circle at 78% 70%, rgba(255, 255, 255, 0.16), transparent 26%);
}

.pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding-inline: 16px;
  border-radius: var(--r-s);
  border: 1px solid rgba(255, 255, 255, 0.28);
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
  font-size: 13.5px;
  font-weight: 600;
  backdrop-filter: blur(8px);
  cursor: pointer;
  transition: all 0.22s var(--ease-out);
}
.pill:hover {
  background: rgba(255, 255, 255, 0.3);
  transform: translateY(-2px);
}

.mod {
  display: flex;
  gap: 12px;
  padding: 14px 16px;
  border-radius: var(--r);
  background: var(--surface-2);
  transition: background 0.2s ease, transform 0.24s var(--ease);
}
.mod:hover {
  background: var(--primary-soft);
  transform: translateY(-2px);
}
.mod .ic {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex: none;
  border-radius: var(--r-s);
  background: linear-gradient(135deg, var(--primary), var(--accent));
  color: var(--on-primary);
}

.dot {
  position: absolute;
  left: -31px;
  top: 4px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--primary);
  box-shadow: 0 0 0 4px color-mix(in oklch, var(--primary) 20%, transparent);
}
</style>
