<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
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
import { fmtSize } from '@/lib/format'
import Sparkline from '@/components/Sparkline.vue'

interface Node {
  id: number
  name: string
  note: string | null
  last_seen: number | null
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
]

const metric = ref<(typeof METRICS)[number]['id']>('cpu')
const hours = ref(1)

let timer: number | undefined

const online = (n: Node) => !!n.last_seen && now.value - n.last_seen < 180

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

async function loadNodes() {
  try {
    const d = await api<{ nodes: Node[] }>('/api/monitor/nodes')
    nodes.value = d.nodes
    now.value = Math.floor(Date.now() / 1000)
    err.value = ''
    if (active.value) {
      active.value = d.nodes.find((n) => n.id === active.value!.id) ?? null
    }
  } catch (e) {
    err.value = e instanceof Error ? e.message : '读取失败'
  } finally {
    loading.value = false
  }
}

async function loadRecords() {
  const n = active.value
  if (!n) return
  loadingRec.value = true
  try {
    const d = await api<{ records: Rec[] }>(`/api/monitor/records?id=${n.id}&hours=${hours.value}`)
    records.value = d.records
  } catch {
    records.value = []
  } finally {
    loadingRec.value = false
  }
}

function open(n: Node) {
  active.value = active.value?.id === n.id ? null : n
}

watch([active, hours], loadRecords)

onMounted(() => {
  loadNodes()
  timer = window.setInterval(loadNodes, 30_000)
})

onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <div class="space-y-5">
    <section class="card p-5">
      <div class="flex flex-wrap items-center gap-3">
        <div class="min-w-0 flex-1">
          <h1 class="text-[21px] font-extrabold">服务器</h1>
          <p class="mt-1 text-[13.5px] text-dim">探针每分钟上报一次，30 秒自动刷新。</p>
        </div>
        <span class="chip">{{ nodes.filter(online).length }} / {{ nodes.length }} 在线</span>
        <button class="btn btn-ghost btn-sm" @click="loadNodes">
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
          <span class="chip" :class="online(n) ? 'text-ok' : 'text-faint'">
            <i class="size-1.5 rounded-full" :class="online(n) ? 'bg-ok' : 'bg-faint'"></i>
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
          <span class="ml-auto text-faint">运行 {{ uptimeText(n.uptime) }}</span>
        </div>
      </article>
    </div>

    <!-- 选中节点的趋势图 -->
    <section v-if="active" class="card p-5">
      <div class="mb-4 flex flex-wrap items-center gap-3">
        <h2 class="h-sec">{{ active.name }} · 趋势</h2>
        <div class="ml-auto flex flex-wrap gap-1.5">
          <button
            v-for="m in METRICS"
            :key="m.id"
            class="chip"
            :class="{ on: metric === m.id }"
            @click="metric = m.id"
          >
            {{ m.label }}
          </button>
        </div>
      </div>

      <div class="mb-3 flex flex-wrap items-center gap-2">
        <button
          v-for="r in RANGES"
          :key="r.hours"
          class="chip"
          :class="{ on: hours === r.hours }"
          @click="hours = r.hours"
        >
          {{ r.label }}
        </button>
        <span class="ml-auto text-[12.5px] text-faint">
          峰值 {{ isPercent ? peak.toFixed(1) + '%' : fmtSize(peak) + '/s' }}
        </span>
      </div>

      <div v-if="loadingRec" class="skel h-[140px]"></div>
      <Sparkline v-else :values="series" :max="isPercent ? 100 : undefined" />
    </section>
  </div>
</template>

<style scoped>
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
