<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import SourceModal from './SourceModal.vue'
import { listenRows, diagnoseListen } from './listenSourceCheck'
import { bookRows, diagnoseBook } from './bookSourceCheck'
import { diagnoseComic, diagnosticRows } from './comicDiagnostics'
import { batchLimit, newReport, rememberCheck, requestLimit, type CheckKind, type CheckReport, type CheckTarget } from './sourceChecks'

const props = defineProps<{ kind: CheckKind; targets: CheckTarget[] }>()
const emit = defineEmits<{ close: [] }>()
const keyword = ref('测试')
const sample = ref('')
const running = ref(false)
const message = ref('')
const single = props.targets.length === 1
const book = props.kind === 'book'
const listen = props.kind === 'listen'
const title = single ? props.targets[0].name + (book ? ' · 小说源诊断' : listen ? ' · 听书源诊断' : ' · 漫画源诊断') : '批量诊断 · ' + props.targets.length + ' 个源'
const budget = requestLimit(props.targets.length, false)
const canStart = computed(() => !running.value && props.targets.length > 0 && props.targets.length <= batchLimit)
const reports = ref<(CheckReport & { before?: ReturnType<typeof rememberCheck> })[]>([])
const states = { pass:'通过', fail:'失败', skip:'跳过', waiting:'未检测', running:'检测中' }
let controller: AbortController | undefined
onBeforeUnmount(() => controller?.abort())

async function start(inspect = false) {
  if (!canStart.value || (!inspect && !keyword.value.trim())) return
  const run = controller = new AbortController()
  running.value = true
  reports.value = []
  try {
    for (const target of props.targets) {
      if (run.signal.aborted) break
      message.value = '正在检查 ' + (reports.value.length + 1) + ' / ' + props.targets.length
      reports.value.push(newReport(target, book ? bookRows() : listen ? listenRows() : diagnosticRows()))
      const report = reports.value[reports.value.length - 1]
      const limit = !target.enabled || inspect ? 0 : budget
      if (!target.enabled) report.notice = '已停用，仅检查配置'
      const singleRun = new AbortController()
      const stop = () => singleRun.abort()
      run.signal.addEventListener('abort', stop, { once:true })
      const timer = window.setTimeout(() => singleRun.abort('timeout'), 90000)
      try {
        if (book) await diagnoseBook(report, keyword.value, singleRun.signal, limit)
        else if (listen) await diagnoseListen(report, keyword.value, singleRun.signal, limit)
        else await diagnoseComic(report, keyword.value, single ? sample.value : '', singleRun.signal, limit)
        if (!singleRun.signal.aborted && limit) report.before = rememberCheck(props.kind, report)
      } catch {
        report.notice = '检测中断，请重新检查'
      } finally {
        window.clearTimeout(timer)
        run.signal.removeEventListener('abort', stop)
        if (singleRun.signal.aborted) report.notice = singleRun.signal.reason === 'timeout' ? '达到 90 秒上限' : '已停止'
      }
    }
    message.value = run.signal.aborted ? '已停止' : '检查结束'
  } finally {
    running.value = false
  }
}
</script>

<template>
  <SourceModal :title="title" @close="emit('close')" @submit="start()">
    <template #description>
      查看能力只读取源配置，不请求源站。在线诊断按顺序检查{{ book ? '搜索、发现和首个可读章节' : listen ? '精选、分类、搜索和目录' : '列表和首章，抽查首图、中间页及末页' }}。
      <template v-if="listen">每个源最多请求 4 次，停用源仅检查配置。</template>
      <template v-else>每个源最多 {{ budget }} 次签名与代理请求，停用源仅检查配置。</template>
    </template>
    <div class="diag-inputs">
      <label class="field">搜索词<input v-model="keyword" class="inp" required maxlength="80" :disabled="running" autocomplete="off"></label>
      <label v-if="!book && !listen && single" class="field">漫画 ID（可选）<input v-model="sample" class="inp" maxlength="128" :disabled="running" autocomplete="off"></label>
    </div>
    <p v-if="!single && !reports.length" class="mt-3 text-sm text-dim">{{ targets.map(t => t.name).join('、') }}</p>
    <p v-if="targets.length > batchLimit" role="alert">每次最多选择 {{ batchLimit }} 个源，请减少选择数量。</p>
    <details v-for="report in reports" :key="report.target.id" class="diag" open>
      <summary>{{ report.target.name }} · {{ new Date(report.at).toLocaleTimeString() }}</summary>
      <p v-if="report.notice" role="status">{{ report.notice }}</p>
      <div v-if="report.abilities.length" class="abilities">
        <template v-for="state in ['已适配','仅浏览','未适配','未声明']" :key="state">
          <p v-if="report.abilities.some(c => c.state === state)">
            <b>{{ state === '仅浏览' ? '前台仅浏览' : state }}</b> {{ report.abilities.filter(c => c.state === state).map(c => c.title).join('、') }}
          </p>
        </template>
        <small>接口按规则或脚本声明判断，实际可用性以在线诊断为准。</small>
      </div>
      <p v-if="report.before" class="text-sm text-dim">
        对比上次诊断（{{ new Date(report.before.at).toLocaleString() }}） · {{ report.before.revision === report.revision ? '源文件未变' : '源文件已变更' }}
      </p>
      <ol class="diag-list">
        <li v-for="row in report.rows.filter(r => r.status !== 'waiting')" :key="row.key" :data-status="row.status">
          <span>{{ row.title }}</span>
          <span>{{ row.text }}
            <small v-if="report.before?.rows[row.key]?.elapsed != null" class="block">
              上次{{ states[report.before.rows[row.key].status] }} · {{ report.before.rows[row.key].elapsed }} ms
            </small>
          </span>
          <small v-if="row.elapsed != null">{{ row.elapsed }} ms</small>
        </li>
      </ol>
    </details>
    <template #footer>
      <span role="status">{{ message }}</span>
      <span class="src-spacer"></span>
      <button type="button" class="btn" @click="emit('close')">关闭</button>
      <button v-if="running" type="button" class="btn" @click="controller?.abort()">停止</button>
      <template v-else>
        <button type="button" class="btn" :disabled="!canStart" @click="start(true)">查看能力</button>
        <button type="submit" class="btn src-primary" :disabled="!canStart || !keyword.trim()">开始诊断</button>
      </template>
    </template>
  </SourceModal>
</template>

<style scoped>
.diag-inputs { display:flex; flex-wrap:wrap; gap:12px }
.diag-inputs label { min-width:0; flex:1 1 12rem }
.diag { margin-top:16px; overflow-wrap:anywhere }
.diag summary { font-weight:600; cursor:pointer }
.abilities { font-size:14px; margin-block:10px; line-height:1.8 }
.abilities b { display:inline-block; min-width:5em }
.diag-list { list-style:none; margin:12px 0 0; padding:0; font-size:14px }
.diag-list li { display:grid; grid-template-columns:5em 1fr auto; gap:6px; padding:8px 0; border-top:1px solid var(--line, #8883) }
small { align-self:center; font-variant-numeric:tabular-nums; color:var(--dim) }
[data-status="skip"] { opacity:.74 }
[data-status="pass"] span:nth-child(2)::before { content:'✓ '; color:#15976a }
[data-status="fail"] span:nth-child(2) { color:var(--danger,#cf4141) }
[data-status="running"] { font-weight:600 }
</style>
