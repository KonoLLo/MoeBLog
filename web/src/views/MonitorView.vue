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
import Sparkline from '@/features/monitor/Sparkline.vue'
import { appendSample } from '@/features/monitor/trend'
import { publicAssetUrl } from '@/lib/assets'
import { useSiteConfig } from '@/lib/siteConfig'

interface Node {
  id: number
  name: string
  note: string | null
  last_seen: number | null
  previous_ts?: number | null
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
let sampledAt = 0
let sampleStep = 0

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

const POLL_MS = 45_000
let timer: number | undefined
let nextPoll = 0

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
  nextPoll = Date.now() + POLL_MS
  clearTimeout(timer)
  if (!document.hidden) timer = window.setTimeout(syncPolling, POLL_MS)
  const signal = nodesScope.next()
  try {
    const d = await api<{ nodes: Node[]; sampledAt?: number }>('/api/monitor/nodes', { signal })
    if (signal.aborted) return
    nodes.value = d.nodes
    sampledAt = d.sampledAt ?? 0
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
    const d = await api<{ records: Rec[]; step?: number }>(`/api/monitor/records?id=${n.id}&hours=${hours.value}`, { signal })
    if (!signal.aborted) {
      records.value = d.records
      sampleStep = d.step ?? 0
    }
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
  const node = active.value
  if (range !== 168 && id === previousId && range === previousRange && !loadingRec.value && node?.ts != null) {
    const updated = appendSample<Rec>(records.value, { ...node, ts: node.ts }, sampledAt, range, sampleStep)
    if (updated) {
      records.value = updated
      return
    }
  }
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
  clearTimeout(timer)
  if (document.hidden) return
  // 短暂切换标签页不重置间隔，超过刷新时间后回到页面立即取一次。
  const delay = nextPoll - Date.now()
  if (delay > 0) timer = window.setTimeout(syncPolling, delay)
  else void loadNodes()
}

onMounted(() => {
  document.addEventListener('visibilitychange', syncPolling)
  syncPolling()
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', syncPolling)
  clearTimeout(timer)
  nodesScope.abort()
  recordsScope.abort()
})
// Decorative assets only: use the existing public/ CDN policy, then fall back locally.
const monitorConfig = useSiteConfig()
const failedArtwork = ref(new Set<string>())
function artworkUrl(node: Node, index: number, kind: 'banner' | 'avatar'): string {
  void monitorConfig.value.asset_cdn_base
  const name = node.name.toLowerCase()
  const theme = name === 'rainyun-hk' ? 'hk' : name === 'rainyun-us' ? 'us' : index % 2 ? 'us' : 'hk'
  const local = '/deco/monitor/' + theme + '-' + kind + '.webp'
  const url = publicAssetUrl(local)
  return failedArtwork.value.has(url) ? local : url
}
function artworkError(event: Event) {
  const url = (event.currentTarget as HTMLImageElement).getAttribute('src')
  if (url && /^https?:\/\//i.test(url)) failedArtwork.value.add(url)
}
</script>
<template>
  <div class="monitor-moe">
    <section class="monitor-panel monitor-hero">
      <div class="hero-main">
        <span class="hero-eyebrow">✦ KLeinBlog · 节点观测</span>
        <h1 class="hero-title"><span aria-hidden="true">✦</span> 服务器看板</h1>
        <p class="hero-note">探针默认每分钟上报，可设置 60–120 秒；页面可见时 45 秒自动刷新，七天趋势每 15 分钟刷新。</p>
      </div>
      <div class="hero-actions">
        <span class="monitor-pill live-summary">
          <i aria-hidden="true" :class="{ quiet: !nodes.some(online) }"></i>
          <strong>{{ nodes.filter(online).length }} / {{ nodes.length }}</strong> 在线
        </span>
        <span class="monitor-pill timer-pill"><Activity class="size-3.5" />45s 自动同步</span>
        <button class="btn btn-ghost btn-sm monitor-refresh" @click="manualRefresh">
          <RefreshCw class="size-4" :class="{ 'animate-spin': loading }" />刷新状态
        </button>
      </div>
    </section>

    <div v-if="loading" class="monitor-grid" aria-busy="true">
      <div v-for="i in 2" :key="i" class="monitor-panel node-skeleton">
        <div class="skel h-32"></div>
        <div class="p-4 space-y-4">
          <div class="skel h-10 w-2/3"></div>
          <div class="skel h-24"></div>
          <div class="skel h-8"></div>
        </div>
      </div>
    </div>

    <div v-else-if="err" class="monitor-panel empty" role="alert">{{ err }}</div>

    <div v-else-if="!nodes.length" class="monitor-panel empty">
      <Server class="size-8 text-primary" aria-hidden="true" />
      还没有节点
      <span class="text-[12.5px]">在后台「监控」里添加一台，复制安装命令到服务器上跑一遍即可。</span>
    </div>

    <div v-else class="monitor-grid">
      <article
        v-for="(n, index) in nodes"
        :key="n.id"
        class="monitor-panel node"
        :class="{
          on: active?.id === n.id,
          'node-hk': n.name.toLowerCase() === 'rainyun-hk',
          'node-us': n.name.toLowerCase() === 'rainyun-us',
        }"
        role="button"
        tabindex="0"
        :aria-pressed="active?.id === n.id"
        @click="open(n)"
        @keydown.enter.prevent="open(n)"
        @keydown.space.prevent="open(n)"
      >
        <div class="node-banner">
          <img class="node-art" :src="artworkUrl(n, index, 'banner')" alt="" aria-hidden="true" decoding="async" @error="artworkError" />
          <div class="node-fade" aria-hidden="true"></div>
          <div class="banner-top">
            <div class="banner-tags">
              <span class="node-ribbon">✦ NODE-{{ n.id }}</span>
              <span v-if="active?.id === n.id" class="observing-badge">观测中</span>
            </div>
            <span class="node-status" :class="online(n) ? 'st-on' : 'st-off'">
              <i aria-hidden="true"></i>{{ online(n) ? '在线' : '离线' }}
            </span>
          </div>
        </div>

        <div class="node-body">
          <div class="node-identity">
            <div class="avatar-frame" aria-hidden="true">
              <img class="node-avatar" :src="artworkUrl(n, index, 'avatar')" alt="" decoding="async" @error="artworkError" />
              <i class="avatar-dot" :class="online(n) ? 'bg-ok' : 'bg-err'"></i>
            </div>
            <div class="node-nameplate">
              <h2 class="node-name">{{ n.name }}</h2>
              <p class="node-note">{{ n.note || '—' }}</p>
            </div>
          </div>
          <div class="node-meta">
            <span class="mood-bubble"><span aria-hidden="true">✦</span>{{ agoText(n.last_seen) }}</span>
            <span v-if="n.ts" class="monitor-pill uptime-pill">运行 {{ uptimeText(n.uptime) }}</span>
          </div>

          <div v-if="n.ts" class="meters">
            <div class="meter">
              <div class="meter-heading">
                <span class="meter-label"><Cpu class="size-4" />CPU</span>
                <strong>{{ n.cpu != null ? n.cpu.toFixed(1) + '%' : '—' }}</strong>
              </div>
              <div class="bar" aria-hidden="true"><i :style="{ width: pct(n.cpu, 100) + '%' }"></i></div>
            </div>
            <div class="meter">
              <div class="meter-heading">
                <span class="meter-label">
                  <MemoryStick class="size-4" />内存
                  <small v-if="n.mem_used != null && n.mem_total != null">{{ fmtSize(n.mem_used) }} / {{ fmtSize(n.mem_total) }}</small>
                </span>
                <strong>{{ pct(n.mem_used, n.mem_total) }}%</strong>
              </div>
              <div class="bar" aria-hidden="true"><i :style="{ width: pct(n.mem_used, n.mem_total) + '%' }"></i></div>
            </div>
            <div class="meter">
              <div class="meter-heading">
                <span class="meter-label">
                  <HardDrive class="size-4" />磁盘
                  <small v-if="n.disk_used != null && n.disk_total != null">{{ fmtSize(n.disk_used) }} / {{ fmtSize(n.disk_total) }}</small>
                </span>
                <strong>{{ pct(n.disk_used, n.disk_total) }}%</strong>
              </div>
              <div class="bar" aria-hidden="true"><i :style="{ width: pct(n.disk_used, n.disk_total) + '%' }"></i></div>
            </div>
            <div class="compact-metrics">
              <div class="swap-meter">
                <span>Swap</span>
                <template v-if="n.swap_total != null && n.swap_total > 0">
                  <div class="swap-bar" aria-hidden="true"><i :style="{ width: pct(n.swap_used, n.swap_total) + '%' }"></i></div>
                  <b>{{ n.swap_used != null ? pct(n.swap_used, n.swap_total) + '%' : '—' }}</b>
                </template>
                <b v-else>{{ n.swap_total === 0 ? '未配置' : '—' }}</b>
              </div>
              <span class="load-pill"><Activity class="size-3.5" />负载 <b>{{ n.load1 ?? '—' }}</b><small>/ {{ n.load5 ?? '—' }} / {{ n.load15 ?? '—' }}</small></span>
            </div>
          </div>
          <div v-else class="empty no-metrics">还没有上报过数据</div>

          <div v-if="n.ts" class="telemetry-dock">
            <span class="rate-pill rate-down"><ArrowDown class="size-3.5" />{{ fmtSize(n.net_in ?? 0) }}/s</span>
            <span class="rate-pill rate-up"><ArrowUp class="size-3.5" />{{ fmtSize(n.net_out ?? 0) }}/s</span>
            <span class="telemetry-hint">{{ active?.id === n.id ? '当前观测节点' : '点击查看趋势 ↗' }}</span>
          </div>
        </div>
        <span class="hud-corner hud-left" aria-hidden="true"></span>
        <span class="hud-corner hud-right" aria-hidden="true"></span>
      </article>
    </div>

    <!-- 选中节点的趋势图：原始数据、范围与切换逻辑不变 -->
    <section v-if="active" class="monitor-panel trend-panel">
      <div class="trend-header">
        <div class="trend-identity">
          <span class="trend-symbol" aria-hidden="true"><Activity class="size-6" /></span>
          <div class="min-w-0">
            <p class="hero-eyebrow">✦ 节点趋势 · 真实采样</p>
            <h2 class="trend-title">{{ active.name }} · 观测波形</h2>
          </div>
        </div>
        <div class="range-controls">
          <button
            v-for="r in RANGES"
            :key="r.hours"
            class="monitor-toggle"
            :aria-pressed="hours === r.hours"
            :class="{ on: hours === r.hours }"
            @click="hours = r.hours"
          >
            {{ r.label }}
          </button>
        </div>
      </div>

      <div class="trend-options">
        <div class="metric-controls">
          <button
            v-for="m in METRICS"
            :key="m.id"
            class="monitor-toggle"
            :aria-pressed="metric === m.id"
            :class="{ on: metric === m.id }"
            @click="metric = m.id"
          >
            {{ m.label }}
          </button>
        </div>
        <div class="trend-stats">
          <span>当前 <strong>{{ latestText }}</strong></span>
          <span>峰值 <strong>{{ isPercent ? peak.toFixed(1) + '%' : fmtSize(peak) + '/s' }}</strong></span>
        </div>
      </div>

      <div v-if="loadingRec" class="skel h-[190px]"></div>
      <div v-else-if="recordsErr" class="empty" role="alert">{{ recordsErr }}</div>
      <template v-else>
        <div class="trend-plot"><Sparkline :values="series" :max="isPercent ? 100 : undefined" :height="190" /></div>
        <p class="trend-caption"><span class="chart-key"></span>采样范围 {{ hours }} 小时 · {{ records.length }} 个采样点</p>
      </template>
    </section>

    <footer class="monitor-footer"><span aria-hidden="true">✦</span> 让每一台节点都有自己的星光 <span aria-hidden="true">✦</span></footer>
  </div>
</template>

<style scoped>
/* All illustration and appearance overrides are local to this page.
   Use the site's existing hue/theme; no second global theme or timers. */
.monitor-moe {
  --moe-surface: var(--surface);
  --moe-soft: color-mix(in oklch, var(--surface-2) 66%, var(--primary-soft));
  --moe-pill: color-mix(in oklch, var(--surface) 55%, var(--primary-soft));
  --moe-line: color-mix(in oklch, var(--line) 72%, var(--primary-line));
  --moe-shadow: 0 10px 32px -19px color-mix(in oklch, var(--primary) 45%, transparent), 0 2px 0 var(--moe-line);
  --moe-radius: 25px;
  display: grid;
  gap: 20px;
  min-width: 0;
  font-variant-numeric: tabular-nums;
  isolation: isolate;
  background-image: radial-gradient(color-mix(in oklch, var(--primary) 12%, transparent) 1px, transparent 1px);
  background-size: 22px 22px;
  border-radius: var(--moe-radius);
}
.monitor-panel {
  min-width: 0;
  border: 1.5px solid var(--moe-line);
  border-radius: var(--moe-radius);
  background: var(--moe-surface);
  box-shadow: var(--moe-shadow);
}
.monitor-hero {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: clamp(16px, 3vw, 26px);
  background-image: radial-gradient(ellipse at 94% 0%, var(--primary-soft), transparent 61%);
}
.hero-main { flex: 1 1 260px; min-width: 0; }
.hero-eyebrow {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: .09em;
  color: var(--primary-deep);
}
.hero-title {
  margin-top: 4px;
  font-size: var(--type-large-title);
  line-height: 1.2;
  font-weight: 900;
  letter-spacing: -.035em;
  color: var(--text);
}
.hero-title > span { color: var(--primary); font-size: .8em; }
.hero-note { margin-top: 8px; font-size: 13px; line-height: 1.65; color: var(--dim); }
.hero-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.monitor-pill, .node-status, .rate-pill, .load-pill, .mood-bubble {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 6px 10px;
  border: 1px solid var(--moe-line);
  border-radius: 999px;
  background: var(--moe-pill);
  color: var(--dim);
  font-size: 12px;
  font-weight: 650;
  line-height: 1.35;
}
.live-summary { color: var(--ok); background: var(--ok-soft); border-color: color-mix(in oklch, var(--ok) 26%, var(--line)); }
.live-summary i, .node-status i, .avatar-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.live-summary i { background: var(--ok); }
.live-summary i.quiet { background: var(--faint); }
.monitor-refresh { border: 1px solid var(--moe-line); border-radius: var(--radius-control); min-height: 36px; }
.monitor-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; }
@media (min-width: 1024px) { .monitor-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.node-skeleton { overflow: hidden; }

.node {
  --node-start: #38bdf8;
  --node-end: #34d399;
  position: relative;
  overflow: hidden;
  cursor: pointer;
  min-width: 0;
  display: flex;
  flex-direction: column;
  transition: transform .24s var(--ease-out), box-shadow .24s var(--ease-out), border-color .2s ease;
}
.node:nth-child(even):not(.node-hk), .node.node-us {
  --node-start: #818cf8;
  --node-end: #38bdf8;
}
.node.node-hk {
  --node-start: #38bdf8;
  --node-end: #34d399;
}
.node:hover { transform: translateY(-3px); border-color: var(--primary-line); }
.node.on {
  border-color: var(--primary);
  box-shadow: 0 0 0 3px color-mix(in oklch, var(--primary) 18%, transparent), var(--moe-shadow);
}
.node:focus-visible, .monitor-toggle:focus-visible, .monitor-refresh:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 3px;
}
.node-banner { height: clamp(110px, 15vw, 150px); position: relative; overflow: hidden; }
.node-art {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 47%;
  transition: transform .45s var(--ease-out);
}
.node:hover .node-art { transform: scale(1.035); }
.node-fade {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, transparent 35%, color-mix(in oklch, var(--surface) 58%, transparent) 80%, var(--surface) 100%);
  pointer-events: none;
}
:global(html[data-theme="dark"]) .node-art { filter: brightness(.73) saturate(.88); }
.banner-top {
  position: relative;
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
  padding: 12px 14px;
}
.banner-tags { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; min-width: 0; }
.node-ribbon {
  background: linear-gradient(125deg, color-mix(in oklch, var(--node-start) 65%, #24567b), color-mix(in oklch, var(--node-end) 67%, #24567b));
  border-radius: 9px 4px 11px 4px;
  color: white;
  padding: 5px 10px;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: .05em;
  box-shadow: 0 3px 10px #18394b26;
}
.observing-badge {
  padding: 4px 8px;
  background: var(--surface);
  color: var(--primary-deep);
  border: 1px solid var(--primary-line);
  border-radius: 999px;
  font-weight: 750;
  font-size: 11px;
}
.node-status { flex: none; border: 2px solid var(--surface); background: var(--surface); box-shadow: var(--sh-1); font-weight: 800; }
.st-on { color: var(--ok); background: var(--ok-soft); border-color: color-mix(in oklch, var(--ok) 30%, var(--surface)); }
.st-off { color: var(--err); background: var(--surface); border-color: color-mix(in oklch, var(--err) 45%, var(--surface)); }
.st-on i { background: var(--ok); }
.st-off i { background: var(--err); }
.node-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  gap: 13px;
  padding: 0 clamp(13px, 2.5vw, 20px) 20px;
  margin-top: -34px;
  position: relative;
}
.node-identity { display: flex; align-items: flex-end; gap: 13px; min-width: 0; }
.avatar-frame {
  position: relative;
  flex: none;
  width: 74px;
  height: 74px;
  padding: 3px;
  border-radius: 22px;
  background: linear-gradient(145deg,var(--node-start),var(--node-end));
  box-shadow: 0 3px 0 var(--moe-line);
}
.node-avatar { width: 100%; height: 100%; display: block; border-radius: 19px; border: 2px solid var(--surface); object-fit: cover; background: var(--surface); }
.avatar-dot {
  position: absolute;
  right: -2px;
  bottom: -2px;
  width: 14px;
  height: 14px;
  border: 3px solid var(--surface);
}
.node-nameplate { min-width: 0; flex: 1; padding-bottom: 1px; }
.node-name { font-size: clamp(17px, 2vw, 21px); font-weight: 900; color: var(--text); line-height: 1.25; overflow-wrap: anywhere; }
.node-note { margin-top: 4px; font-size: 12px; line-height: 1.45; color: var(--dim); overflow-wrap: anywhere; }
.node-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; justify-content: space-between; }
.mood-bubble { border-radius: 11px 11px 11px 4px; color: var(--primary-deep); }
.mood-bubble span { color: var(--node-start); }
.uptime-pill { margin-left: auto; }

.meters {
  display: grid;
  gap: 11px;
  padding: 14px;
  background: var(--moe-soft);
  border: 1px solid var(--moe-line);
  border-radius: 17px;
}
.meter { display: grid; gap: 6px; min-width: 0; }
.meter-heading { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; color: var(--text); min-width: 0; }
.meter-label { min-width: 0; display: flex; align-items: center; flex-wrap: wrap; gap: 4px; font-size: 12px; font-weight: 800; }
.meter-label svg { color: var(--primary-deep); flex: none; }
.meter-label small { font-size: 11px; color: var(--dim); font-weight: 500; }
.meter-heading strong { font-size: 15px; font-weight: 850; flex: none; }
.bar, .swap-bar { min-width: 0; height: 10px; border-radius: 4px; overflow: hidden; background: color-mix(in oklch, var(--dim) 13%, var(--surface)); }
.bar {
  -webkit-mask-image: repeating-linear-gradient(90deg,#000 0 calc(6.25% - 2px),transparent calc(6.25% - 2px) 6.25%);
  mask-image: repeating-linear-gradient(90deg,#000 0 calc(6.25% - 2px),transparent calc(6.25% - 2px) 6.25%);
}
.bar i, .swap-bar i { display: block; height: 100%; background: linear-gradient(90deg,var(--node-start),var(--node-end)); transition: width .35s var(--ease-out); }
.compact-metrics { display: flex; flex-wrap: wrap; align-items: center; gap: 9px; border-top: 1px solid var(--moe-line); padding-top: 9px; }
.swap-meter { display: flex; align-items: center; gap: 6px; flex: 1 1 110px; color: var(--dim); font-size: 11px; font-weight: 700; }
.swap-bar { height: 6px; border-radius: 99px; flex: 1; min-width: 28px; }
.swap-meter b { font-weight: 750; white-space: nowrap; }
.load-pill { padding: 3px 7px; background: var(--surface); font-size: 11px; max-width: 100%; flex-wrap: wrap; }
.load-pill b { color: var(--text); }
.load-pill small { color: var(--dim); font-size: 10.5px; }
.no-metrics { min-height: 125px; }
.telemetry-dock { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; margin-top: auto; }
.rate-pill { font-weight: 800; }
.rate-down { color: var(--ok); background: var(--ok-soft); }
.rate-up { color: var(--primary-deep); background: var(--primary-soft); }
.telemetry-hint { margin-left: auto; color: var(--dim); font-size: 11.5px; }
.node.on .telemetry-hint { color: var(--primary-deep); font-weight: 750; }
.hud-corner { position: absolute; bottom: 7px; width: 15px; height: 15px; border-bottom: 2px solid var(--node-start); opacity: .65; pointer-events: none; }
.hud-left { left: 7px; border-left: 2px solid var(--node-start); border-bottom-left-radius: 6px; }
.hud-right { right: 7px; border-right: 2px solid var(--node-start); border-bottom-right-radius: 6px; }

.trend-panel { padding: clamp(14px, 2.7vw, 24px); }
.trend-header, .trend-options { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px; align-items: center; margin-bottom: 14px; }
.trend-identity { display: flex; align-items: center; gap: 10px; min-width: 0; }
.trend-symbol { display: grid; place-items: center; width: 46px; height: 46px; flex: none; background: var(--primary-soft); color: var(--primary-deep); border-radius: 14px; }
.trend-title { color: var(--text); font-size: clamp(16px,2.5vw,20px); font-weight: 850; line-height: 1.3; overflow-wrap: anywhere; }
.range-controls, .metric-controls { display: grid; gap: 5px; max-width: 100%; }
.range-controls { grid-template-columns: repeat(4,minmax(0,1fr)); }
.metric-controls { grid-template-columns: repeat(5,minmax(0,1fr)); }
.monitor-toggle {
  min-width: 0;
  min-height: 36px;
  border: 1px solid var(--moe-line);
  border-radius: 11px;
  padding: 5px clamp(7px,1.2vw,13px);
  background: var(--moe-pill);
  color: var(--dim);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
.monitor-toggle.on { border-color: var(--primary); color: var(--primary-deep); background: var(--primary-soft); }
.monitor-toggle:hover { border-color: var(--primary-line); }
.trend-stats { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; font-size: 12px; color: var(--dim); }
.trend-stats strong { color: var(--text); font-size: 16px; }
.trend-plot {
  overflow: hidden;
  padding: 12px;
  border: 1px solid var(--moe-line);
  border-radius: 16px;
  background-color: var(--moe-soft);
  background-image: linear-gradient(var(--moe-line) 1px, transparent 1px), linear-gradient(90deg,var(--moe-line) 1px, transparent 1px);
  background-size: 100% 25%, 12.5% 100%;
}
.trend-plot :deep(polyline) { stroke: var(--primary); stroke-width: 2.5; }
.trend-plot :deep(polygon) { fill: color-mix(in oklch,var(--primary) 15%, transparent); }
.trend-caption { display: flex; align-items: center; gap: 6px; margin-top: 10px; font-size: 12px; color: var(--dim); }
.chart-key { width: 15px; height: 3px; border-radius: 99px; background: var(--primary); flex: none; }
.monitor-footer { text-align: center; font-size: 12px; color: var(--dim); padding: 5px 0; }
.monitor-footer span { color: var(--primary); margin: 0 4px; }
@media (max-width: 600px) {
  .monitor-moe { gap: 14px; }
  .monitor-panel { --moe-radius: 20px; }
  .monitor-hero { gap: 12px; }
  .hero-actions { width: 100%; }
  .monitor-refresh { margin-left: auto; min-height: var(--touch-target, 44px); }
  .timer-pill { display: none; }
  .monitor-grid { gap: 14px; }
  .node-banner { height: 116px; }
  .node-body { margin-top: -28px; }
  .avatar-frame { width: 63px; height: 63px; }
  .meter-heading { align-items: flex-start; }
  .trend-options, .trend-header { align-items: stretch; flex-direction: column; }
  .range-controls, .metric-controls { width: 100%; }
  .monitor-toggle { min-height: var(--touch-target, 44px); padding: 4px; }
}
@media (prefers-reduced-motion: reduce) {
  .monitor-moe *, .monitor-moe *::before, .monitor-moe *::after {
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: .01ms !important;
  }
  .node:hover, .node:hover .node-art { transform: none; }
}
</style>
