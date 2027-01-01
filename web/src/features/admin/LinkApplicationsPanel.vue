<script setup lang="ts">
import { onScopeDispose, ref, watch } from 'vue'
import { ArrowUpRight, Check, RefreshCw, Trash2, X } from 'lucide-vue-next'
import { linkStatuses, type LinkApplication, type LinkPage, type LinkStatus } from '@shared/friendLinks'
import PageNav from '@/components/PageNav.vue'
import { api, del, put, ApiError } from '@/lib/api'
import { confirmDialog } from '@/lib/confirm'
import { fmtDate } from '@/lib/format'
import { toast } from '@/lib/toast'

const emit = defineEmits<{ unauthorized: [] }>()
const endpoint = '/api/blog/admin/links'
const labels = { pending: '待审核', approved: '已通过', rejected: '已拒绝' }
const status = ref<LinkStatus>('pending')
const page = ref(1)
const rows = ref<LinkApplication[]>([])
const hasNext = ref(false)
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const reload = ref(0)
const lifetime = new AbortController()
onScopeDispose(() => lifetime.abort())

watch([status, page, reload], async ([filter, n], _, cleanup) => {
  const request = new AbortController()
  cleanup(() => request.abort())
  loading.value = true
  error.value = ''
  try {
    const result = await api<LinkPage<LinkApplication>>(endpoint + '?status=' + filter + '&page=' + n, { signal: request.signal })
    if (request.signal.aborted) return
    if (!result.items.length && n > 1) { page.value--; return }
    rows.value = result.items
    hasNext.value = result.hasNext
  } catch (e) {
    if (request.signal.aborted) return
    if (e instanceof ApiError && e.status === 401) return emit('unauthorized')
    error.value = e instanceof Error ? e.message : '申请列表加载失败'
  } finally {
    if (!request.signal.aborted) loading.value = false
  }
}, { immediate: true })

async function review(row: LinkApplication, action: 'approved' | 'rejected' | 'remove') {
  if (busy.value) return
  busy.value = true
  const remove = action === 'remove'
  const verb = remove ? (row.status === 'approved' ? '移除友链' : '删除记录') : '拒绝'
  try {
    if (action !== 'approved' && !await confirmDialog({
      title: verb, text: remove ? '确定删除「' + row.name + '」？此操作无法撤销。' : '拒绝「' + row.name + '」的申请？对方可以重新提交。',
      okText: verb, danger: true,
    })) return
    if (lifetime.signal.aborted) return
    const path = endpoint + '/' + row.id
    if (remove) await del(path)
    else await put(path, { status: action })
    if (lifetime.signal.aborted) return
    toast(remove ? '已删除' : action === 'approved' ? '已通过，友链已公开' : '已拒绝申请', 'ok')
    reload.value++
  } catch (e) {
    if (lifetime.signal.aborted) return
    if (e instanceof ApiError && e.status === 401) return emit('unauthorized')
    if (e instanceof ApiError && e.status === 409) reload.value++
    toast(e instanceof Error ? e.message : '操作失败', 'err')
  } finally { busy.value = false }
}
</script>

<template>
  <section aria-label="友链申请">
    <div class="filters">
      <div class="flex gap-1" role="group" aria-label="审核状态">
        <button v-for="key in linkStatuses" :key="key" class="chip" :class="{ on: status === key }"
          :aria-pressed="status === key" :disabled="busy" @click="status = key; page = 1">{{ labels[key] }}</button>
      </div>
      <button class="btn btn-ghost btn-sm" aria-label="刷新友链申请" title="刷新" :disabled="busy || loading" @click="reload++">
        <RefreshCw class="size-4" />
      </button>
    </div>
    <div v-if="loading" class="card empty" role="status">正在读取申请…</div>
    <div v-else-if="error" class="card empty" role="alert">{{ error }} <button class="btn btn-soft" @click="reload++">重试</button></div>
    <p v-else-if="!rows.length" class="card empty">暂无{{ labels[status] }}的友链申请</p>
    <template v-else>
      <div class="card divide-y divide-line">
        <article v-for="row in rows" :key="row.id">
          <div class="min-w-0">
            <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 class="font-bold">{{ row.name }}</h3>
              <time class="text-xs text-faint">{{ fmtDate(row.created_at) }}</time>
            </div>
            <div class="mt-1 flex flex-wrap gap-x-4 text-sm text-primary-deep">
              <a :href="row.url" target="_blank" rel="noopener noreferrer">{{ row.url }} <ArrowUpRight /></a>
              <a v-if="row.logo" :href="row.logo" target="_blank" rel="noopener noreferrer">查看 Logo <ArrowUpRight /></a>
            </div>
            <p class="mt-2 text-sm text-dim">{{ row.description }}</p>
            <p v-if="row.note" class="note"><b>申请说明</b>{{ row.note }}</p>
          </div>
          <div class="actions">
            <template v-if="status === 'pending'">
              <button class="btn btn-ghost btn-sm text-err" :disabled="busy" @click="review(row, 'rejected')"><X class="size-4" />拒绝</button>
              <button class="btn btn-sm" :disabled="busy" @click="review(row, 'approved')"><Check class="size-4" />通过</button>
            </template>
            <button v-else class="btn btn-ghost btn-sm text-err" :disabled="busy" @click="review(row, 'remove')">
              <Trash2 class="size-4" />{{ status === 'approved' ? '移除友链' : '删除记录' }}
            </button>
          </div>
        </article>
      </div>
      <PageNav :page="page" :pages="0" :has-next="hasNext" @change="page = $event" />
    </template>
  </section>
</template>

<style scoped>
.filters { display:flex; align-items:center; justify-content:space-between; gap:4px; margin-bottom:16px; flex-wrap:wrap }
article { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:16px; padding:20px; overflow-wrap:anywhere }
article a:hover { text-decoration:underline }
article a svg { display:inline; width:14px; height:14px; vertical-align:middle }
.actions { display:flex; gap:8px; justify-content:flex-end }
.note { margin-top:10px; padding:10px 12px; background:var(--surface-2); border-radius:10px; font-size:14px; white-space:pre-wrap }
.note b { margin-right:10px }
@media (max-width: 680px) {
  article { grid-template-columns:minmax(0,1fr); gap:12px; padding:16px }
  .actions button { flex:1 }
}
</style>
