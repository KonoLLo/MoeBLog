<script setup lang="ts">
import { imageVariantSrcset, fallbackImageVariant } from '@/lib/siteConfig'

import { preloadRoute } from '@/router'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { RequestScope } from '@/lib/abort'
import { Calendar, Eye, Hash, MessageSquare, Pin } from 'lucide-vue-next'
import { api } from '@/lib/api'
import { fmtCount, fmtDate } from '@/lib/format'
import Pager from '@/components/Pager.vue'
import SideProfile from '@/components/SideProfile.vue'

interface Post {
  slug: string
  title: string
  excerpt: string
  category: string | null
  tags: string[]
  pinned: boolean
  views: number
  comments: number
  cover: string | null
  createdAt: number
}

const route = useRoute()

const posts = ref<Post[]>([])
const total = ref(0)
const size = ref(10)
const loading = ref(true)
const err = ref('')

const page = () => Math.max(1, Number(route.query.page || 1))
const pages = () => Math.ceil(total.value / size.value)
const pageTo = (p: number) => ({ path: '/', query: p > 1 ? { page: String(p) } : {} })

const loadScope = new RequestScope()

async function load() {
  const signal = loadScope.next()
  loading.value = true
  err.value = ''
  try {
    const r = await api<{ posts: Post[]; total: number; size: number }>('/api/blog/posts?page=' + page(), { signal })
    if (signal.aborted) return
    posts.value = r.posts
    total.value = r.total
    size.value = r.size
  } catch (e) {
    if (signal.aborted) return
    err.value = e instanceof Error ? e.message : '加载失败'
    posts.value = []
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

watch(() => route.query.page, load)
onMounted(load)
onBeforeUnmount(() => loadScope.abort())
</script>

<template>
  <div class="home">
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
            class="entry"
          >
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

            <!-- 封面：有就右图，没有就不占位（不用大色块顶替） -->
            <span v-if="p.cover" class="e-cover">
              <img
                :src="p.cover"
                :srcset="imageVariantSrcset(p.cover)"
                sizes="(max-width: 640px) 90vw, 224px"
                @error="fallbackImageVariant"
                :alt="p.title"
                :loading="index === 0 ? 'eager' : 'lazy'"
                decoding="async"
                :fetchpriority="index === 0 ? 'auto' : 'low'"
                referrerpolicy="no-referrer"
              />
            </span>
          </RouterLink>
        </template>
      </section>

      <Pager :page="page()" :pages="pages()" :to="pageTo" />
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

/* ---- 文章流：一条条出版物条目，不是一排大卡片 ---- */
.stream {
  overflow: hidden;
}
.entry {
  display: flex;
  align-items: center;
  gap: 22px;
  padding: 20px 24px;
  border-top: 1px solid var(--color-border);
  transition: background var(--dur-normal) var(--ease-out);
}
.entry:first-child {
  border-top: 0;
}
.entry:hover {
  background: var(--color-surface-muted);
}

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
.entry:hover .e-cover img {
  transform: scale(1.04);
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
