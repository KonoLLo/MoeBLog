<script setup lang="ts">
import { preloadRoute } from '@/router'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { CalendarDays, FileText, Folder, Hash, History, PenTool } from 'lucide-vue-next'
import { api } from '@/lib/api'
import { RequestScope } from '@/lib/abort'
import { fmtAgo, fmtCount } from '@/lib/format'

interface Post {
  slug: string
  title: string
  views: number
}
interface Meta {
  hot?: Post[]
  categories: { category: string; n: number }[]
  tags: { name: string }[]
  stats: { posts: number; chars: number; lastActive: number | null; since: number | null }
}

const hot = ref<Post[]>([])
const meta = ref<Meta>({
  categories: [],
  tags: [],
  stats: { posts: 0, chars: 0, lastActive: null, since: null },
})

/** 中文字数按万显示 */
const chars = computed(() => {
  const n = meta.value.stats.chars
  return n < 10000 ? String(n) : (n / 10000).toFixed(1).replace(/\.0$/, '') + '万'
})

const lastActive = computed(() =>
  meta.value.stats.lastActive ? fmtAgo(meta.value.stats.lastActive) : '—',
)

const runningDays = computed(() => {
  const since = meta.value.stats.since
  if (!since) return 0
  return Math.max(1, Math.floor((Date.now() / 1000 - since) / 86400))
})

const statsScope = new RequestScope()
onMounted(async () => {
  const signal = statsScope.next()
  try {
    const m = await api<Meta>('/api/blog/meta', { signal })
    if (signal.aborted) return
    meta.value = m
    hot.value = m.hot ?? []
  } catch {
    /* 侧栏失败不影响正文 */
  }
})
onBeforeUnmount(() => statsScope.abort())
</script>

<template>
  <div class="flex flex-col gap-5">
    <section class="card p-5">
      <h2 class="h-sec mb-3">热门文章</h2>
      <div v-if="hot.length" class="space-y-1">
        <RouterLink
          v-for="(p, i) in hot"
          :key="p.slug"
          :to="{ path: '/blog/post', query: { slug: p.slug } }"
          @mouseenter="preloadRoute('/blog/post')"
          @focus="preloadRoute('/blog/post')"
          @pointerdown="preloadRoute('/blog/post')"
          class="hot"
        >
          <span class="num" :class="{ top: i < 3 }">{{ i + 1 }}</span>
          <span class="line-clamp-1 flex-1 text-[13.5px] font-semibold">{{ p.title }}</span>
          <span class="shrink-0 text-[12px] text-faint">{{ fmtCount(p.views) }}</span>
        </RouterLink>
      </div>
      <p v-else class="text-[13px] text-faint">还没有文章</p>
    </section>

    <section class="card p-5">
      <h2 class="h-sec mb-3">站点统计</h2>
      <div class="space-y-3">
        <div class="stat-row"><FileText class="size-4" /><span>文章</span><b>{{ meta.stats.posts }}</b></div>
        <div class="stat-row"><Folder class="size-4" /><span>分类</span><b>{{ meta.categories.length }}</b></div>
        <div class="stat-row"><Hash class="size-4" /><span>标签</span><b>{{ meta.tags.length }}</b></div>
        <div class="stat-row"><PenTool class="size-4" /><span>总字数</span><b>{{ chars }}</b></div>
        <div class="stat-row"><History class="size-4" /><span>最后活动</span><b>{{ lastActive }}</b></div>
        <div class="stat-row"><CalendarDays class="size-4" /><span>运行天数</span><b>{{ runningDays }} 天</b></div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.hot {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 8px;
  border-radius: var(--r-s);
  transition: background 0.18s ease, color 0.18s ease;
}
.hot:hover {
  background: var(--primary-soft);
  color: var(--primary-deep);
}
.num {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex: none;
  border-radius: 7px;
  background: var(--surface-3);
  color: var(--faint);
  font-size: 12px;
  font-weight: 800;
}
.num.top {
  background: linear-gradient(135deg, var(--primary), var(--accent));
  color: #fff;
}

/* 统计行：左图标 + 名称，右数值 */
.stat-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
  color: var(--dim);
}
.stat-row :deep(svg) {
  color: var(--primary);
}
.stat-row b {
  margin-left: auto;
  font-weight: 800;
  color: var(--text);
}
</style>
