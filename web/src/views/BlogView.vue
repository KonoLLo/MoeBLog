<script setup lang="ts">
import { imageVariantSrcset, fallbackImageVariant } from '@/lib/siteConfig'

import { preloadRoute } from '@/router'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { RequestScope } from '@/lib/abort'
import { Calendar, Eye, Hash, LayoutGrid, MessageSquare, Pin, Rows3, Search, X } from 'lucide-vue-next'
import { api } from '@/lib/api'
import { fmtCount, fmtDate } from '@/lib/format'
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
  cover: string | null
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
const hasFilter = computed(() => !!(filter.value.q || filter.value.category || filter.value.tag))

const heading = computed(() => {
  const f = filter.value
  if (f.q) return `搜索：${f.q}`
  if (f.category) return f.category
  if (f.tag) return `# ${f.tag}`
  return '文章'
})

/** 分类/标签切换时保留搜索词，翻页时保留全部条件 */
function to(extra: Partial<Record<string, string>> = {}) {
  const f = filter.value
  const query: Record<string, string> = {}
  const qv = extra.q ?? f.q
  const cv = extra.category ?? f.category
  const tv = extra.tag ?? f.tag
  if (qv) query.q = qv
  if (cv) query.category = cv
  if (tv) query.tag = tv
  if (extra.tag || extra.category) delete query.q
  const p = Number(extra.page || 1)
  if (p > 1) query.page = String(p)
  return { path: '/blog/', query }
}

function pageTo(p: number) {
  return to({ page: String(p) })
}

function search() {
  const text = q.value.trim()
  router.push(to({ q: text, category: '', tag: '', page: '1' }))
}

function clearFilter() {
  q.value = ''
  router.push({ path: '/blog/' })
}

const loadScope = new RequestScope()
const metaScope = new RequestScope()

async function load() {
  const signal = loadScope.next()
  loading.value = true
  err.value = ''
  const f = filter.value
  try {
    if (f.q) {
      const r = await api<{ posts: Post[] }>('/api/blog/search?q=' + encodeURIComponent(f.q), { signal })
      if (signal.aborted) return
      posts.value = r.posts
      total.value = r.posts.length
      size.value = Math.max(1, r.posts.length)
    } else {
      const r = await api<{ posts: Post[]; total: number; size: number }>(
        '/api/blog/posts?page=' + f.page + (f.category ? '&category=' + encodeURIComponent(f.category) : '') + (f.tag ? '&tag=' + encodeURIComponent(f.tag) : ''),
        { signal },
      )
      if (signal.aborted) return
      posts.value = r.posts
      total.value = r.total
      size.value = r.size
    }

  } catch (e) {
    if (signal.aborted) return
    err.value = e instanceof Error ? e.message : '加载失败'
    posts.value = []
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

async function loadMeta() {
  const signal = metaScope.next()
  try {
    meta.value = await api<Meta>('/api/blog/meta', { signal })
  } catch {
    /* 筛选项读不到不影响列表 */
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
onBeforeUnmount(() => {
  loadScope.abort()
  metaScope.abort()
})
</script>

<template>
  <div class="blog">
    <!-- 1. 页面标题与说明 -->
    <header class="head">
      <div>
        <h1>{{ heading }}</h1>
        <p class="sub">
          {{ hasFilter ? '已按条件筛选' : '按分类或标签筛选，点标题进入全文' }}
          <span class="num">· 共 {{ total }} 篇</span>
        </p>
      </div>
      <button v-if="hasFilter" class="chip" title="清除全部筛选" @click="clearFilter">
        <X class="size-3" />清除筛选
      </button>
    </header>

    <!-- 2. 搜索 -->
    <form class="search" @submit.prevent="search">
      <Search class="size-4 icon" />
      <input v-model="q" class="inp !pl-9" placeholder="搜索文章标题或正文…" maxlength="60" />
      <button class="btn" type="submit">搜索</button>
    </form>

    <!-- 3. 分类与标签筛选 + 4. 布局切换 -->
    <section class="filters card">
      <div v-if="meta.categories.length" class="f-row">
        <span class="f-label">分类</span>
        <RouterLink :to="to({ category: '', page: '1' })" class="f-item" :class="{ on: !filter.category }">
          全部
        </RouterLink>
        <RouterLink
          v-for="c in meta.categories"
          :key="c.category"
          :to="to({ category: c.category, page: '1' })"
          class="f-item"
          :class="{ on: filter.category === c.category }"
        >
          {{ c.category }}
          <i class="num">{{ c.n }}</i>
        </RouterLink>
      </div>

      <div v-if="meta.tags.length" class="f-row">
        <span class="f-label">标签</span>
        <RouterLink :to="to({ tag: '', page: '1' })" class="f-item" :class="{ on: !filter.tag }">全部</RouterLink>
        <RouterLink
          v-for="t in meta.tags.slice(0, 24)"
          :key="t.name"
          :to="to({ tag: t.name, page: '1' })"
          class="f-item"
          :class="{ on: filter.tag === t.name }"
        >
          # {{ t.name }}
        </RouterLink>
      </div>

      <div class="f-row tools">
        <span class="f-label">布局</span>
        <button class="lay" :class="{ on: prefs.layout === 'list' }" title="列表" @click="prefs.layout = 'list'">
          <Rows3 class="size-4" />列表
        </button>
        <button class="lay" :class="{ on: prefs.layout === 'grid' }" title="网格" @click="prefs.layout = 'grid'">
          <LayoutGrid class="size-4" />网格
        </button>
      </div>
    </section>

    <!-- 5. 文章列表 -->
    <div v-if="loading" class="grid gap-4" :class="prefs.layout === 'grid' ? 'sm:grid-cols-2 lg:grid-cols-3' : ''">
      <div v-for="i in 6" :key="i" class="skel" :class="prefs.layout === 'grid' ? 'h-56' : 'h-28'"></div>
    </div>

    <div v-else-if="err" class="card empty">{{ err }}</div>

    <div v-else-if="!posts.length" class="card empty">
      {{ filter.q ? '没有找到相关内容' : '还没有文章' }}
    </div>

    <!-- 列表布局：标题、摘要、日期优先，不放封面 -->
    <section v-else-if="prefs.layout === 'list'" class="card list stagger">
      <RouterLink
        v-for="p in posts"
        :key="p.slug"
        :to="{ path: '/blog/post', query: { slug: p.slug } }"
        @mouseenter="preloadRoute('/blog/post')"
        @focus="preloadRoute('/blog/post')"
        @pointerdown="preloadRoute('/blog/post')"
        class="row"
      >
        <div class="r-top">
          <span v-if="p.pinned" class="pin"><Pin class="size-3" />置顶</span>
          <span v-if="p.category" class="cat">{{ p.category }}</span>
          <span class="date"><Calendar class="size-3.5" />{{ fmtDate(p.createdAt) }}</span>
          <span class="ml-auto inline-flex items-center gap-3">
            <span class="inline-flex items-center gap-1"><Eye class="size-3.5" />{{ fmtCount(p.views) }}</span>
            <span class="inline-flex items-center gap-1"><MessageSquare class="size-3.5" />{{ fmtCount(p.comments) }}</span>
          </span>
        </div>
        <h2 class="r-title">{{ p.title }}</h2>
        <p v-if="p.excerpt" class="r-desc">{{ p.excerpt }}</p>
        <div v-if="p.tags.length" class="r-tags">
          <span v-for="t in p.tags.slice(0, 4)" :key="t"><Hash class="size-3" />{{ t }}</span>
        </div>
      </RouterLink>
    </section>

    <!-- 网格布局：封面优先 -->
    <section v-else class="stagger grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <RouterLink
        v-for="p in posts"
        :key="p.slug"
        :to="{ path: '/blog/post', query: { slug: p.slug } }"
        @mouseenter="preloadRoute('/blog/post')"
        @focus="preloadRoute('/blog/post')"
        @pointerdown="preloadRoute('/blog/post')"
        class="card cell"
      >
        <span v-if="p.cover" class="c-cover">
          <img :src="p.cover" :srcset="imageVariantSrcset(p.cover)" sizes="(max-width: 640px) 90vw, (max-width: 1000px) 45vw, 360px" @error="fallbackImageVariant" :alt="p.title" loading="lazy" referrerpolicy="no-referrer" />
        </span>
        <span v-else class="c-cover c-none"><Calendar class="size-6" /></span>

        <span class="c-body">
          <span class="c-top">
            <span v-if="p.pinned" class="pin"><Pin class="size-3" />置顶</span>
            <span v-if="p.category" class="cat">{{ p.category }}</span>
            <span class="date">{{ fmtDate(p.createdAt) }}</span>
          </span>
          <b class="c-title">{{ p.title }}</b>
          <span class="c-meta">
            <span><Eye class="size-3.5" />{{ fmtCount(p.views) }}</span>
            <span><MessageSquare class="size-3.5" />{{ fmtCount(p.comments) }}</span>
          </span>
        </span>
      </RouterLink>
    </section>

    <!-- 6. 分页 -->
    <Pager v-if="!filter.q" :page="filter.page" :pages="pages" :to="pageTo" />
  </div>
</template>

<style scoped>
/* 跟主内容容器同宽，左右边界和导航条对齐 */
.blog {
  width: 100%;
}

.head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}
.head h1 {
  font-size: var(--type-large-title);
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: -0.025em;
}
.sub {
  margin-top: 4px;
  font-size: var(--type-callout);
  color: var(--color-text-muted);
}

.search {
  position: relative;
  display: flex;
  gap: 8px;
  margin-bottom: 14px;
}
.search .icon {
  position: absolute;
  left: 12px;
  top: 50%;
  margin-top: -8px;
  color: var(--color-text-subtle);
}

/* ---- 筛选：选中浅主色底，未选中透明，靠低对比分隔线分组 ---- */
.filters {
  margin-bottom: 18px;
  padding: 6px 16px;
}
.f-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding-block: 8px;
}
.f-row + .f-row {
  border-top: 1px solid var(--color-border);
}
.f-label {
  width: 40px;
  flex: none;
  font-size: 12px;
  font-weight: 700;
  color: var(--color-text-subtle);
}
.f-item,
.lay {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 36px;
  padding-inline: 10px;
  border-radius: var(--radius-tag);
  background: transparent;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-muted);
  transition:
    background var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}
.f-item i {
  font-style: normal;
  font-size: 11.5px;
  color: var(--color-text-subtle);
}
.f-item:hover,
.lay:hover {
  background: var(--color-surface-muted);
  color: var(--color-text);
}
.f-item.on,
.lay.on {
  background: var(--color-primary-soft);
  color: var(--color-primary);
}
.tools {
  justify-content: flex-start;
}

/* ---- 列表布局 ---- */
.list {
  overflow: hidden;
}
.row {
  display: block;
  padding: 18px 24px;
  border-top: 1px solid var(--color-border);
  transition: background var(--dur-normal) var(--ease-out);
}
.row:first-child {
  border-top: 0;
}
.row:hover {
  background: var(--color-surface-muted);
}
.r-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  font-size: 12.5px;
  color: var(--color-text-subtle);
}
.date,
.r-top span {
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
.r-title {
  margin-top: 6px;
  font-size: 19px;
  font-weight: 700;
  line-height: 1.45;
  transition: color var(--dur-fast) var(--ease-out);
}
.row:hover .r-title {
  color: var(--color-primary);
}
.r-desc {
  -webkit-line-clamp: 2;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  overflow: hidden;
  margin-top: 6px;
  font-size: 14px;
  line-height: 1.7;
  color: var(--color-text-muted);
}
.r-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 10px;
  font-size: 12.5px;
  color: var(--color-text-subtle);
}
.r-tags span {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

/* ---- 网格布局 ---- */
.cell {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  transition: border-color var(--dur-normal) var(--ease-out), box-shadow var(--dur-normal) var(--ease-out);
}
.cell:hover {
  border-color: var(--primary-line);
  box-shadow: var(--shadow-panel-hover);
}
.c-cover {
  display: block;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: var(--color-surface-strong);
}
.c-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform var(--dur-preview) var(--ease-out);
}
.cell:hover .c-cover img {
  transform: scale(1.04);
}
.c-none {
  display: grid;
  place-items: center;
  color: var(--color-text-subtle);
}
.c-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 6px;
  padding: 14px 16px 16px;
}
.c-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--color-text-subtle);
}
.c-title {
  -webkit-line-clamp: 2;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.45;
  transition: color var(--dur-fast) var(--ease-out);
}
.cell:hover .c-title {
  color: var(--color-primary);
}
.c-meta {
  display: flex;
  gap: 12px;
  margin-top: auto;
  padding-top: 6px;
  font-size: 12px;
  color: var(--color-text-subtle);
}
.c-meta span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

@media (max-width: 640px) {
  .row {
    padding: 16px;
  }
  .f-label {
    width: 100%;
  }
}
</style>
