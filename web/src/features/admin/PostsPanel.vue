<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RequestScope } from '@/lib/abort'
import AdminSketch from './AdminSketch.vue'
import BlogVersion from './BlogVersion.vue'
import { ChevronRight, Loader2, Pencil } from 'lucide-vue-next'
import { api, del } from '@/lib/api'
import { fmtDate } from '@/lib/format'
import { toast } from '@/lib/toast'

interface AdminPost {
  id: number
  title: string
  cover: string | null
  category: string | null
  createdAt: number
  views: number
  status: string
  pinned: boolean
}

const props = defineProps<{ overview?: boolean }>()
const art = ['landscape', 'pencil', 'books'] as const
const emit = defineEmits<{ showAll: []; edit: [post: AdminPost]; pendingTotal: [count: number]; unauthorized: [] }>()

const posts = ref<AdminPost[]>([])
const failedCovers = ref(new Set<number>())
const filter = ref('')
const page = ref(1)
const total = ref(0)
const pageSize = 30
const listScope = new RequestScope()
const editScope = new RequestScope()
let includePending = true
let disposed = false
const loading = ref(true)
const err = ref('')

async function load() {
  if (disposed) return
  const signal = listScope.next()
  editScope.abort()
  loading.value = true
  err.value = ''
  try {
    const params = new URLSearchParams({ page: String(page.value), size: String(pageSize), status: filter.value })
    if (includePending) params.set('includePending', '1')
    const r = await api<{ posts: AdminPost[]; total: number; pendingTotal?: number }>('/api/blog/admin/posts?' + params, { signal })
    if (signal.aborted) return
    if (r.pendingTotal != null) {
      emit('pendingTotal', r.pendingTotal)
      includePending = false
    }
    total.value = r.total
    failedCovers.value.clear()
    posts.value = r.posts
  } catch (e: any) {
    if (signal.aborted) return
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

async function remove(id: number) {
  if (!(await confirmDialog({ title: '删除文章', text: '确定删除这篇文章？评论也会一起删掉。', okText: '删除', danger: true }))) return
  try {
    await del('/api/blog/admin/posts/' + id)
    toast('已删除', 'ok')
    includePending = true // 同时删除了这篇文章下的评论。
    if (posts.value.length === 1 && page.value > 1) page.value--
    else await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'err')
  }
}

async function edit(id: number) {
  const signal = editScope.next()
  try {
    const r = await api<{ post: AdminPost }>('/api/blog/admin/posts/' + id, { signal })
    if (!signal.aborted) emit('edit', r.post)
  } catch (e) {
    if (!signal.aborted) toast(e instanceof Error ? e.message : '读取失败', 'err')
  }
}

// 工作台与文章管理共用第一页，带筛选或翻页后返回时才重新加载。
watch(() => props.overview, (overview) => {
  editScope.abort()
  if (overview) {
    if (filter.value) filter.value = ''
    else page.value = 1
  }
})
watch(filter, () => { if (page.value === 1) void load(); else page.value = 1 })
watch(page, load)
onMounted(load)
onBeforeUnmount(() => {
  disposed = true
  listScope.abort()
  editScope.abort()
})
</script>

<template>
  <div>
    <div v-if="overview" class="adm-recent-head">
      <h2>最近文章</h2>
      <button type="button" class="adm-link" @click="emit('showAll')">全部文章<ChevronRight class="size-4" /></button>
    </div>
    <div v-else class="adm-head adm-list-head">
      <div>
        <p>共 {{ total }} 篇</p>
      </div>
      <div class="adm-tools" role="group" aria-label="文章状态筛选">
        <button class="chip" :aria-pressed="filter === ''" :class="{ on: filter === '' }" @click="filter = ''">全部</button>
        <button class="chip" :aria-pressed="filter === 'published'" :class="{ on: filter === 'published' }" @click="filter = 'published'">已发布</button>
        <button class="chip" :aria-pressed="filter === 'draft'" :class="{ on: filter === 'draft' }" @click="filter = 'draft'">草稿</button>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <div v-else-if="overview" class="adm-recent">
      <div v-for="(p, index) in posts.slice(0, 5)" :key="p.id" class="adm-story relative">
        <button type="button" class="absolute inset-0 rounded-lg" :aria-label="'编辑 ' + p.title" @click="edit(p.id)" />
        <AdminSketch v-if="!p.cover" :kind="art[index % art.length]" class="adm-thumb" />
        <button v-else-if="failedCovers.has(p.id)" type="button" class="adm-thumb relative text-xs text-primary"
          :aria-label="'重试加载封面 ' + p.title" @click="failedCovers.delete(p.id)">重试</button>
        <img v-else :src="p.cover" alt="" decoding="async" referrerpolicy="no-referrer"
          class="adm-thumb" @error="failedCovers.add(p.id)" />
        <strong>{{ p.title }}</strong>
        <small>{{ fmtDate(p.createdAt) }} · {{ p.category || '未分类' }}</small>
        <span class="adm-state" :class="{ draft: p.status === 'draft' }">
          {{ p.status === 'published' ? '已发布' : '草稿' }}
        </span>
        <Pencil class="adm-edit-icon size-4" />
      </div>
      <p v-if="!posts.length" class="empty">还没有文章</p>
    </div>
    <div v-else class="card overflow-x-auto">
      <table class="tbl adm-list">
        <thead>
          <tr>
            <th>标题</th>
            <th class="hidden md:table-cell">分类</th>
            <th class="hidden md:table-cell">日期</th>
            <th class="hidden md:table-cell">浏览</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in posts" :key="p.id">
            <td>
              <b class="font-semibold">{{ p.title }}</b>
              <span v-if="p.pinned" class="ml-2 chip on !h-5 !px-2 !text-[11px]">置顶</span>
            </td>
            <td class="hidden md:table-cell text-dim">
              <span class="block max-w-[9em] truncate" :title="p.category || '未分类'">{{ p.category || '未分类' }}</span>
            </td>
            <td class="hidden md:table-cell whitespace-nowrap text-[13px] text-dim">{{ fmtDate(p.createdAt) }}</td>
            <td class="hidden md:table-cell text-[13px] text-dim">{{ p.views }}</td>
            <td>
              <span class="adm-state" :class="p.status === 'published' ? 'text-ok' : 'text-warn'">
                {{ p.status === 'published' ? '已发布' : '草稿' }}
              </span>
            </td>
            <td>
              <div class="adm-row-actions">
                <button class="btn btn-ghost btn-sm" @click="edit(p.id)">编辑</button>
                <button class="btn btn-ghost btn-sm text-err" @click="remove(p.id)">删除</button>
              </div>
            </td>
          </tr>
          <tr v-if="!posts.length">
            <td colspan="6" class="empty">还没有文章</td>
          </tr>
        </tbody>
      </table>
      <div v-if="total > pageSize" class="flex items-center justify-center gap-3 py-3">
        <button class="btn btn-ghost btn-sm" :disabled="page === 1" @click="page--">上一页</button>
        <span>{{ page }} / {{ Math.ceil(total / pageSize) }}</span>
        <button class="btn btn-ghost btn-sm" :disabled="page * pageSize >= total" @click="page++">下一页</button>
      </div>
    </div>
    <BlogVersion v-if="overview" />
  </div>
</template>
