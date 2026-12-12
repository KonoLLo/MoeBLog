<script setup lang="ts">
import { confirmDialog } from '@/lib/confirm'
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
const loading = ref(true)
const err = ref('')

async function load() {
  loading.value = true
  err.value = ''
  try {
    const r = await api<{ comments: AdminComment[] }>(
      '/api/blog/admin/comments' + (filter.value === 'pending' ? '?pending=1' : ''),
    )
    list.value = r.comments
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function approve(id: number) {
  try {
    await put('/api/blog/admin/comments/' + id)
    toast('已通过', 'ok')
    emit('changed')
    await load()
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
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '删除失败', 'err')
  }
}

watch(filter, load)
onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>评论</h2>
        <p>共 {{ list.length }} 条</p>
      </div>
      <div class="adm-tools">
        <button class="chip" :class="{ on: filter === '' }" @click="filter = ''">全部</button>
        <button class="chip" :class="{ on: filter === 'pending' }" @click="filter = 'pending'">待审核</button>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <div v-else class="card overflow-x-auto">
      <table class="tbl">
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
              <span class="chip" :class="c.approved ? 'text-ok' : 'text-warn'">
                {{ c.approved ? '已通过' : '待审核' }}
              </span>
              <div class="mt-1 text-[12px] text-faint">预判：{{ c.ai_verdict || '—' }}</div>
            </td>
            <td class="align-top">
              <div class="flex gap-1">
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
    </div>
  </div>
</template>
