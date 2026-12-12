<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Loader2, Save } from 'lucide-vue-next'
import { api, put } from '@/lib/api'
import { toast } from '@/lib/toast'

interface UsageItem {
  category: string
  used: number
  limit: number
}
interface Usage {
  day: string
  items: UsageItem[]
  totalUsed: number
  totalLimit: number
}

const emit = defineEmits<{ unauthorized: [] }>()

const LABELS: Record<string, string> = {
  write: '写作助手',
  generate: '内容生成',
  search: 'AI 检索',
  comment: '评论审核',
}

const usage = ref<Usage | null>(null)
const limits = ref<Record<string, number>>({})
const loading = ref(true)
const err = ref('')
const saving = ref(false)

async function load() {
  loading.value = true
  err.value = ''
  try {
    const u = await api<Usage>('/api/ai/usage')
    usage.value = u
    limits.value = Object.fromEntries(u.items.map((it) => [it.category, it.limit]))
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

async function save() {
  saving.value = true
  try {
    for (const [cat, v] of Object.entries(limits.value)) {
      const value = String(Math.max(1, Math.min(9999, Number(v) || 1)))
      await put('/api/blog/admin/config/ai_limit_' + cat, { value })
    }
    toast('上限已保存', 'ok')
    await load()
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<template>
  <div>
    <div class="adm-head">
      <div>
        <h2>AI 设置</h2>
        <p>每日上限由你自己设定，到上限就停止调用，不发请求</p>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else-if="usage">
      <div class="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section class="card p-5">
          <h3 class="h-sec mb-4">今日用量（{{ usage.day }}）</h3>

          <div v-for="it in usage.items" :key="it.category" class="mb-3.5">
            <div class="mb-1.5 flex items-center justify-between">
              <b class="text-[13.5px]">{{ LABELS[it.category] || it.category }}</b>
              <span class="text-[12px] text-faint">{{ it.used }} / {{ it.limit }}</span>
            </div>
            <div class="meter">
              <i :style="{ width: Math.min(100, it.limit ? Math.round((it.used / it.limit) * 100) : 0) + '%' }"></i>
            </div>
          </div>

          <div class="mt-4 flex items-center justify-between border-t border-line pt-3">
            <b class="text-[13.5px]">合计</b>
            <b class="text-[15px]">{{ usage.totalUsed }} / {{ usage.totalLimit }}</b>
          </div>
        </section>

        <section class="card p-5">
          <h3 class="h-sec mb-4">额度上限</h3>

          <div v-for="it in usage.items" :key="it.category" class="kv">
            <span>{{ LABELS[it.category] || it.category }}</span>
            <input
              v-model.number="limits[it.category]"
              type="number"
              min="1"
              max="9999"
              class="inp !h-9 !w-24 text-center"
            />
          </div>

          <div class="mt-4 flex items-center gap-3">
            <button class="btn btn-sm" :disabled="saving" @click="save">
              <Loader2 v-if="saving" class="size-4 animate-spin" />
              <Save v-else class="size-4" />
              保存上限
            </button>
            <span class="text-[12px] text-faint">上限存在数据库里，改了立刻生效</span>
          </div>

          <p class="mt-3 text-[12px] leading-relaxed text-faint">
            即使模型服务给了更多额度，本站在上限处就会停下。这是自己的闸门，不依赖对方。
          </p>
        </section>
      </div>

      <section class="card p-5">
        <h3 class="h-sec mb-4">能力一览</h3>
        <div class="kv"><span>写作助手</span><b class="text-[13px] text-dim">续写、润色、缩写、扩写、改语气、标题建议、错别字检查</b></div>
        <div class="kv"><span>内容生成</span><b class="text-[13px] text-dim">摘要、标签、搜索描述（发布时自动生成一次，结果缓存）</b></div>
        <div class="kv"><span>AI 检索</span><b class="text-[13px] text-dim">前台自然语言找文章：全文检索召回 + 模型重排</b></div>
        <div class="kv"><span>评论审核</span><b class="text-[13px] text-dim">新评论入库时预判，疑似垃圾进待审队列</b></div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          只有文章正文和评论内容会发送给模型。后台数据、访问凭证、私人信息都不会外发。
        </p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.meter {
  height: 7px;
  overflow: hidden;
  border-radius: 99px;
  background: var(--line);
}
.meter i {
  display: block;
  height: 100%;
  border-radius: 99px;
  background: linear-gradient(90deg, var(--primary), var(--accent));
  transition: width 0.4s var(--ease-out);
}
</style>
