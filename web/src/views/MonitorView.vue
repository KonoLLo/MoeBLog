<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Cpu,
  HardDrive,
  MemoryStick,
  RefreshCw,
  Server,
} from 'lucide-vue-next'
import { api } from '@/lib/api'
import { RequestScope } from '@/lib/abort'
import { fmtAgo, fmtSize } from '@/lib/format'
import Sparkline from '@/components/Sparkline.vue'

interface Node {
  id: number
  name: string
  note: string | null
  last_seen: number | null
  interval_sec?: number
  ts: number | null
  cpu: number | null
  load1: number | null
  load5: number | null
  load15: number | null
  mem_used: number | null
  mem_total: number | null
  swap_used: number | null
  swap_total: number | null
  disk_used: number | null
  disk_total: number | null
  net_in: number | null
  net_out: number | null
  uptime: number | null
}
interface Rec {
  ts: number
  cpu: number | null
  load1: number | null
  mem_used: number | null
  mem_total: number | null
  disk_used: number | null
  disk_total: number | null
  net_in: number | null
  net_out: number | null
}

const nodes = ref<Node[]>([])
const loading = ref(true)
const err = ref('')
const now = ref(Math.floor(Date.now() / 1000))

const active = ref<Node | null>(null)
const records = ref<Rec[]>([])
const loadingRec = ref(false)
const recordsErr = ref('')

const METRICS = [
  { id: 'cpu', label: 'CPU', unit: '%' },
  { id: 'mem', label: '内存', unit: '%' },
  { id: 'disk', label: '磁盘', unit: '%' },
  { id: 'net_in', label: '下载', unit: 'B/s' },
  { id: 'net_out', label: '上传', unit: 'B/s' },
] as const
const RANGES = [
  { hours: 1, label: '1 小时' },
  { hours: 6, label: '6 小时' },
  { hours: 24, label: '24 小时' },
  { hours: 168, label: '7 天' },
]

const metric = ref<(typeof METRICS)[number]['id']>('cpu')
const hours = ref(1)

let timer: number | undefined

// 保持旧探针 180 秒判定；120 秒探针额外容纳 60 秒的正常间隔。
const online = (n: Node) => !!n.last_seen && now.value - n.last_seen < 120 + Math.min(120, Math.max(60, n.interval_sec ?? 60))

const pct = (used: number | null, total: number | null) =>
  used != null && total ? Math.min(100, Math.round((used / total) * 100)) : 0

const uptimeText = (sec: number | null) => {
  if (!sec) return '—'
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  return d ? `${d} 天 ${h} 小时` : `${h} 小时`
}

const series = computed(() => {
  const key = metric.value
  return records.value.map((r) => {
    if (key === 'cpu') return r.cpu ?? 0
    if (key === 'mem') return pct(r.mem_used, r.mem_total)
    if (key === 'disk') return pct(r.disk_used, r.disk_total)
    return (r[key] ?? 0) as number
  })
})

const isPercent = computed(() => metric.value === 'cpu' || metric.value === 'mem' || metric.value === 'disk')
const peak = computed(() => (series.value.length ? Math.max(...series.value) : 0))

/** 记录不一定按时间排好，取 ts 最大那条当「当前」 */
const latest = computed(() =>
  records.value.length ? records.value.reduce((a, b) => (b.ts > a.ts ? b : a)) : null,
)
const latestText = computed(() => {
  const r = latest.value
  if (!r) return '—'
  const key = metric.value
  const v =
    key === 'mem' ? pct(r.mem_used, r.mem_total) : key === 'disk' ? pct(r.disk_used, r.disk_total) : (r[key] ?? 0)
  return isPercent.value ? Number(v).toFixed(1) + '%' : fmtSize(Number(v)) + '/s'
})

const agoText = (ts: number | null) => (ts ? `上报 ${fmtAgo(ts)}` : '从未上报')

const nodesScope = new RequestScope()
const recordsScope = new RequestScope()

async function loadNodes() {
  const signal = nodesScope.next()
  try {
    const d = await api<{ nodes: Node[] }>('/api/monitor/nodes', { signal })
    if (signal.aborted) return
    nodes.value = d.nodes
    now.value = Math.floor(Date.now() / 1000)
    err.value = ''
    if (active.value) {
      active.value = d.nodes.find((n) => n.id === active.value!.id) ?? null
    }
  } catch (e) {
    if (signal.aborted) return
    err.value = e instanceof Error ? e.message : '读取失败'
  } finally {
    if (!signal.aborted) loading.value = false
  }
  return signal
}

async function loadRecords() {
  const n = active.value
  if (!n) return
  const signal = recordsScope.next()
  loadingRec.value = true
  recordsErr.value = ''
  try {
    const d = await api<{ records: Rec[] }>(`/api/monitor/records?id=${n.id}&hours=${hours.value}`, { signal })
    if (!signal.aborted) records.value = d.records
  } catch (e) {
    if (!signal.aborted) {
      records.value = []
      recordsErr.value = e instanceof Error ? e.message : '读取趋势失败'
    }
  } finally {
    if (!signal.aborted) loadingRec.value = false
  }
}

function open(n: Node) {
  active.value = active.value?.id === n.id ? null : n
}

// 节点列表会创建新对象，只有采样时间或查询范围变化才需要更新图表。
let lastLongRefresh = 0
watch([() => active.value?.id, () => active.value?.last_seen, hours], ([id, , range], [previousId, , previousRange]) => {
  if (!id) { recordsScope.abort(); records.value = []; recordsErr.value = ''; return }
  // 七天查询较重，只在切换时立即读；持续观看时最多每15分钟一次。
  if (range === 168 && id === previousId && range === previousRange && Date.now() - lastLongRefresh < 900_000) return
  if (range === 168) lastLongRefresh = Date.now()
  void loadRecords()
})
async function manualRefresh() {
  const previousRecords = recordsScope.signal
  if (hours.value === 168 && active.value) lastLongRefresh = Date.now()
  const signal = await loadNodes()
  await nextTick()
  if (signal && !signal.aborted && active.value && recordsScope.signal === previousRecords) await loadRecords()
}

function syncPolling() {
  clearInterval(timer)
  if (document.hidden) return
  void loadNodes()
  timer = window.setInterval(loadNodes, 45_000)
}

onMounted(() => {
  document.addEventListener('visibilitychange', syncPolling)
  syncPolling()
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', syncPolling)
  clearInterval(timer)
  nodesScope.abort()
  recordsScope.abort()
})
</script>

<template>
  <div class="space-y-5">
    <section class="card p-5">
      <div class="tool-heading flex flex-wrap items-center gap-3">
        <div class="min-w-0 flex-1">
          <h1 class="text-[length:var(--type-large-title)] font-bold leading-tight tracking-tight">服务器</h1>
          <p class="mt-1 text-[13.5px] text-dim">探针默认每分钟上报，可设置 60–120 秒；45 秒自动刷新，七天趋势每 15 分钟刷新。</p>
        </div>
        <span class="chip">{{ nodes.filter(online).length }} / {{ nodes.length }} 在线</span>
        <button class="btn btn-ghost btn-sm" @click="manualRefresh">
          <RefreshCw class="size-4" :class="{ 'animate-spin': loading }" />刷新
        </button>
      </div>
    </section>

    <div v-if="loading" class="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div v-for="i in 2" :key="i" class="skel h-44 !rounded-lg"></div>
    </div>

    <div v-else-if="err" class="card empty">{{ err }}</div>

    <div v-else-if="!nodes.length" class="card empty">
      还没有节点
      <span class="text-[12.5px]">在后台「监控」里添加一台，复制安装命令到服务器上跑一遍即可。</span>
    </div>

    <div v-else class="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <article
        v-for="n in nodes"
        :key="n.id"
        class="card node"
        :class="{ on: active?.id === n.id }"
        @click="open(n)"
      >
        <div class="flex items-center gap-2.5">
          <span class="grid size-9 shrink-0 place-items-center rounded-[var(--r-s)] bg-primary-soft text-primary-deep">
            <Server class="size-4" />
          </span>
          <div class="min-w-0 flex-1">
            <div class="truncate text-[15.5px] font-extrabold">{{ n.name }}</div>
            <div class="truncate text-[12.5px] text-faint">{{ n.note || '—' }}</div>
          </div>
          <span class="chip" :class="online(n) ? 'st-on' : 'st-off'">
            <i class="size-1.5 rounded-full" :class="online(n) ? 'bg-ok' : 'bg-err'"></i>
            {{ online(n) ? '在线' : '离线' }}
          </span>
        </div>

        <div v-if="n.ts" class="mt-4 space-y-2.5">
          <div class="meter">
            <span><Cpu class="size-3.5" />CPU</span>
            <div class="bar"><i :style="{ width: pct(n.cpu, 100) + '%' }"></i></div>
            <b>{{ n.cpu != null ? n.cpu.toFixed(1) + '%' : '—' }}</b>
          </div>
          <div class="meter">
            <span><MemoryStick class="size-3.5" />内存</span>
            <div class="bar"><i :style="{ width: pct(n.mem_used, n.mem_total) + '%' }"></i></div>
            <b>{{ pct(n.mem_used, n.mem_total) }}%</b>
          </div>
          <div class="meter">
            <span><HardDrive class="size-3.5" />磁盘</span>
            <div class="bar"><i :style="{ width: pct(n.disk_used, n.disk_total) + '%' }"></i></div>
            <b>{{ pct(n.disk_used, n.disk_total) }}%</b>
          </div>
        </div>
        <div v-else class="empty !py-8">还没有上报过数据</div>

        <div v-if="n.ts" class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-dim">
          <span class="inline-flex items-center gap-1">
            <ArrowDown class="size-3.5 text-ok" />{{ fmtSize(n.net_in ?? 0) }}/s
          </span>
          <span class="inline-flex items-center gap-1">
            <ArrowUp class="size-3.5 text-primary" />{{ fmtSize(n.net_out ?? 0) }}/s
          </span>
          <span class="inline-flex items-center gap-1"><Activity class="size-3.5" />负载 {{ n.load1 ?? '—' }}</span>
          <span class="ml-auto text-faint">运行 {{ uptimeText(n.uptime) }} · {{ agoText(n.last_seen) }}</span>
        </div>
      </article>
    </div>

    <!-- 选中节点的趋势图 -->
    <section v-if="active" class="card p-5">
      <div class="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <h2 class="h-sec">{{ active.name }} · 趋势</h2>
        <div class="grid grid-cols-5 gap-1.5 sm:ml-auto sm:flex sm:flex-wrap">
          <button
            v-for="m in METRICS"
            :key="m.id"
            class="chip min-w-0 justify-center !px-1 sm:!px-3"
            :aria-pressed="metric === m.id"
            :class="{ on: metric === m.id }"
            @click="metric = m.id"
          >
            {{ m.label }}
          </button>
        </div>
      </div>

      <div class="mb-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div class="grid grid-cols-4 gap-1.5 sm:flex sm:flex-wrap">
          <button
            v-for="r in RANGES"
            :key="r.hours"
            class="chip min-w-0 justify-center !px-1 sm:!px-3"
            :aria-pressed="hours === r.hours"
            :class="{ on: hours === r.hours }"
            @click="hours = r.hours"
          >
            {{ r.label }}
          </button>
        </div>
        <span class="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-faint">
          <span>当前 <b class="num text-text">{{ latestText }}</b></span>
          <span>峰值 <b class="num text-text">{{ isPercent ? peak.toFixed(1) + '%' : fmtSize(peak) + '/s' }}</b></span>
        </span>
      </div>

      <div v-if="loadingRec" class="skel h-[140px]"></div>
      <div v-else-if="recordsErr" class="empty" role="alert">{{ recordsErr }}</div>
      <template v-else>
        <Sparkline :values="series" :max="isPercent ? 100 : undefined" />
        <p class="mt-2 text-[12.5px] text-faint">
          采样范围 {{ hours }} 小时 · {{ records.length }} 个采样点
        </p>
      </template>
    </section>
  </div>
</template>

<style scoped>
/* 状态色不能为了主题让路：在线用绿、离线用红，底色跟着淡一档，色弱也分得开 */
.st-on {
  color: var(--ok);
  border-color: color-mix(in oklch, var(--ok) 45%, var(--line));
  background: var(--ok-soft);
}
.st-off {
  color: var(--err);
  border-color: color-mix(in oklch, var(--err) 45%, var(--line));
  background: color-mix(in oklch, var(--err) 12%, var(--surface));
}

.node {
  padding: 18px 20px;
  cursor: pointer;
  transition: transform 0.28s var(--ease-out), border-color 0.2s ease;
}
.node:hover {
  transform: translateY(-3px);
  border-color: var(--primary);
}
.node.on {
  border-color: var(--primary);
  background: color-mix(in oklch, var(--primary-soft) 35%, var(--surface));
}

.meter {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
  color: var(--dim);
}
.meter > span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  width: 62px;
  flex: none;
}
.meter b {
  width: 48px;
  flex: none;
  text-align: right;
  font-weight: 800;
  color: var(--text);
}

.bar {
  height: 8px;
  flex: 1;
  overflow: hidden;
  border-radius: 99px;
  background: var(--surface-3);
}
.bar i {
  display: block;
  height: 100%;
  border-radius: 99px;
  background: linear-gradient(90deg, var(--primary), var(--accent));
  transition: width 0.5s var(--ease-out);
}
</style>
