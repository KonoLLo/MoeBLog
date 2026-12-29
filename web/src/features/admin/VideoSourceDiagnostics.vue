<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import {
  videoProbeConcurrency, videoProbeRequests, videoProbeStages, videoProbeTimeout, type VideoProbeReport,
} from '@shared/media/videoDiagnostics'
import { ApiError } from '@/lib/api'
import SourceModal from './SourceModal.vue'
import { batchLimit } from './sourceChecks'
import { checkVideoSources } from './videoSourceChecks'

const props = defineProps<{ sites: { id: number; name: string }[]; selected: Set<number> }>()
const emit = defineEmits<{ unauthorized: [] }>()
const open = ref(false)
const keyword = ref('')
const running = ref(false)
const message = ref('')
const reports = ref<VideoProbeReport[]>([])
const targets = computed(() => props.sites.filter(site => props.selected.has(site.id)))
const ready = computed(() => !running.value && targets.value.length > 0 &&
  targets.value.length <= batchLimit && keyword.value.trim().length > 0)
const states = { pass: '通过', fail: '失败', skip: '跳过' }
let controller: AbortController | undefined

function close() {
  controller?.abort()
  open.value = false
  message.value = ''
  reports.value = []
}
onBeforeUnmount(close)

async function start() {
  if (!ready.value) return
  const ids = targets.value.map(site => site.id)
  const query = keyword.value.trim()
  const run = controller = new AbortController()
  running.value = true
  reports.value = []
  message.value = '诊断中，已完成 0 / ' + ids.length
  try {
    await checkVideoSources(ids, query, run.signal, rows => {
      reports.value.push(...rows)
      message.value = '诊断中，已完成 ' + reports.value.length + ' / ' + ids.length
    })
    message.value = '诊断结束，共 ' + reports.value.length + ' 个源'
  } catch (error) {
    if (!open.value) return
    if (error instanceof ApiError && error.status === 401) return emit('unauthorized')
    message.value = run.signal.aborted ? '已停止'
      : error instanceof DOMException && error.name === 'TimeoutError' ? '诊断请求超时'
      : error instanceof ApiError ? error.message : '诊断请求失败'
  } finally {
    running.value = false
  }
}
</script>

<template>
  <button type="button" class="src-btn" @click="open = true">批量诊断</button>
  <SourceModal v-if="open" title="视频源批量诊断" @close="close" @submit="start">
    <template #description>
      由服务器检查首条搜索结果和一条线路。HLS 读取清单并抽测首段，直链文件只抽测开头。请求前 1 KiB，读取首块后停止。可读不代表浏览器能播放。
    </template>
    <label class="field">搜索片名
      <input v-model="keyword" class="inp" required maxlength="40" autocomplete="off" :disabled="running" placeholder="输入这些源能搜到的片名" />
    </label>
    <p class="mt-3 text-sm text-dim">
      每组 {{ videoProbeConcurrency }} 个源，每源最多 {{ videoProbeRequests }} 次请求、{{ videoProbeTimeout / 1000 }} 秒。跳过停用源。
    </p>
    <p v-if="targets.length > batchLimit" role="alert">每次最多选择 {{ batchLimit }} 个源，请减少选择数量。</p>
    <p v-else-if="!reports.length" class="mt-3 text-sm">{{ targets.map(t => t.name).join('、') }}</p>
    <details v-for="report in reports" :key="report.id" open>
      <summary>{{ targets.find(t => t.id === report.id)?.name }} · {{ report.requests }} 次请求</summary>
      <ol>
        <li v-for="(label, key) in videoProbeStages" :key="key" :data-state="report.steps[key]?.status || 'skip'">
          <span>{{ label }}</span>
          <span v-if="report.steps[key]">{{ states[report.steps[key].status] }} · {{ report.steps[key].text }}</span>
          <span v-else>跳过</span>
          <small v-if="report.steps[key]?.ms != null">{{ report.steps[key].ms }} ms</small>
        </li>
      </ol>
    </details>
    <template #footer>
      <span role="status">{{ message }}</span>
      <span class="src-spacer"></span>
      <button type="button" class="btn" @click="close">关闭</button>
      <button v-if="running" type="button" class="btn" @click="controller?.abort()">停止</button>
      <button v-else type="submit" class="btn src-primary" :disabled="!ready">开始诊断</button>
    </template>
  </SourceModal>
</template>

<style scoped>
details { margin-top: 16px; font-size: 14px; overflow-wrap: anywhere }
summary { font-weight: 600; cursor: pointer; color: var(--src-ink) }
ol { list-style: none; margin: 12px 0 0; padding: 0 }
li { display: grid; grid-template-columns: 5em 1fr auto; gap: 6px; padding: 8px 0; border-top: 1px solid var(--src-line) }
small { align-self: center; font-variant-numeric: tabular-nums }
[data-state="pass"] span:nth-child(2) { color: var(--src-ink) }
[data-state="fail"] span:nth-child(2) { color: var(--src-bad) }
</style>
