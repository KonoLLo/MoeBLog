<script setup lang="ts">
import { preloadRoute } from '@/router'
import { computed } from 'vue'
import { homeCardStyle } from '@shared/appearance'
import { useSiteConfig } from '@/lib/siteConfig'
import HomeCardArt from '@/features/blog/HomeCardArt.vue'
import { useRoute } from 'vue-router'
import { Calendar, Eye, Hash, MessageSquare, Pin } from 'lucide-vue-next'
import { usePostList } from '@/features/blog/usePostList'
import PostCover from '@/features/blog/PostCover.vue'
import { fmtCount, fmtDate } from '@/lib/format'
import { blogPage } from '@/lib/pageJump'
import Pager from '@/components/Pager.vue'
import SideProfile from '@/components/SideProfile.vue'

const route = useRoute()
const config = useSiteConfig()
const finish = computed(() => homeCardStyle(config.value.home_card_style))
const page = computed(() => blogPage(route.query.page))
const { posts, pages, loading, err } = usePostList(() =>
  route.name === 'home' ? '/api/blog/posts?page=' + page.value : '',
)
const pageTo = (p: number) => ({ path: '/', query: p > 1 ? { page: String(p) } : {} })
// 只绘制已加载的封面，不重复请求原图，也不读取跨域像素。
function paintCover(target: EventTarget | null) {
  if (finish.value !== 'glow' || !(target instanceof Element)) return
  const entry = target.closest('.entry')
  const image = entry?.querySelector('.e-cover img')
  const canvas = entry?.querySelector('canvas')
  if (canvas && image instanceof HTMLImageElement && image.complete && image.naturalWidth) {
    canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height)
  }
}
</script>

<template>
  <div class="home" :data-finish="finish">
    <!-- 左：个人侧栏（资料 + 一言 + 音乐） -->
    <aside class="side">
      <SideProfile />
    </aside>

    <!-- 右：文章主内容 -->
    <main class="min-w-0">
      <section class="card stream">
        <div v-if="loading" class="space-y-3 p-6">
          <div v-for="i in 4" :key="i" class="skel h-32"></div>
        </div>
        <div v-else-if="err" class="empty">{{ err }}</div>
        <div v-else-if="!posts.length" class="empty">还没有文章</div>

        <template v-else>
          <RouterLink
            v-for="(p, index) in posts"
            :key="p.slug"
            :to="{ path: '/blog/post', query: { slug: p.slug } }"
            @mouseenter="preloadRoute('/blog/post')"
            @focus="preloadRoute('/blog/post')"
            @pointerdown="preloadRoute('/blog/post')"
            class="entry card"
          >
            <HomeCardArt v-if="finish === 'journal' || finish === 'landscape'" :theme="finish" />
            <canvas v-if="finish === 'glow' && p.cover" @vue:mounted="paintCover($event.el)"
              class="cover-wash" width="144" height="90" aria-hidden="true" />
            <div class="e-text">
              <div class="e-top">
                <span v-if="p.pinned" class="pin"><Pin class="size-3" />置顶</span>
                <span v-if="p.category" class="cat">{{ p.category }}</span>
                <span class="date"><Calendar class="size-3.5" />{{ fmtDate(p.createdAt) }}</span>
              </div>

              <h2 class="e-title">{{ p.title }}</h2>

              <p v-if="p.excerpt" class="e-desc">{{ p.excerpt }}</p>

              <div class="e-meta">
                <span><Eye class="size-3.5" />{{ fmtCount(p.views) }}</span>
                <span><MessageSquare class="size-3.5" />{{ fmtCount(p.comments) }}</span>
                <span v-for="t in p.tags.slice(0, 3)" :key="t" class="tag"><Hash class="size-3" />{{ t }}</span>
              </div>
            </div>

            <!-- 无封面时让文字用满整行 -->
            <span v-if="p.cover" class="e-cover">
              <PostCover :src="p.cover" :alt="p.title" :first="index === 0"
                @load="paintCover($event.target)" />
            </span>
          </RouterLink>
        </template>
      </section>

      <Pager :page="page" :pages="pages" :to="pageTo" />
    </main>
  </div>
</template>

<style scoped>
/* 左栏 260–310px，间距 24–32px，右栏吃掉剩余空间 */
.home {
  display: grid;
  grid-template-columns: 296px minmax(0, 1fr);
  column-gap: 28px;
  align-items: start;
}
/* 侧栏不做成滚动容器、也不吸顶。
   参考站的 #sidebar 就是一列普通内容跟着页面一起滚，所以它压根没有
   「侧栏滚动条」这个东西。我们原来是 sticky + max-height 把音乐卡裁掉，
   再补一根悬浮条当线索——两层补丁都不如把容器本身去掉。 */

@media (max-width: 1180px) {
  .home {
    grid-template-columns: 256px minmax(0, 1fr);
    column-gap: 24px;
  }
}
@media (max-width: 820px) {
  .home {
    grid-template-columns: minmax(0, 1fr);
    row-gap: 20px;
  }
  .side {
    /* 手机上文章排第一屏，侧栏挪到文章流后面。
       参考站就是这么做的：它 DOM 里 main 在 sidebar 之前，
       桌面再用 col-start/row-start 把侧栏拉回左列。
       我们 DOM 顺序是侧栏在前，所以这里用 order 换。 */
    order: 2;
  }
  .home > main {
    order: 1;
  }
}

/* 原版在手机上共用一个容器。 */
.stream { overflow: hidden; }
.entry {
  display: flex;
  align-items: center;
  gap: 22px;
  padding: 20px 24px;
  border-top: 1px solid var(--color-border);
  transition: background var(--dur-normal) var(--ease-out);
}
[data-finish="classic"] .entry:first-child {
  border-top: 0;
}
.entry:hover .e-title { text-decoration: underline var(--pencil) 3px; text-underline-offset: 4px; }

.e-text {
  min-width: 0;
  flex: 1;
}
.e-top {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12.5px;
  color: var(--color-text-subtle);
}
.date {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.pin {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-weight: 700;
  color: var(--color-primary);
}
.cat {
  font-weight: 600;
  color: var(--color-primary);
}

.e-title {
  margin-top: 6px;
  font-size: var(--type-title);
  font-weight: 650;
  line-height: 1.4;
  letter-spacing: -0.01em;
  transition: color var(--dur-fast) var(--ease-out);
}
.entry:hover .e-title {
  color: var(--color-primary);
}

.e-desc {
  -webkit-line-clamp: 2;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  overflow: hidden;
  margin-top: 6px;
  font-size: var(--type-callout);
  line-height: 1.6;
  color: var(--color-text-muted);
}

.e-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  margin-top: 10px;
  font-size: 12.5px;
  color: var(--color-text-subtle);
}
.e-meta span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.tag {
  color: var(--color-text-muted);
}

.e-cover {
  flex: none;
  width: 224px;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: var(--radius-image);
  background: var(--color-surface-strong);
}
.e-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform var(--dur-slow, 500ms) var(--ease-out);
}
:where(.home:not([data-finish="journal"])) .entry:hover .e-cover img {
  transform: scale(1.04);
}

@media (min-width: 821px) {
  .stream.card:has(.entry) {
    display: grid;
    gap: 14px;
    overflow: visible;
    background: none;
    border: none;
    box-shadow: none;
    backdrop-filter: none;
  }
  .entry {
    padding: 12px;
    gap: 18px;
    border-top: 1px solid var(--line);
  }
  .e-cover {
    order: -1;
    width: clamp(170px, 30%, 270px);
    aspect-ratio: 1.6;
    border-radius: 11px;
  }
  .e-text { padding: 4px 8px 4px 0; }
  .pin {
    padding: 2px 6px;
    color: var(--warn);
    background: var(--warn-soft);
    border-radius: 6px;
  }
}
@media (max-width: 820px) {
  [data-finish="classic"] .stream .entry.card {
    background: none;
    border-width: 0;
    border-radius: 0;
    box-shadow: none;
    backdrop-filter: none;
  }
  [data-finish="classic"] .stream .entry + .entry.card { border-top-width: 1px; }
}
@media (max-width: 640px) {
  .entry {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
    padding: 18px 16px;
  }
  /* 手机上封面放回文字上方 */
  .e-cover {
    order: -1;
    width: 100%;
  }
}
</style>

<style scoped src="../features/blog/homeCards.css"></style>
