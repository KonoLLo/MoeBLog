<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Loader2, PlugZap, Save } from 'lucide-vue-next'
import { api, post, put } from '@/lib/api'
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
  ai?: { keyConfigured: boolean; keyInDb: boolean; base: string; model: string; defaultModel?: string; dailyLimit: string }
}

const emit = defineEmits<{ unauthorized: [] }>()

const LABELS: Record<string, string> = {
  write: '写作助手',
  generate: '内容生成',
  comment: '评论审核',
}

const usage = ref<Usage | null>(null)
const limits = ref<Record<string, number>>({})
const loading = ref(true)
const err = ref('')
const saving = ref(false)
const savingCfg = ref(false)
const testing = ref(false)
const testError = ref('')

const apiKey = ref('')
const apiBase = ref('')
const model = ref('')
const dailyLimit = ref('200')

async function load(submitted?: Record<string, string>) {
  loading.value = !submitted
  err.value = ''
  try {
    const u = await api<Usage>('/api/ai/usage')
    // 只回填未编辑的字段或仍等于本次提交值的字段，保留另一组草稿和请求期间的新输入。
    const previous = usage.value
    const unchanged = (key: string, draft: string, original: string) =>
      !previous || draft === (submitted?.[key] ?? original)
    if (unchanged('gemini_base', apiBase.value.trim(), previous?.ai?.base ?? '')) apiBase.value = u.ai?.base ?? ''
    if (unchanged('ai_model', model.value.trim(), previous?.ai?.model ?? '')) model.value = u.ai?.model ?? ''
    if (unchanged('ai_daily_limit', limitValue(dailyLimit.value), String(previous?.totalLimit))) dailyLimit.value = String(u.totalLimit)
    for (const { category, limit } of u.items) {
      const original = previous?.items.find(item => item.category === category)?.limit
      if (original == null || unchanged('ai_limit_' + category, limitValue(limits.value[category]), String(original))) {
        limits.value[category] = limit
      }
    }
    usage.value = u
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    if (submitted) return toast('保存成功，但用量刷新失败', 'err')
    err.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    loading.value = false
  }
}

function limitValue(raw: unknown) {
  return String(Math.max(0, Math.min(9999, Math.trunc(Number(raw) || 0))))
}

/** 仅写入修改过的配置，避免将环境变量或默认上限固化到数据库。 */
async function saveCfg() {
  if (!usage.value || savingCfg.value || saving.value) return
  const values: Record<string, string> = {}
  const current = usage.value
  if (apiKey.value.trim()) values.gemini_key = apiKey.value.trim()
  if (apiBase.value.trim() !== (current.ai?.base ?? '')) values.gemini_base = apiBase.value.trim()
  if (model.value.trim() !== (current.ai?.model ?? '')) values.ai_model = model.value.trim()
  const limit = limitValue(dailyLimit.value)
  if (limit !== String(current.totalLimit)) values.ai_daily_limit = limit
  if (!Object.keys(values).length) return toast('配置没有变化')
  savingCfg.value = true
  testError.value = ''
  try {
    await put('/api/blog/admin/config', { values })
    if (values.gemini_key === apiKey.value.trim()) apiKey.value = ''
    toast('已保存', 'ok')
    await load(values)
  } catch (e) {
    toast(e instanceof Error ? e.message : '保存失败', 'err')
  } finally {
    savingCfg.value = false
  }
}

async function test() {
  if (testing.value || savingCfg.value) return
  const saved = usage.value?.ai
  if (apiKey.value.trim() || model.value.trim() !== (saved?.model ?? '') || apiBase.value.trim() !== (saved?.base ?? '')) {
    testError.value = '请先保存修改，再测试新配置。'
    return
  }
  testError.value = ''
  testing.value = true
  try {
    const r = await post<{ echo?: string; error?: string }>('/api/ai/test')
    if (r.error) testError.value = r.error
    else toast('通了：' + (r.echo ?? 'OK').slice(0, 30), 'ok')
  } catch (e) {
    testError.value = e instanceof Error ? e.message : '测试失败'
  } finally {
    testing.value = false
  }
}

async function save() {
  if (!usage.value || saving.value || savingCfg.value) return
  const values: Record<string, string> = {}
  for (const { category, limit } of usage.value.items) {
    const next = limitValue(limits.value[category])
    if (next !== String(limit)) values['ai_limit_' + category] = next
  }
  if (!Object.keys(values).length) return toast('上限没有变化')
  saving.value = true
  try {
    await put('/api/blog/admin/config', { values })
    toast('上限已保存', 'ok')
    await load(values)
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
        <p>配置模型和每日调用上限，达到上限后自动暂停。</p>
      </div>
    </div>

    <div v-if="loading" class="card flex items-center justify-center gap-2 py-16 text-faint">
      <Loader2 class="size-5 animate-spin" />加载中…
    </div>
    <div v-else-if="err" class="card empty">{{ err }}</div>

    <template v-else-if="usage">
      <section class="card mb-4 p-5">
        <div class="mb-4 flex flex-wrap items-center gap-3">
          <h3 class="h-sec">模型配置</h3>
          <span class="chip" :class="usage.ai?.keyConfigured ? 'text-ok' : 'text-warn'">
            {{ usage.ai?.keyConfigured ? (usage.ai.keyInDb ? '密钥已配（后台填的）' : '密钥来自环境变量') : '还没有密钥' }}
          </span>
          <div class="ml-auto flex gap-2">
            <button class="btn btn-sm" :disabled="testing || savingCfg" @click="test">
              <Loader2 v-if="testing" class="size-4 animate-spin" />
              <PlugZap v-else class="size-4" />
              测试
            </button>
            <button class="btn btn-sm" :disabled="savingCfg || saving || testing" @click="saveCfg">
              <Loader2 v-if="savingCfg" class="size-4 animate-spin" />
              <Save v-else class="size-4" />
              保存
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div class="field !mb-0">
            <label>Gemini 密钥{{ usage.ai?.keyConfigured ? '（已配过，留空不改）' : '' }}</label>
            <input v-model="apiKey" class="inp" type="password" autocomplete="new-password" placeholder="填写 API 密钥" />
          </div>
          <div class="field !mb-0">
            <label>模型</label>
            <input v-model="model" class="inp" :placeholder="usage.ai?.defaultModel ? '留空用 ' + usage.ai.defaultModel : '使用默认模型'" />
          </div>
          <div class="field !mb-0">
            <label>接口地址（走中转才填）</label>
            <input v-model="apiBase" class="inp" placeholder="https://generativelanguage.googleapis.com/v1beta/models" />
          </div>
          <div class="field !mb-0">
            <label>每日总调用上限（0 为关闭）</label>
            <input v-model="dailyLimit" class="inp" type="number" min="0" max="9999" />
          </div>
        </div>
        <p v-if="testError" class="mt-3 text-sm text-err" role="alert">{{ testError }}</p>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">测试使用已保存的配置。密钥保存后不会回显。</p>
      </section>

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
          <h3 class="h-sec mb-4">每日限额</h3>

          <div v-for="it in usage.items" :key="it.category" class="kv">
            <label :for="'limit-' + it.category">{{ LABELS[it.category] || it.category }}</label>
            <input
              :id="'limit-' + it.category"
              v-model.number="limits[it.category]"
              type="number"
              min="0"
              max="9999"
              class="inp !h-9 !w-24 text-center"
            />
          </div>

          <div class="mt-4 flex items-center gap-3">
            <button class="btn btn-sm" :disabled="saving || savingCfg" @click="save">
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

      <details class="card p-5">
        <summary class="h-sec cursor-pointer">AI 功能说明</summary>
        <div class="kv"><span>写作助手</span><b class="text-[13px] text-dim">续写、润色、缩写、扩写、改语气、标题建议、错别字检查</b></div>
        <div class="kv"><span>内容生成</span><b class="text-[13px] text-dim">摘要、标签、搜索描述（发布时自动生成一次，结果缓存）</b></div>
        <div class="kv"><span>评论审核</span><b class="text-[13px] text-dim">新评论入库时预判，疑似垃圾进待审队列</b></div>
        <p class="mt-3 text-[12px] leading-relaxed text-faint">
          只有文章正文和评论内容会发送给模型。后台数据、访问凭证、私人信息都不会外发。
        </p>
      </details>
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
