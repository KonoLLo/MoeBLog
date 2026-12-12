<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Calendar, Eye, LayoutGrid, MessageSquare, Pin, Rows3, Search, X } from 'lucide-vue-next'
import { api } from '@/lib/api'
import { fmtAgo, fmtCount } from '@/lib/format'
import { prefs } from '@/lib/prefs'
import Pager from '@/components/Pager.vue'

interface Post {
  slug: string
  title: string
  excerpt: string
  category: string | null
  tags: string[]
  pinned: boolean
  views: number
  comments: number
  createdAt: number
}
interface Meta {
  categories: { category: string; n: number }[]
  tags: { name: string }[]
}

const route = useRoute()
const router = useRouter()

const posts = ref<Post[]>([])
const total = ref(0)
const size = ref(10)
const meta = ref<Meta>({ categories: [], tags: [] })
const loading = ref(true)
const err = ref('')
const q = ref(String(route.query.q || ''))

const filter = computed(() => ({
  q: String(route.query.q || ''),
  category: String(route.query.category || ''),
  tag: String(route.query.tag || ''),
  page: Math.max(1, Number(route.query.page || 1)),
}))

const pages = computed(() => Math.ceil(total.value / size.value))

const heading = computed(() => {
  const f = filter.value
  if (f.q) return `搜索：${f.q}`
  if (f.category) return `分类：${f.category}`
  if (f.tag) return `标签：${f.tag}`
  return '文章'
})

const hasFilter = computed(() => !!(filter.value.q || filter.value.category || filter.value.tag))

function pageTo(p: number) {
  const f = filter.value
  const query: Record<string, string> = {}
  if (f.q) query.q = f.q
  if (f.category) query.category = f.category
  if (f.page > 1 || p > 1) query.page = String(p)
  return { path: '/blog/', query }
}

function search() {
  const text = q.value.trim()
  router.push({ path: '/blog/', query: text ? { q: text } : {} })
}

function clearFilter() {
  q.value = ''
  router.push({ path: '/blog/' })
}

async function load() {
  loading.value = true
  err.value = ''
  const f = filter.value
  try {
    if (f.q) {
      const r = await api<{ posts: Post[] }>('/api/blog/search?q=' + encodeURIComponent(f.q))
      posts.value = r.posts
      total.value = r.posts.length
      size.value = Math.max(1, r.posts.length)
    } else {
      const r = await api<{ posts: Post[]; total: number; size: number }>(
        '/api/blog/posts?page=' + f.page + (f.category ? '&category=' + encodeURIComponent(f.category) : ''),
      )
      posts.value = r.posts
      total.value = r.total
      size.value = r.size
    }
    // 标签筛选接口不支持，前端过一遍
    if (f.tag) posts.value = posts.value.filter((p) => p.tags.includes(f.tag))
  } catch (e) {
    err.value = e instanceof Error ? e.message : '加载失败'
    posts.value = []
  } finally {
    loading.value = false
  }
}

async function loadMeta() {
  try {
    meta.value = await api<Meta>('/api/blog/meta')
  } catch {
    /* 侧栏失败不影响列表 */
  }
}

watch(
  () => route.fullPath,
  () => {
    q.value = String(route.query.q || '')
    load()
  },
  { immediate: true },
)

loadMeta()
</script>

<template>
  <div class="grid grid-cols-1 gap-6 lg:grid-cols-12">
    <!-- 文章列表 -->
    <div class="space-y-4 lg:col-span-8">
      <div class="card p-5">
        <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <h1 class="text-[20px] font-extrabold">{{ heading }}</h1>
            <span class="chip">{{ filter.q || filter.tag ? posts.length : total }} 篇</span>
            <button v-if="hasFilter" class="chip" title="清除筛选" @click="clearFilter">
              <X class="size-3" />清除
            </button>
          </div>

          <div class="flex items-center gap-1">
            <button
              class="ico !size-9"
              :class="{ 'text-primary bg-primary-soft': prefs.layout === 'grid' }"
              title="网格"
              @click="prefs.layout = 'grid'"
            >
              <LayoutGrid class="size-4" />
            </button>
            <button
              class="ico !size-9"
              :class="{ 'text-primary bg-primary-soft': prefs.layout === 'list' }"
              title="列表"
              @click="prefs.layout = 'list'"
            >
              <Rows3 class="size-4" />
            </button>
          </div>
        </div>

        <form class="flex gap-2" @submit.prevent="search">
          <input v-model="q" class="inp" placeholder="搜索文章…" maxlength="60" />
          <button class="btn" type="submit"><Search class="size-4" />搜索</button>
        </form>
      </div>

      <!-- 骨架 -->
      <div v-if="loading" class="grid gap-4" :class="prefs.layout === 'grid' ? 'sm:grid-cols-2' : ''">
        <div v-for="i in 6" :key="i" class="skel h-36"></div>
      </div>

      <div v-else-if="err" class="card empty">{{ err }}</div>

      <div v-else-if="!posts.length" class="card empty">
        {{ filter.q ? '没有找到相关内容' : '还没有文章' }}
      </div>

      <div
        v-else
        class="stagger grid gap-4"
        :class="prefs.layout === 'grid' ? 'sm:grid-cols-2' : 'grid-cols-1'"
      >
        <RouterLink
          v-for="p in posts"
          :key="p.slug"
          :to="{ path: '/blog/post', query: { slug: p.slug } }"
          class="post-card group"
        >
          <div class="mb-2 flex items-center gap-2 text-[12px] text-faint">
            <span v-if="p.pinned" class="inline-flex items-center gap-1 font-bold text-primary">
              <Pin class="size-3" />置顶
            </span>
            <span v-if="p.category" class="font-semibold text-primary">{{ p.category }}</span>
            <span v-if="p.category">·</span>
            <span class="inline-flex items-center gap-1"><Calendar class="size-3" />{{ fmtAgo(p.createdAt) }}</span>
            <span class="ml-auto inline-flex items-center gap-3"><span class="inline-flex items-center gap-1"><Eye class="size-3" />{{ fmtCount(p.views) }}</span><span class="inline-flex items-center gap-1"><MessageSquare class="size-3" />{{ fmtCount(p.comments) }}</span></span>
          </div>

          <h2 class="line-clamp-2 text-[17px] font-extrabold leading-snug transition-colors group-hover:text-primary">
            {{ p.title }}
          </h2>

          <p v-if="p.excerpt" class="mt-2 line-clamp-3 text-[13.5px] leading-relaxed text-dim">
            {{ p.excerpt }}
          </p>

          <div v-if="p.tags.length" class="mt-3 flex flex-wrap gap-1.5">
            <span v-for="t in p.tags.slice(0, 4)" :key="t" class="tag"># {{ t }}</span>
          </div>
        </RouterLink>
      </div>

      <Pager v-if="!filter.q && !filter.tag" :page="filter.page" :pages="pages" :to="pageTo" />
    </div>

    <!-- 侧栏 -->
    <aside class="space-y-4 lg:col-span-4 lg:sticky lg:top-20 lg:self-start">
      <section class="card p-5">
        <h2 class="h-sec mb-3">分类</h2>
        <div class="space-y-1">
          <RouterLink
            to="/blog/"
            class="flex items-center justify-between rounded-[var(--r-s)] px-3 py-2 text-[14px] font-semibold transition-colors hover:bg-primary-soft"
            :class="!filter.category ? 'bg-primary-soft text-primary-deep' : 'text-dim'"
          >
            <span>全部文章</span>
            <span class="text-[12px] text-faint">{{ total }}</span>
          </RouterLink>
          <RouterLink
            v-for="c in meta.categories"
            :key="c.category"
            :to="{ path: '/blog/', query: { category: c.category } }"
            class="flex items-center justify-between rounded-[var(--r-s)] px-3 py-2 text-[14px] font-semibold transition-colors hover:bg-primary-soft"
            :class="filter.category === c.category ? 'bg-primary-soft text-primary-deep' : 'text-dim'"
          >
            <span>{{ c.category }}</span>
            <span class="text-[12px] text-faint">{{ c.n }}</span>
          </RouterLink>
        </div>
      </section>

      <section v-if="meta.tags.length" class="card p-5">
        <h2 class="h-sec mb-3">标签</h2>
        <div class="flex flex-wrap gap-1.5">
          <RouterLink
            v-for="t in meta.tags.slice(0, 30)"
            :key="t.name"
            :to="{ path: '/blog/', query: { tag: t.name } }"
            class="chip"
            :class="{ on: filter.tag === t.name }"
          >
            # {{ t.name }}
          </RouterLink>
        </div>
      </section>
    </aside>
  </div>
</template>

<style scoped>
.post-card {
  display: block;
  padding: 18px 20px;
  border-radius: var(--r-l);
  border: 1px solid var(--line);
  background: color-mix(in oklch, var(--surface) 86%, transparent);
  box-shadow: var(--sh-1);
  transition: transform 0.28s var(--ease-out), box-shadow 0.28s var(--ease-out), border-color 0.2s ease;
}
.post-card:hover {
  transform: translateY(-3px);
  border-color: var(--primary-line);
  box-shadow: var(--sh-2);
}

.tag {
  display: inline-flex;
  align-items: center;
  height: 23px;
  padding-inline: 9px;
  border-radius: var(--r-s);
  background: var(--surface-2);
  color: var(--dim);
  font-size: 12px;
  font-weight: 600;
  transition: background 0.2s ease, color 0.2s ease;
}
.post-card:hover .tag {
  background: var(--primary-soft);
  color: var(--primary-deep);
}
</style>
