<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { DatabaseBackup, LockKeyhole, Loader2, RefreshCw, Settings2 } from 'lucide-vue-next'
import { api, ApiError, post } from '@/lib/api'
import { toast } from '@/lib/toast'
import { confirmDialog } from '@/lib/confirm'
import { BACKUP_MODULES, type BackupModule } from '@shared/maintenance/backup'
import { defaults, type BackupSettings, type BackupStatus, type Manifest, type Progress } from '@shared/maintenance/jobs'
import BackupAction from './BackupAction.vue'

const emit = defineEmits<{ unauthorized: []; refresh: [] }>()
const root = '/api/maintenance/backup'
const origins = { manual: '手动备份', auto: '自动备份', safety: '安全还原点' }
const time = (at: number) => new Date(at).toLocaleString('zh-CN', { hour12: false })
const size = (bytes: number) => bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MiB' : Math.ceil(bytes / 1024) + ' KiB'
const view = ref<BackupStatus>()
const form = ref({ ...defaults })
const manualImages = ref(false)
const action = ref<{ manifest: Manifest; deleting: boolean }>()
const error = ref('')
const busy = ref('')
const paused = ref(false)
const job = computed(() => view.value?.job)
const ready = computed(() => view.value?.configured && view.value.bound)
const locked = computed(() => !!busy.value || job.value?.active)
const dirty = computed(() => JSON.stringify(form.value) !== JSON.stringify(view.value?.settings))
const lifetime = new AbortController()
const options = { signal: lifetime.signal, cache: 'no-store' } as const
let timer: ReturnType<typeof setTimeout> | undefined
let polls = 0

async function load(more = false) {
  const cursor = more && view.value?.cursor
  const data = await api<BackupStatus>(root + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''), options)
  if (!view.value || !dirty.value) form.value = { ...data.settings }
  if (cursor && view.value) data.entries = [...view.value.entries, ...data.entries]
  view.value = data
}

function schedule() {
  clearTimeout(timer)
  if (lifetime.signal.aborted || !job.value?.active || paused.value) return
  if (polls >= 180) {
    paused.value = true
    return
  }
  timer = setTimeout(() => {
    polls++
    void run('poll')
  }, job.value.automated ? 3000 : 1200)
}

async function update(next: Progress | null) {
  if (!view.value) return
  if (next?.id !== job.value?.id) polls = 0
  view.value.job = next
  if (!next?.active) {
    emit('refresh')
    await load()
  }
}

type Operation = 'load' | 'more' | 'settings' | 'test' | 'poll' | 'cancel' | 'start' | 'delete' | 'restore' | 'preview'
async function run(op: Operation, payload?: { id: string; deleting?: boolean; modules?: BackupModule[]; password?: string }) {
  if (busy.value) return
  busy.value = op
  clearTimeout(timer)
  error.value = ''
  try {
    if (op === 'load' || op === 'more') {
      await load(op === 'more')
      paused.value = false
      polls = 0
    } else if (op === 'settings' && view.value) {
      const saved = await post<BackupSettings>(root + '/settings', form.value, options)
      view.value.settings = saved
      form.value = { ...saved }
      toast('备份设置已保存', 'ok')
    } else if (op === 'test') {
      await post(root + '/test', {}, options)
      toast('加密写入、读取与清理测试通过', 'ok')
    } else if (op === 'preview' && payload) {
      const manifest = await api<Manifest>(root + '/preview?id=' + encodeURIComponent(payload.id), options)
      action.value = { manifest, deleting: !!payload.deleting }
    } else if (op === 'delete' && payload) {
      await post(root + '/delete', payload, options)
      action.value = undefined
      toast('已删除备份', 'ok')
      emit('refresh')
      await load()
    } else if (op === 'start' || op === 'restore') {
      const result = await post<{ job: Progress | null }>(root + '/' + op,
        op === 'start' ? { images: manualImages.value } : payload, options)
      action.value = undefined
      paused.value = false
      await update(result.job)
    } else if (job.value?.active) {
      const id = job.value.id
      if (op === 'cancel') {
        const yes = await confirmDialog({
          title: '停止当前任务？', text: '取消不会撤销已完成的数据操作。', okText: '停止任务', danger: true,
        })
        if (!yes || lifetime.signal.aborted) return
      }
      const result = op === 'poll' && job.value.automated
        ? await api<{ job: Progress | null }>(root + '/job', options)
        : await post<{ job: Progress | null }>(root + (op === 'cancel' ? '/cancel' : '/advance'), { id }, options)
      await update(result.job)
    }
  } catch (e) {
    if (lifetime.signal.aborted) return
    if (job.value?.active) paused.value = true
    if (e instanceof ApiError && e.status === 401) emit('unauthorized')
    else error.value = e instanceof ApiError ? e.message : '请求失败，请检查网络后刷新。'
  } finally {
    busy.value = ''
    schedule()
  }
}

function confirmAction(modules: BackupModule[], password: string) {
  if (!action.value) return
  const { manifest: { id }, deleting } = action.value
  if (deleting) void run('delete', { id, password })
  else void run('restore', { id, modules, password })
}

onMounted(() => run('load'))
onBeforeUnmount(() => {
  clearTimeout(timer)
  lifetime.abort()
})
</script>

<template>
  <div class="maint-stack">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="h-sec">备份与恢复</h3>
      <button class="btn btn-sm btn-ghost" :disabled="!!busy" @click="run('load')">
        <RefreshCw class="size-4" :class="{ 'animate-spin': busy === 'load' }" />刷新
      </button>
    </header>
    <p v-if="error && !action" role="alert" class="text-sm text-err">{{ error }}</p>
    <p v-if="!view && busy" role="status" class="text-sm text-dim">正在读取备份记录…</p>
    <template v-if="view">
      <section v-if="job" class="card space-y-2 p-4 text-sm">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <strong>{{ job.restore ? '恢复任务' : '备份任务' }} · {{ time(job.at) }}</strong>
          <div v-if="job.active" class="flex flex-wrap gap-2">
            <button v-if="paused" class="btn btn-sm" :disabled="!!busy" @click="run('load')">
              {{ job.automated ? '继续查询' : '继续执行' }}
            </button>
            <button class="btn btn-sm btn-ghost" :disabled="!!busy" @click="run('cancel')">取消任务</button>
          </div>
        </div>
        <p role="status" class="flex items-center gap-2" :class="job.error ? 'text-err' : job.active ? 'text-primary' : 'text-ok'">
          <Loader2 v-if="job.active && !paused" class="size-4 animate-spin" />{{ job.message }}
        </p>
        <p v-if="job.active" class="text-dim">
          {{ job.automated ? '任务在后台运行，可离开此页。' : '当前任务由页面分步执行，请保持此页打开。' }}
          {{ paused ? '页面已暂停请求，可手动继续。' : '' }}
        </p>
        <p v-for="warning in job.warnings" :key="warning" class="text-warn">{{ warning }}</p>
      </section>
      <section class="card maint-box">
        <div class="maint-row">
          <div>
            <h4 class="maint-title"><DatabaseBackup />手动备份</h4>
            <p class="maint-note">备份站点数据及接入凭据，默认只保存图片索引。</p>
          </div>
          <label><input v-model="manualImages" type="checkbox" :disabled="locked" /> 包含 R2 原图和缩略图</label>
          <button class="btn btn-sm" :disabled="!ready || locked" @click="run('start')">
            {{ busy === 'start' ? '正在启动…' : '立即备份' }}
          </button>
        </div>
        <p v-if="manualImages" class="maint-note">备份图片会增加 R2 读写和存储用量，外部图床文件不包含在内。</p>
        <details class="maint-inline">
          <summary>查看备份范围</summary>
          <p class="maint-note">{{ BACKUP_MODULES.map(item => item.label).join('、') }}。请妥善保管密钥和备份访问权限。</p>
        </details>
      </section>
      <details class="card maint-fold" :open="!ready">
        <summary>
          <span class="maint-title"><LockKeyhole />R2 加密存储</span>
          <span class="maint-state" :class="{ 'text-warn': !ready }">{{ ready ? '已就绪' : '需配置' }}</span>
        </summary>
        <div class="maint-row mt-2">
          <div>
            <p>图床桶{{ view.bound ? '已绑定' : '未绑定' }} · 密钥{{ view.configured ? '已设置' : '未设置' }} · 后台任务{{ view.workflow ? '已绑定' : '未绑定' }}</p>
            <p class="maint-note">请单独保管密钥，丢失后无法恢复。读写测试会写入并删除一个临时加密文件。</p>
          </div>
          <button class="btn btn-sm btn-ghost" :disabled="locked || !ready" @click="run('test')">
            {{ busy === 'test' ? '测试中…' : '测试读写' }}
          </button>
        </div>
        <p v-if="!ready" class="text-warn mt-2">绑定 IMG_BUCKET，并在 Worker 密钥 BACKUP_SECRET 中填写独立生成的 64 位随机十六进制字符串。</p>
      </details>
      <details class="card maint-fold">
        <summary>
          <span class="maint-title"><Settings2 />自动备份</span>
          <span class="maint-state">{{ dirty ? '未保存' : view.settings.enabled ? '已开启 · 保留 ' + view.settings.keep + ' 份' : '已关闭' }}</span>
        </summary>
        <form class="mt-3 grid gap-3" @submit.prevent="run('settings')">
          <p v-if="!view.workflow" class="text-warn">自动备份需要绑定 BACKUP_WORKFLOW。手动任务可由当前页面分步执行。</p>
          <fieldset :disabled="locked" class="grid gap-3 sm:grid-cols-3">
            <label class="field">频率
              <select v-model="form.frequency" class="inp">
                <option value="day">每天</option><option value="week">每周一</option><option value="month">每月 1 日</option>
              </select>
            </label>
            <label class="field">执行时间（北京时间）
              <select v-model="form.hour" class="inp">
                <option v-for="n in 24" :key="n" :value="n - 1">{{ String(n - 1).padStart(2, '0') }}:00</option>
              </select>
            </label>
            <label class="field">自动备份保留份数
              <input v-model.number="form.keep" class="inp" type="number" min="1" max="30" required />
            </label>
            <label class="sm:col-span-3"><input v-model="form.images" type="checkbox" /> 包含 R2 原图和缩略图</label>
            <label class="sm:col-span-3"><input v-model="form.enabled" type="checkbox"
              :disabled="!form.enabled && (!ready || !view.workflow)" /> 开启自动备份</label>
          </fieldset>
          <button class="btn btn-sm" :disabled="locked || !dirty || (form.enabled && (!view.workflow || !ready))">保存备份设置</button>
        </form>
      </details>
      <section class="card maint-box">
        <h4 class="maint-title">备份记录 <span class="maint-state">{{ view.entries.length }}{{ view.cursor ? '+' : '' }} 份</span></h4>
        <p v-if="view.entries.length" class="maint-note mb-3">手动备份需自行删除，安全还原点保留最近 3 份。恢复图片时只补缺失文件。</p>
        <p v-if="!view.entries.length" class="py-3 text-dim">{{ ready ? '暂无可用备份。' : '存储和密钥就绪后即可查看备份。' }}</p>
        <ul>
          <li v-for="entry in view.entries" :key="entry.id" class="flex flex-wrap items-center justify-between gap-2 border-t border-line py-3">
            <div>
              <strong>{{ origins[entry.origin] }}</strong> · {{ time(entry.at) }}
              <p class="mt-1 text-dim">{{ size(entry.bytes) }} · {{ entry.imageCount }} 个图片文件</p>
            </div>
            <div class="maint-actions">
              <button class="btn btn-sm btn-soft" :disabled="locked || !ready" @click="run('preview', { id: entry.id })">预览与恢复</button>
              <button class="btn btn-sm btn-ghost" :disabled="locked || !ready" @click="run('preview', { id: entry.id, deleting: true })">删除</button>
            </div>
          </li>
        </ul>
        <button v-if="view.cursor" class="btn btn-sm btn-ghost" :disabled="locked" @click="run('more')">加载更多</button>
      </section>
    </template>
    <BackupAction v-if="action" :manifest="action.manifest" :deleting="action.deleting" :busy="!!busy" :error="error"
      @close="action = undefined; error = ''" @confirm="confirmAction" />
  </div>
</template>
