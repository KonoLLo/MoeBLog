<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import {
  ArrowUpRight, BookOpen, Compass, Github, Mail, MessageCircle, Rss, Sparkles, Tv, Twitter,
} from 'lucide-vue-next'
import HeroLandscape from '@/components/HeroLandscape.vue'
import { prefs } from '@/lib/prefs'
import Avatar from '@/components/Avatar.vue'
import { api } from '@/lib/api'
import { fmtDate } from '@/lib/format'
import { parseNavMenu } from '@/lib/nav'
import { preloadRoute } from '@/router'
import {
  PROJECT_REPOSITORY, SITE_DEFAULTS, assetDisplayUrl, hasRss, linkUrl, siteCoverUrls, useSiteConfig,
} from '@/lib/siteConfig'

const cfg = useSiteConfig()
const name = computed(() => cfg.value.site_name?.trim() || SITE_DEFAULTS.siteName)
const author = computed(() => cfg.value.profile_name?.trim())
const intro = computed(() => [...new Set([
  cfg.value.profile_bio?.trim(),
  cfg.value.site_description?.trim() || cfg.value.site_slogan?.trim() || SITE_DEFAULTS.siteSlogan,
].filter(Boolean))])
const cover = computed(() => assetDisplayUrl(siteCoverUrls(cfg.value.cover_urls)[0]))
const failedCover = ref('')
const socials = computed(() => {
  const c = cfg.value
  const qq = c.social_qq?.trim() || ''
  return [
    { title: '个人 GitHub', icon: Github, href: linkUrl(c.social_github) },
    { title: '哔哩哔哩', icon: Tv, href: linkUrl(c.social_bilibili) },
    { title: 'Twitter / X', icon: Twitter, href: linkUrl(c.social_twitter) },
    { title: 'QQ', icon: MessageCircle, href: /^tencent:\/\/message\?/i.test(qq) ? qq : linkUrl(qq) },
    { title: '邮箱', icon: Mail, href: linkUrl(c.social_email) },
  ].filter(item => item.href)
})

const places = computed(() => {
  const { main, more } = parseNavMenu(cfg.value.nav_menu)
  return [...main, ...more].filter(item =>
    item.to.startsWith('/') && !/^\/(?:about\/?|blog\/?)?(?:[?#]|$)/.test(item.to))
})

interface Writing {
  stats: { posts: number; chars: number; since: number | null }
  tags: { name: string }[]
}
const tmdb = ref(false)
const logoFailed = ref(false)
const writing = ref<Writing>()
const request = new AbortController()
onMounted(async () => {
  void api<{ trendingEnabled?: boolean }>('/api/video/sites?v=4', { signal: request.signal })
    .then(data => { tmdb.value = !!data.trendingEnabled }).catch(() => {})
  try {
    writing.value = await api<Writing>('/api/blog/meta', { signal: request.signal })
  } catch {
    // 写作统计是补充信息，读取失败时仍显示个人简介和导航。
  }
})
onUnmounted(() => request.abort())
</script>

<template>
  <article class="about mx-auto max-w-5xl">
    <header class="card overflow-hidden">
      <div class="sky">
        <img v-if="cover && cover !== failedCover" :src="cover" alt="" fetchpriority="high"
          referrerpolicy="no-referrer" @error="failedCover = cover" />
        <HeroLandscape v-else :decor="prefs.decor" />
      </div>
      <div class="sheet">
        <div class="identity flex items-end justify-between gap-3">
          <div class="portrait">
            <Avatar class="size-full" />
          </div>
          <div class="actions flex flex-wrap justify-end gap-2">
            <RouterLink to="/blog/" class="action read" @mouseenter="preloadRoute('/blog/')" @focus="preloadRoute('/blog/')" @pointerdown="preloadRoute('/blog/')"><BookOpen />读文章</RouterLink>
            <a v-if="hasRss(cfg)" href="/rss.xml" class="action"><Rss />订阅 RSS</a>
          </div>
        </div>
        <div class="mt-5 flex items-center gap-2 text-sm font-semibold text-primary">
          <Sparkles class="size-4 shrink-0" />{{ author ? name : '关于本站' }}
        </div>
        <h1 class="mt-1 text-3xl font-black tracking-tight">{{ author ? '你好，我是' + author : name }}</h1>
        <p v-for="line in intro" :key="line" class="mt-2 leading-relaxed text-dim">{{ line }}</p>
        <nav v-if="socials.length" aria-label="联系博主" class="mt-4 flex flex-wrap gap-x-5 gap-y-2">
          <a v-for="s in socials" :key="s.title" :href="s.href" class="contact"
             :target="/^https?:/i.test(s.href) ? '_blank' : undefined" rel="noopener noreferrer">
            <component :is="s.icon" />{{ s.title }}
          </a>
        </nav>
        <section v-if="writing?.stats.posts" class="writing" aria-label="写作记录">
          <div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-dim">
            <span v-if="writing.stats.since">第一篇写于 <b>{{ fmtDate(writing.stats.since) }}</b></span>
            <span><b>{{ writing.stats.posts.toLocaleString() }}</b> 篇文章</span>
            <span><b>{{ writing.stats.chars.toLocaleString() }}</b> 字</span>
          </div>
          <div v-if="writing.tags.length" class="mt-3 flex flex-wrap gap-2">
            <RouterLink v-for="tag in writing.tags.slice(0, 6)" :key="tag.name"
              :to="{ path: '/blog/', query: { tag: tag.name } }" class="topic"># {{ tag.name }}</RouterLink>
          </div>
        </section>
      </div>
    </header>

    <div class="grid gap-5" :class="{ 'md:grid-cols-[1.4fr_1fr]': places.length }">
      <section v-if="places.length" class="card sheet">
        <h2 class="heading"><Compass />站内漫游</h2>
        <nav aria-label="站内漫游" class="places mt-5 grid grid-cols-3 gap-2">
          <RouterLink v-for="(place, i) in places" :key="i" :to="place.to"
            @mouseenter="preloadRoute(place.to)" @focus="preloadRoute(place.to)" @pointerdown="preloadRoute(place.to)"
            :target="place.newTab ? '_blank' : undefined" rel="noopener noreferrer">
            <component :is="place.icon" />{{ place.label }}
          </RouterLink>
        </nav>
      </section>
      <section class="card sheet project">
        <h2 class="heading"><Github />关于项目</h2>
        <p class="my-4 text-sm leading-7 text-dim">
          这座小站由 MoeBLog 驱动。前端用 Vue 和 TypeScript 编写，Hono 在 Cloudflare Workers 上提供接口，文章和评论保存在 D1。
        </p>
        <a :href="PROJECT_REPOSITORY" target="_blank" rel="noopener noreferrer" class="repo">
          <img :src="SITE_DEFAULTS.logo" alt="" width="42" height="42" />
          <span class="min-w-0"><b>KonoLLo / MoeBLog</b><small class="block text-dim">在 GitHub 查看源码</small></span>
          <ArrowUpRight class="ml-auto size-5 shrink-0" />
        </a>
        <div v-if="tmdb" class="mt-5 text-xs leading-5 text-dim">
          <a href="https://www.themoviedb.org/" target="_blank" rel="noopener noreferrer"
            class="inline-flex items-center gap-2">
            <b v-if="logoFailed">TMDB</b>
            <img v-else @error="logoFailed = true" width="76" height="12" loading="lazy" referrerpolicy="no-referrer" alt="TMDB"
              src="https://www.themoviedb.org/assets/2/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg" />
            视频周榜与剧照数据
          </a>
          <p lang="en">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
        </div>
      </section>
    </div>
  </article>
</template>

<style scoped>
.about {
  --inset: clamp(18px, 4vw, 36px);
  display: grid;
  gap: 20px;
  overflow-wrap: anywhere;
}
.sheet { padding: clamp(20px, 3vw, 28px) var(--inset); min-width: 0; }
.sky { position: relative; overflow: hidden; height: clamp(150px, 22vw, 264px); background: linear-gradient(120deg, var(--primary-soft), var(--accent-soft)); }
.sky img { width: 100%; height: 100%; object-fit: cover; object-position: 35% 47%; }
.portrait {
  width: clamp(88px, 13vw, 132px);
  aspect-ratio: 1;
  flex: none;
  padding: 6px;
  border-radius: 50%;
  background: var(--surface);
  box-shadow: var(--sh-1);
}
.identity { position: relative; margin-top: clamp(-102px, -10vw, -70px); }
.action, .contact, .heading, .places a, .repo {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.action, .contact, .places a, .repo { font-size: 14px; font-weight: 600; }
.action, .topic {
  border-radius: 999px;
  background: var(--primary-soft);
  color: var(--primary);
}
.action { padding: 10px 16px; white-space: nowrap; }
.read { background: var(--primary); color: var(--on-primary); }
.action svg, .contact svg { width: 16px; height: 16px; }
.contact { color: var(--dim); min-height: 32px; }
.writing { margin-top: 22px; padding-top: 20px; border-top: 1px dashed var(--line-2); }
.writing b { color: var(--text); font-variant-numeric: tabular-nums; }
.topic { font-size: 13px; padding: 5px 12px; }
.heading { font-size: 18px; font-weight: 750; }
.heading svg, .places svg { width: 19px; height: 19px; color: var(--primary); flex: none; }
.places a, .repo { background: var(--bg); border-radius: var(--r-s); padding: 12px; }
.places a { justify-content: center; min-height: 46px; }
.project { display: flex; flex-direction: column; }
.repo { margin-top: auto; gap: 12px; }
.repo small { font-weight: 400; margin-top: 2px; }
.action:hover, .topic:hover { box-shadow: 0 0 0 3px var(--primary-line); }
.places a:hover, .repo:hover { background: var(--primary-soft); color: var(--primary); }
.contact:hover { color: var(--primary); }
@media (max-width: 640px) {
  .identity { margin-top: -60px; }
  .action { font-size: 13px; padding: 9px 13px; }
  .places a { flex-direction: column; padding: 10px 4px; font-size: 13px; text-align: center; }
}
@media (max-width: 375px) {
  .identity { flex-wrap: wrap; }
  .actions { justify-content: flex-start; }
}
</style>
