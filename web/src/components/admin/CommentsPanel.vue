<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
import SiteSettingsPanel from './SiteSettingsPanel.vue'
import { Settings } from 'lucide-vue-next'
import { onMounted, ref, watch } from 'vue'
import { Check, Loader2, Trash2 } from 'lucide-vue-next'
import { api, del, put } from '@/lib/api'
import { fmtDate } from '@/lib/format'
import { toast } from '@/lib/toast'

interface AdminComment {
  id: number
  author: string
  content: string
  created_at: number
  post_title: string
  approved: number
  ai_verdict: string | null
}

const emit = defineEmits<{ changed: []; unauthorized: [] }>()

const list = ref<AdminComment[]>([])
const filter = ref('')
const page = ref(1)
const total = ref(0)
const pageSize = 30
let sequence = 0
const loading = ref(true)
const err = ref('')

async function load() {
  const current = ++sequence
  loading.value = true
  err.value = ''
  try {
    const params = new URLSearchParams({ page: String(page.value), size: String(pageSize) })
    if (filter.value === 'pending') params.set('pending', '1')
    const r = await api<{ comments: AdminComment[]; total: number }>('/api/blog/admin/comments?' + params)
    if (current !== sequence) return
    total.value = r.total
    list.value = r.comments
  } catch (e: any) {
    if (current !== sequence) return
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    if (current === sequence) loading.value = false
  }
}

async function approve(id: number) {
  try {
    await put('/api/blog/admin/comments/' + id)
    toast('已通过', 'ok')
    emit('changed')
    if (filter.value === 'pending' && list.value.length === 1 && page.value > 1) page.value--
    else await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '操作失败', 'err')
  }
}

async function remove(id: number) {
  if (!(await confirmDialog({ title: '删除评论', text: '确定删除这条评论？', okText: '删除', danger: true }))) return
  try {
    await del('/api/blog/admin/comments/' + id)
    toast('已删除', 'ok')
    emit('changed')
    if (list.value.length === 1 && page.value > 1) page.value--
    else await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'err')
  }
}

watch(filter, () => { if (page.value === 1) void load(); else page.value = 1 })
watch(page, load)
const settingsOpen = ref(false)
const visited = ref(false)
onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head adm-list-head">
      <div>
        <p>共 {{ total }} 条</p>
      </div>
      <div class="adm-tools" role="group" aria-label="评论状态和设置">
        <button class="chip" :aria-pressed="filter === ''" :class="{ on: filter === '' }" @click="filter = ''">全部</button>
        <button class="chip" :aria-pressed="filter === 'pending'" :class="{ on: filter === 'pending' }" @click="filter = 'pending'">待审核</button>
        <span class="adm-tool-divider" aria-hidden="true"></span>
        <button type="button" class="btn btn-soft" :aria-expanded="settingsOpen" title="评论设置" aria-label="评论设置"
          @click="visited = true; settingsOpen = !settingsOpen"><Settings class="size-4" /></button>
      </div>
    </div>
    <SiteSettingsPanel v-if="visited" v-show="settingsOpen" scope="comments" @unauthorized="emit('unauthorized')" />

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <div v-else class="card overflow-x-auto">
      <table class="tbl adm-list">
        <thead>
          <tr>
            <th>作者</th>
            <th>内容</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="c in list" :key="c.id">
            <td class="align-top">
              <b class="font-bold">{{ c.author || '匿名' }}</b>
              <div class="text-[12px] text-faint">{{ fmtDate(c.created_at) }}</div>
            </td>
            <td class="max-w-[420px] align-top">
              <div class="break-words">{{ c.content }}</div>
              <div class="mt-1 text-[12px] text-faint">{{ c.post_title }}</div>
            </td>
            <td class="align-top">
              <span class="adm-state" :class="c.approved ? 'text-ok' : 'text-warn'">
                {{ c.approved ? '已通过' : '待审核' }}
              </span>
              <div class="mt-1 text-[12px] text-faint">预判：{{ c.ai_verdict || '—' }}</div>
            </td>
            <td class="align-top">
              <div class="adm-row-actions">
                <button v-if="!c.approved" class="btn btn-sm" @click="approve(c.id)">
                  <Check class="size-3.5" />通过
                </button>
                <button class="btn btn-ghost btn-sm text-err" @click="remove(c.id)">
                  <Trash2 class="size-3.5" />删除
                </button>
              </div>
            </td>
          </tr>
          <tr v-if="!list.length">
            <td colspan="4" class="empty">没有评论</td>
          </tr>
        </tbody>
      </table>
      <div v-if="total > pageSize" class="flex items-center justify-center gap-3 py-3">
        <button class="btn btn-ghost btn-sm" :disabled="page === 1" @click="page--">上一页</button>
        <span>{{ page }} / {{ Math.ceil(total / pageSize) }}</span>
        <button class="btn btn-ghost btn-sm" :disabled="page * pageSize >= total" @click="page++">下一页</button>
      </div>
    </div>
  </div>
</template>
