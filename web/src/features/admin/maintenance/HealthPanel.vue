<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Activity, Loader2 } from 'lucide-vue-next'
import { api, ApiError, post } from '@/lib/api'
import { toast } from '@/lib/toast'
import {
  healthBatchSize, sourceNames, type HealthItem, type HealthReport, type HealthSettings, type SourceKind, type SourcePage,
} from '@shared/maintenance/health'
import HealthResults from './HealthResults.vue'

const emit = defineEmits<{ unauthorized: []; refresh: [] }>()
const root = '/api/maintenance/health'
const labels = { quick: '快速检查', deep: '深度检查', sources: '全量检查', load: '加载设置', save: '保存设置' }
type Action = keyof typeof labels
const busy = ref<Action>()
const checking = computed(() => busy.value && busy.value !== 'load' && busy.value !== 'save')
const error = ref('')
const enabled = ref(false)
const saved = ref<boolean>()
const report = ref<HealthReport | null>(null)
const kinds = Object.keys(sourceNames) as SourceKind[]
const cursor = ref<{ kind: SourceKind; after: number }>()
const sourceItems = ref<HealthItem[]>([])
const progress = ref('')
const maxPages = 5
let controller: AbortController | undefined

async function scan(signal: AbortSignal) {
  if (!cursor.value) {
    sourceItems.value = []
    cursor.value = { kind: kinds[0], after: 0 }
  }
  for (let page = 0; page < maxPages && cursor.value; page++) {
    const kind: SourceKind = cursor.value.kind
    const after: number = cursor.value.after
    progress.value = `正在检查${sourceNames[kind]}，已处理 ${sourceItems.value.length} 个源`
    const result: SourcePage = await post<SourcePage>(root + '/sources', { kind, after }, { signal })
    signal.throwIfAborted()
    sourceItems.value.push(...result.items)
    const nextKind: SourceKind | undefined = kinds[kinds.indexOf(kind) + 1]
    cursor.value = result.next !== null ? { kind, after: result.next }
      : nextKind ? { kind: nextKind, after: 0 } : undefined
  }
  progress.value = cursor.value ? '本轮已结束，可继续检查剩余源。'
    : sourceItems.value.length ? '全部启用源已处理。' : '当前没有启用的源。'
}

async function run(action: Action) {
  if (busy.value) return
  busy.value = action
  error.value = ''
  controller = new AbortController()
  const { signal } = controller
  try {
    if (action === 'load') {
      const data = await api<HealthSettings>(root + '/settings', { signal, cache: 'no-store' })
      enabled.value = saved.value = data.enabled
      report.value = data.latest
    } else if (action === 'save') {
      await post(root + '/settings', { enabled: enabled.value }, { signal })
      saved.value = enabled.value
      toast('健康检查设置已保存', 'ok')
    } else if (action === 'sources') {
      await scan(signal)
    } else {
      const data = await post<{ report: HealthReport; saved: boolean }>(root + '/check', { mode: action }, { signal })
      report.value = data.report
      if (data.saved) emit('refresh')
      if (!data.saved) error.value = '检查已完成，结果保存或通知处理失败，请检查 D1。'
    }
  } catch (e) {
    if (action === 'sources') progress.value = signal.aborted ? '已停止，可从上一个完整批次继续。' : '检查中断，可继续。'
    if (signal.aborted) return
    if (e instanceof ApiError && e.status === 401) emit('unauthorized')
    else error.value = e instanceof ApiError ? e.message : '请求失败，请重试。'
  } finally {
    controller = undefined
    busy.value = undefined
  }
}

function stop() { controller?.abort() }
onMounted(() => run('load'))
onBeforeUnmount(stop)
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 class="h-sec">站点健康检查</h3>
        <p class="mt-1 text-sm text-dim">快速检查数据库、存储、静态资源、检索、定时任务与备份记录。</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button class="btn btn-sm" :disabled="!!busy" @click="run('quick')">
          <Activity class="size-4" />快速检查
        </button>
        <button class="btn btn-sm btn-soft" :disabled="!!busy" @click="run('deep')">深度检查</button>
        <button v-if="busy === 'quick' || busy === 'deep'" class="btn btn-sm btn-ghost" @click="stop">停止</button>
      </div>
    </div>
    <p v-if="checking && busy" class="flex items-center gap-2 text-sm text-dim" role="status">
      <Loader2 class="size-4 animate-spin" />正在进行{{ labels[busy] }}…
    </p>
    <p v-if="error" class="text-sm text-err" role="alert">{{ error }}</p>
    <section class="card space-y-3 p-4 text-sm">
      <div v-if="saved === undefined">
        {{ busy === 'load' ? '正在加载设置…' : '无法读取自动检查设置。' }}
        <button v-if="!busy" class="btn btn-sm btn-ghost" @click="run('load')">重新加载</button>
      </div>
      <div v-else class="flex flex-wrap items-center justify-between gap-3">
        <label class="inline-flex items-center gap-2">
          <input v-model="enabled" type="checkbox" :disabled="!!busy" />
          每天自动快速检查一次（北京时间 09:00，错过后当日补查）
        </label>
        <button class="btn btn-sm btn-ghost" :disabled="!!busy || saved === enabled" @click="run('save')">保存设置</button>
      </div>
      <p class="text-dim">深度检查另查 Gemini、图床和 Emby 本地配置，测试网盘、TMDB 和每类首个启用源的公网可达性。不会调用 AI 或登录外部服务。仅快速检查项目参与状态变更通知。</p>
    </section>
    <section v-if="report" class="card p-4">
      <h4 class="font-bold">{{ report.automatic ? '自动' : '手动' }}{{ labels[report.mode] }}
        <span class="ml-2 text-sm font-normal text-dim">{{ new Date(report.at).toLocaleString('zh-CN') }}</span>
      </h4>
      <HealthResults :items="report.items" />
    </section>
    <section class="card p-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h4 class="font-bold">全部启用的书源、漫画源和视频源</h4>
        <button v-if="busy === 'sources'" class="btn btn-sm btn-ghost" @click="stop">停止检查</button>
        <button v-else class="btn btn-sm btn-soft" :disabled="!!busy" @click="run('sources')">
          {{ cursor ? '继续检查' : '开始全量检查' }}
        </button>
      </div>
      <p class="mt-2 text-sm text-dim">仅检查站点首页响应，不验证搜索或播放。每批最多 {{ healthBatchSize }} 个，每次点击最多检查 {{ maxPages * healthBatchSize }} 个。单次外部请求限时 3 秒，结果仅保留在当前页面。</p>
      <p v-if="progress" class="mt-3 text-sm" role="status">{{ progress }}</p>
      <HealthResults :items="sourceItems" />
    </section>
  </div>
</template>
