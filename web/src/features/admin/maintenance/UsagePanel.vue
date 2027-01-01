<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RefreshCw, Settings2 } from 'lucide-vue-next'
import { api, post } from '@/lib/api'
import { toast } from '@/lib/toast'
import {
  analyticsUnavailable, cycleStart, defaultUsageSettings, metrics, percent, severity, usageCutoff, usageMetrics,
  type Metric, type UsageView,
} from '@shared/maintenance/usage'

const emit = defineEmits<{ unauthorized: []; refresh: [] }>()
const root = '/api/maintenance/usage'
const view = ref<UsageView>()
const settings = ref({ ...defaultUsageSettings })
const busy = ref(false)
const error = ref('')
const selected = ref<Metric>('requests')
const site = ref(false)
const dirty = computed(() => JSON.stringify(settings.value) !== JSON.stringify(view.value?.settings))
const latest = computed(() => view.value?.latest)
const unavailable = computed(() => !!latest.value && analyticsUnavailable(latest.value))
const scope = computed(() => site.value ? 'site' : 'account')
const workerErrors = computed(() => latest.value?.workers?.[scope.value])
const cpuMs = computed(() => latest.value?.workers?.siteCpuP99Ms)
const ready = computed(() => view.value?.configured && view.value?.hasAccount)

async function load(action: '' | 'settings' | 'refresh' = '') {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const old = latest.value?.at
    const next = action ? await post<UsageView>(root + '/' + action, action === 'settings' ? settings.value : {}) : await api<UsageView>(root)
    view.value = next
    settings.value = { ...next.settings }
    if (action) emit('refresh')
    if (action === 'settings') toast('用量设置已保存', 'ok')
    if (action === 'refresh') {
      if (!next.latest) error.value = '正在采集，请稍后重试'
      else if (analyticsUnavailable(next.latest)) error.value = '未获取到 Cloudflare 用量，请查看下方提示，距上次检查 1 分钟后可重试。'
      else toast(next.latest.at === old ? '已使用 15 分钟内的缓存' : '已完成用量检查', 'ok')
    }
  } catch (e: any) {
    if (e?.status === 401) return emit('unauthorized')
    error.value = e instanceof Error ? e.message : '读取用量失败'
  } finally {
    busy.value = false
  }
}

function format(key: Metric, n?: number) {
  if (n === undefined) return '—'
  if (usageMetrics[key][2] !== '容量') return n.toLocaleString('zh-CN')
  if (n >= 1e9) return +(n / 1e9).toFixed(2) + ' GB'
  if (n >= 1e6) return +(n / 1e6).toFixed(2) + ' MB'
  if (n >= 1e3) return +(n / 1e3).toFixed(2) + ' KB'
  return n + ' B'
}
const time = (at: string) => new Date(at).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' })
const cards = computed(() => metrics.map(key => {
  const [name, limit, period] = usageMetrics[key]
  const value = latest.value?.[scope.value][key]
  const ratio = latest.value ? percent(key, latest.value, site.value) : null
  const last = view.value?.last[scope.value][key]
  return {
    key, name, value, period, ratio, last, limit: key === 'ai' ? latest.value?.aiLimit : limit,
    level: key === 'bucket' ? 0 : severity(ratio, view.value!.settings),
  }
}))

const days = computed(() => {
  const now = Date.now()
  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(now - (6 - i) * 86400000).toISOString().slice(0, 10)
    const sample = view.value?.history.find(s => usageCutoff(s).startsWith(day))
    const value = sample?.[scope.value][selected.value]
    const ratio = sample ? percent(selected.value, sample, site.value) : null
    return { day, value, ratio, level: selected.value === 'bucket' ? 0 : severity(ratio, view.value!.settings) }
  })
})
const max = computed(() => Math.max(1, ...days.value.map(d => d.value ?? 0)))
onMounted(() => load())
</script>

<template>
  <div class="usage maint-stack">
    <header class="maint-row">
      <div>
        <h3 class="h-sec">Cloudflare 免费额度</h3>
        <p class="note">
          <template v-if="latest">最近采集 {{ time(latest.at) }}（北京时间） · UTC 额度日 {{ usageCutoff(latest).slice(0, 10) }}</template>
          <template v-else>尚未采集</template>
          <template v-if="latest?.cutoffAt"> · {{ unavailable ? '日终采集失败' : '日终用量' }}，刷新可查看当前额度日</template>
          <template v-else> · {{ unavailable ? '采集失败，1 分钟后可重试' : '缓存 15 分钟' }}</template>
        </p>
      </div>
      <button type="button" class="btn btn-sm" :disabled="busy || !ready || dirty" @click="load('refresh')">
        <RefreshCw class="size-4" :class="{ 'animate-spin': busy }" />刷新用量
      </button>
    </header>
    <p v-if="error" class="text-err" role="alert">{{ error }}
      <button v-if="!view" class="btn btn-ghost btn-sm" @click="load()">重试</button>
    </p>
    <template v-if="view">
      <details class="card maint-fold" :open="!ready || !latest">
        <summary>
          <span class="maint-title"><Settings2 />采集与预警</span>
          <span class="maint-state">{{ dirty ? '未保存' : !ready ? '需配置' : view.settings.enabled ? '每 ' + view.settings.interval + ' 小时' : '自动检查已关闭' }}</span>
        </summary>
        <form class="mt-3 grid gap-3" @submit.prevent="load('settings')">
          <p class="note">在 Worker 中将只读令牌保存为 Secret <code>CF_ANALYTICS_TOKEN</code>（{{ view.configured ? '已设置' : '未设置' }}），授权目标账户的 Account Analytics Read。此处只填写账户 ID。</p>
          <fieldset :disabled="busy" class="grid gap-3 sm:grid-cols-2">
            <label class="sm:col-span-2">Cloudflare 账户 ID
              <input v-model.trim="settings.accountId" class="inp" maxlength="32" placeholder="32 位十六进制，留空使用 CF_ACCOUNT_ID" />
            </label>
            <label>预警阈值（%）<input v-model.number="settings.warning" class="inp" type="number" required min="1" max="99" /></label>
            <label>严重阈值（%）<input v-model.number="settings.critical" class="inp" type="number" required min="2" max="100" /></label>
            <label>检查间隔<select v-model.number="settings.interval" class="inp"><option v-for="n in [1,2,4,6,8,12,24]" :key="n" :value="n">{{ n }} 小时</option></select></label>
            <label>R2 每月账期起始日（UTC）<input v-model.number="settings.billingDay" class="inp" type="number" min="1" max="31" required /></label>
            <label class="sm:col-span-2"><input v-model="settings.enabled" type="checkbox" /> 开启定时检查和预警</label>
          </fieldset>
          <p class="note">每天从北京时间 08:00 起按所选间隔整点检查。08:00 自动统计刚结束的 UTC 额度日，其他时段和手动刷新统计当前额度日。</p>
          <details class="maint-inline">
            <summary class="cursor-pointer font-bold">本站资源（选填）</summary>
            <p class="note">按资源归属估算本站贡献，共享资源会计入其他项目的用量。留空的资源仅显示账户总量。</p>
            <fieldset :disabled="busy" class="mt-2 grid gap-3 sm:grid-cols-2">
              <label>Worker 脚本名<input v-model.trim="settings.script" class="inp" maxlength="128" /></label>
              <label>D1 数据库 UUID<input v-model.trim="settings.databaseId" class="inp" maxlength="36" /></label>
              <label>KV 命名空间 ID<input v-model.trim="settings.namespaceId" class="inp" maxlength="32" /></label>
              <label>R2 桶名<input v-model.trim="settings.bucket" class="inp" maxlength="128" /></label>
            </fieldset>
          </details>
          <p class="note">修改账户、本站资源或账期将重置本地趋势。手动检查也会按已保存的阈值触发通知。</p>
          <button class="btn btn-sm justify-self-start" :disabled="busy || !dirty">保存用量设置</button>
        </form>
      </details>
      <template v-if="latest">
        <div class="flex flex-wrap items-center gap-2">
          <button v-for="(name,i) in ['账户总量','本站贡献']" :key="name" class="btn btn-sm"
            :class="{ 'btn-ghost': site !== !!i }" :aria-pressed="site === !!i" @click="site = !!i">{{ name }}</button>
          <span class="note">{{ site ? '未绑定的资源显示不可用' : '选择指标查看近 7 日趋势' }}</span>
        </div>
        <details v-if="latest.errors.length" class="maint-inline">
          <summary>{{ latest.errors.length }} 项采集异常</summary>
          <p v-for="(message,i) in latest.errors" :key="i" class="note">{{ message }}</p>
        </details>
        <p v-if="!site && latest.r2Unclassified" class="note">另有 {{ latest.r2Unclassified.toLocaleString() }} 次 R2 操作无法归类，未计入 A/B 类估算。</p>
        <div class="usage-layout">
          <section class="card metric-list" aria-label="用量明细">
            <button v-for="card in cards" :key="card.key" type="button" class="metric" :data-level="card.level"
              :aria-pressed="selected === card.key" @click="selected = card.key">
              <strong>{{ card.name }}</strong>
              <span class="ratio">{{ card.ratio === null ? (card.value === undefined ? '不可用' : '无额度') : card.ratio.toFixed(1) + '%' }}</span>
              <span class="track"><span :style="{ width: Math.min(card.ratio ?? 0, 100) + '%' }" /></span>
              <span v-if="card.value === undefined && card.last" class="note">上次 {{ format(card.key,card.last.value) }} · {{ time(card.last.at) }}</span>
              <span v-else class="note">{{ format(card.key,card.value) }} / {{ format(card.key,card.limit) }} · {{ card.period }}</span>
            </button>
          </section>
          <div class="usage-detail">
        <section class="card maint-box">
          <h4 class="font-bold">{{ usageMetrics[selected][0] }} · 近 7 日</h4>
          <p class="note">按 UTC 额度日显示峰值，空白表示当天未采集。</p>
          <div class="mt-4 grid grid-cols-7 gap-1 text-center text-xs">
            <div v-for="d in days" :key="d.day" :data-level="d.level" class="min-w-0">
              <span class="block break-all">{{ format(selected,d.value) }}</span>
              <div class="bar"><span v-if="d.value !== undefined" :style="{ height: d.value * 100 / max + '%' }" /></div>
              <span class="note">{{ d.day.slice(5) }}</span>
            </div>
          </div>
        </section>
        <section class="card maint-box">
          <h4 class="font-bold">Workers · 近 24 小时</h4>
          <dl class="my-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div>
              <dt class="note">{{ site ? '本站' : '账户' }}调用错误</dt>
              <dd class="font-bold">{{ workerErrors ? workerErrors.errors.toLocaleString('zh-CN') + ' 次' : '不可用' }}</dd>
            </div>
            <div>
              <dt class="note">调用错误率</dt>
              <dd class="font-bold">{{ workerErrors ? workerErrors.rate.toLocaleString('zh-CN', { maximumSignificantDigits: 4 }) + '%' : '不可用' }}</dd>
            </div>
            <div class="col-span-2 sm:col-span-1">
              <dt class="note">本站 Worker CPU 时间 P99</dt>
              <dd class="font-bold">{{ cpuMs === undefined ? (view.settings.script ? '不可用' : '请先填写脚本名') : cpuMs.toLocaleString('zh-CN', { maximumFractionDigits: 3 }) + ' ms' }}</dd>
            </div>
          </dl>
          <p v-if="workerErrors" class="note">共 {{ workerErrors.requests.toLocaleString('zh-CN') }} 次调用，运行指标不参与配额预警。</p>
        </section>
          </div>
        </div>
        <details class="maint-inline">
          <summary>额度周期与统计说明</summary>
        <p class="note">日额度北京时间 08:00 重置，存储按各资源近 24 小时峰值合计。本站 AI 使用本地限额。
          Cloudflare Analytics 可能延迟或采样，Workers 调用量与计费请求数可能不同，KV 批量操作按键计费，操作统计可能偏低。
          R2 从 {{ cycleStart(new Date(usageCutoff(latest)), view.settings.billingDay).slice(0,10) }} 起按操作类型估算，排除已识别的低频访问类与鉴权失败。10 GB 仅作容量参考，不参与预警，Standard 实际按 GB-month 计费。
        </p>
        </details>
      </template>
      <p v-else-if="ready" class="note">保存设置后点击「刷新用量」开始采集，或等待下一次定时检查。</p>
    </template>
  </div>
</template>

<style scoped>
.usage { --gauge: var(--primary); font-size: 14px }
.note { font-size: 12px; color: var(--text-dim, var(--dim)); overflow-wrap: anywhere; line-height: 1.7 }
.inp { margin-top: 5px }
.usage-layout { display: grid; grid-template-columns: minmax(0,1.15fr) minmax(0,1fr); gap: 14px; align-items: start }
.usage-detail { display: grid; min-width: 0; gap: 14px }
.metric-list { min-width: 0; padding: 6px }
.metric {
  width: 100%; display: grid; align-items: center; gap: 1px 12px; text-align: left;
  grid-template-columns: minmax(0,1fr) minmax(42px,23%) 62px;
  min-height: 50px; padding: 7px 12px; border-radius: 10px; line-height: 1.35;
}
.metric strong { font-weight: 550; font-size: 13px }
.metric .note { grid-area: 2/1/3/4 }
.metric .track { grid-area: 1/2; margin: 0 }
.metric .ratio { grid-area: 1/3; text-align: right; font-size: 13px; font-weight: 600 }
.metric:hover strong { color: var(--primary); text-decoration: underline }
.metric[aria-pressed=true] { background: var(--primary-soft) }
@container (min-width: 801px) {
  .usage-detail { position: sticky; top: calc(var(--adm-bar-height) + 72px) }
}
@container (max-width: 800px) {
  .usage-layout { grid-template-columns: minmax(0,1fr) }
  .metric-list { max-height: min(42dvh, 370px); overflow-y: auto }
  .metric { gap: 2px 5px; padding: 8px; scroll-margin-block-start: 4px !important }
}
[data-level="1"] { --gauge: #c58416 }
[data-level="2"] { --gauge: var(--err) }
.ratio { color: var(--gauge); font-variant-numeric: tabular-nums }
.track, .bar { display: block; margin: 10px 0; height: 6px; background: var(--line); border-radius: 6px }
.track span, .bar span { display: block; background: var(--gauge); height: 100%; width: 100%; border-radius: inherit }
.bar { display: flex; align-items: flex-end; height: 78px; margin: 6px auto; max-width: 32px }
</style>
