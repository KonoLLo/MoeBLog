<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { BookOpen, Calendar, ChevronRight, Eye, Hash, MessageSquare, Pin } from 'lucide-vue-next'
import { api } from '@/lib/api'
import { fmtCount, fmtDate } from '@/lib/format'
import Pager from '@/components/Pager.vue'
import SideProfile from '@/components/SideProfile.vue'
import SideStats from '@/components/SideStats.vue'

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

async function load() {
  loading.value = true
  err.value = ''
  try {
    const r = await api<{ posts: Post[]; total: number; size: number }>('/api/blog/posts?page=' + page())
    posts.value = r.posts
    total.value = r.total
    size.value = r.size
  } catch (e) {
    err.value = e instanceof Error ? e.message : '加载失败'
    posts.value = []
  } finally {
    loading.value = false
  }
}

watch(() => route.query.page, load)
onMounted(load)
</script>

<template>
  <div class="home-grid">
    <!-- 左栏：个人卡 + 一言 + 音乐 -->
    <aside class="side side-left">
      <SideProfile />
    </aside>

    <!-- 中栏：文章流 -->
    <main class="min-w-0">
      <div v-if="loading" class="space-y-4">
        <div v-for="i in 4" :key="i" class="skel h-36 !rounded-lg"></div>
      </div>
      <div v-else-if="err" class="card empty">{{ err }}</div>
      <div v-else-if="!posts.length" class="card empty">还没有文章</div>

      <div v-else class="stagger space-y-4">
        <article v-for="p in posts" :key="p.slug" class="card post">
          <div class="min-w-0 flex-1">
            <RouterLink :to="{ path: '/blog/post', query: { slug: p.slug } }" class="block">
              <h2 class="post-title">
                <span v-if="p.pinned" class="pin"><Pin class="size-3" />置顶</span>
                {{ p.title }}
              </h2>
            </RouterLink>

            <div v-if="p.category || p.tags.length" class="mt-2.5 flex flex-wrap items-center gap-2">
              <RouterLink
                v-if="p.category"
                :to="{ path: '/blog/', query: { category: p.category } }"
                class="tag"
              >
                <BookOpen class="size-3.5" />{{ p.category }}
              </RouterLink>

              <RouterLink v-for="t in p.tags" :key="t" :to="{ path: '/blog/', query: { tag: t } }" class="tag">
                <Hash class="size-3" />{{ t }}
              </RouterLink>
            </div>

            <p v-if="p.excerpt" class="mt-2.5 line-clamp-2 text-[16px] leading-[26px] text-dim">
              {{ p.excerpt }}
            </p>

            <div class="meta">
              <span><i class="mchip"><Calendar class="size-4" /></i>{{ fmtDate(p.createdAt) }}</span>
              <i></i>
              <span><i class="mchip"><Eye class="size-4" /></i>{{ fmtCount(p.views) }}</span>
              <i></i>
              <span><i class="mchip"><MessageSquare class="size-4" /></i>{{ fmtCount(p.comments) }}</span>
            </div>
          </div>

          <RouterLink
            v-if="p.cover"
            :to="{ path: '/blog/post', query: { slug: p.slug } }"
            class="post-cover"
          >
            <img :src="p.cover" :alt="p.title" loading="lazy" referrerpolicy="no-referrer" />
            <span class="cover-mask"></span>
            <ChevronRight class="cover-arrow" />
          </RouterLink>

          <!-- 没封面时右侧留一个主题色入口块，卡片高度才和有封面的对齐 -->
          <RouterLink
            v-else
            :to="{ path: '/blog/post', query: { slug: p.slug } }"
            class="post-enter"
            aria-label="阅读全文"
          >
            <ChevronRight class="size-8" />
          </RouterLink>
        </article>
      </div>

      <Pager :page="page()" :pages="pages()" :to="pageTo" />
    </main>

    <!-- 右栏：热门文章 + 站点统计 -->
    <aside class="side side-right">
      <SideStats />
    </aside>
  </div>
</template>

<style scoped>
/* 三栏。左右两栏顶部对齐，卡片按内容自然高度 */
.home-grid {
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr) 280px;
  column-gap: 24px;
  align-items: start;
}
.side {
  position: sticky;
  top: 84px;
}

@media (max-width: 1180px) {
  .home-grid {
    grid-template-columns: 280px minmax(0, 1fr);
  }
  .side-right {
    display: none;
  }
}
@media (max-width: 820px) {
  .home-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .side-left {
    display: none;
  }
}

/* 文章卡片：左文右图。尺寸照 KLein'Blog 的 Ethereal 主题：
   内边距 28/8/24/36，封面 348×186 圆角 12，标题 30px/700 */
.post {
  display: flex;
  gap: 26px;
  padding: 28px 12px 24px 36px;
  transition: transform 0.28s var(--ease-out), box-shadow 0.28s var(--ease-out), border-color 0.2s ease;
}
.post:hover {
  transform: translateY(-3px);
  border-color: color-mix(in oklch, var(--primary) 45%, transparent);
}

.post-cover {
  flex: none;
  width: 348px;
  height: 186px;
  align-self: center;
  overflow: hidden;
  border-radius: 12px;
  background: var(--surface-3);
}
.post-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.5s var(--ease-out);
}
.post:hover .post-cover img {
  transform: scale(1.05);
}

@media (max-width: 640px) {
  .post {
    flex-direction: column;
  }
  /* 手机上封面放到最上面，文字在下面 */
  .post-cover {
    order: -1;
    width: 100%;
    aspect-ratio: 16 / 9;
  }
}

.post-title {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  padding-left: 14px;
  font-size: clamp(21px, 2.4vw, 30px);
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -0.01em;
  transition: color 0.2s ease;
}
.post-title::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  width: 4px;
  height: 1em;
  transform: translateY(-50%);
  border-radius: 99px;
  background: linear-gradient(var(--primary), var(--accent));
}
.post:hover .post-title {
  color: var(--primary);
}

.pin {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding-inline: 9px;
  border-radius: var(--r-xs);
  background: linear-gradient(120deg, var(--primary), var(--accent));
  color: #fff;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0;
}

/* 分类和标签统一做成浅蓝胶囊，和置顶徽标同一套圆角与高度节奏 */
.tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 25px;
  padding-inline: 9px;
  border-radius: var(--r-xs);
  background: var(--primary-soft);
  color: var(--primary-deep);
  font-size: 12.5px;
  font-weight: 700;
  transition:
    background var(--dur) var(--ease-out),
    color var(--dur) var(--ease-out),
    transform var(--dur) var(--ease-out);
}
.tag:hover {
  background: var(--primary);
  color: var(--on-primary);
  transform: translateY(-1px);
}

/* 元信息：图标 + 数字，竖线分隔 */
.meta {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 14px;
  font-size: 12.5px;
  color: var(--faint);
}
.meta i:not(.mchip) {
  width: 1px;
  height: 12px;
  background: var(--line-2);
}
/* 统计项的图标垫一层圆角浅底，和 Ethereal 的 post-card-stats 一致 */
.mchip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: var(--r-xs);
  background: color-mix(in oklch, var(--text) 6%, transparent);
}
.meta span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.post-enter {
  flex: none;
  align-self: center;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 108px;
  border-radius: 12px;
  background: var(--primary-soft);
  color: var(--primary);
  transition: background 0.2s ease, transform 0.15s ease;
}
.post-enter:hover {
  background: color-mix(in oklch, var(--primary) 18%, transparent);
}
.post-enter:active {
  transform: scale(0.95);
}

.post-cover {
  position: relative;
}
.cover-mask {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0);
  transition: background 0.25s ease;
}
.post:hover .cover-mask {
  background: rgba(0, 0, 0, 0.3);
}
.cover-arrow {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 2rem;
  height: 2rem;
  color: #fff;
  opacity: 0;
  transform: translate(-50%, -50%) scale(0.5);
  transition: opacity 0.25s ease, transform 0.25s var(--ease-out);
}
.post:hover .cover-arrow {
  opacity: 1;
  transform: translate(-50%, -50%) scale(1);
}

@media (max-width: 640px) {
  .post-enter {
    display: none;
  }
}
</style>
