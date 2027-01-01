<script setup lang="ts">
import './maintenance.css'
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { Activity, ArrowUpRight, DatabaseBackup, Gauge, RefreshCw } from 'lucide-vue-next'
import { api, ApiError } from '@/lib/api'
import type { Overview, Kind } from '@shared/maintenance/overview'
import MaintenanceSettings from '../settings/MaintenanceSettings.vue'
import type { SiteModel } from '../settings/useSiteSettings'
import type { TabId } from '../settings/fields'
import NotificationPanel from './NotificationPanel.vue'

const Backup = defineAsyncComponent(() => import('./BackupPanel.vue'))
const Usage = defineAsyncComponent(() => import('./UsagePanel.vue'))
const Health = defineAsyncComponent(() => import('./HealthPanel.vue'))
defineProps<{model:SiteModel['maintenance'];tab:TabId}>()
const emit=defineEmits<{select:[value:TabId];unauthorized:[]}>()
const info = shallowRef<Overview>()
const error = ref(false)
const pending = ref(false)
const alerts = ref(false)
const limit = ref(4)
const labels: Record<Kind,string> = { backup:'备份', restore:'恢复', health:'检查', notify:'通知', usage:'用量' }
const when = (ms?:number) => ms ? new Date(ms).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}) : '未执行'
const events = computed(() => (info.value?.events || []).filter(item=> !alerts.value || item.kind==='notify'))
const cards = computed(() => {
  const {health,backup,usage} = info.value || {}
  return [
    { tab:'health', name:'站点检查', icon:Activity, state:health?.level, text:health ? {ok:'检查通过',warn:'需要留意',error:'发现异常'}[health.level] : '尚未检查',
      hint:health ? when(health.at)+' · '+health.message : '检查关键服务和绑定' },
    { tab:'backup', name:'最近备份', icon:DatabaseBackup, state:backup ? 'ok':undefined,
      text:backup ? when(backup.at) : '暂无记录', hint:'查看 R2 备份与还原点' },
    { tab:'usage', name:'Cloudflare 用量', icon:Gauge, state:usage?.level,
      text:usage?.percent!=null ? usage.percent.toFixed(1)+'%' : usage?'暂不可用':'尚未采集',
      hint:usage?.message || '设置用量阈值与预警' },
  ] as const
})
let controller: AbortController | undefined
async function refresh() {
  controller?.abort()
  const {signal}=controller=new AbortController()
  pending.value = true
  error.value = false
  try {
    const next = await api<Overview>('/api/maintenance/overview',{cache:'no-store',signal})
    if (!signal.aborted) info.value=next
  } catch(e) {
    if (signal.aborted) return
    if (e instanceof ApiError && e.status===401) emit('unauthorized')
    else error.value=true
  } finally { if(!signal.aborted) pending.value=false }
}
onMounted(refresh)
onBeforeUnmount(()=>controller?.abort())
</script>

<template>
  <div v-show="tab==='maintenance'" class="general">
    <p v-if="error" class="card p-4 text-sm text-err" role="alert">
      无法刷新维护记录。<button class="btn btn-ghost btn-sm" @click="refresh">重试</button>
    </p>
    <div class="summaries card" :aria-busy="pending">
      <button v-for="s in cards" :key="s.tab" class="summary" type="button" :title="s.hint" @click="emit('select',s.tab)">
        <span class="summary-name"><component :is="s.icon" :size="17" />{{ s.name }}<ArrowUpRight class="ml-auto" :size="15" /></span>
        <strong :class="s.state">{{ !info && pending ? '读取中…' : s.text }}</strong>
        <span class="hint truncate">{{ s.hint }}</span>
      </button>
    </div>
    <MaintenanceSettings :model="model" />
    <section class="card maint-box">
      <div class="flex flex-wrap items-center gap-2">
        <h3 class="maint-title mr-auto">最近任务</h3>
        <button class="btn btn-sm" :class="alerts?'btn-soft':'btn-ghost'" :aria-pressed="alerts" @click="alerts=!alerts;limit=4">仅看通知</button>
        <button class="btn btn-sm btn-ghost" :disabled="pending" @click="refresh">
          <RefreshCw :class="{'animate-spin':pending}" :size="14"/>刷新
        </button>
      </div>
      <p class="hint my-2">最近调度 · {{ when(info?.tick) }}</p>
      <p v-if="!events.length" class="hint py-2" role="status">{{ pending?'读取中…':alerts?'暂无通知':'暂无任务记录' }}</p>
      <div v-for="item in events.slice(0,limit)" :key="item.id" class="event">
        <time>{{ when(item.at) }}</time>
        <span :class="item.level">{{ labels[item.kind] }} · {{ item.level==='ok'?'正常':item.level==='error'?'异常':'注意' }}</span>
        <span>{{ item.message }}</span>
      </div>
      <button v-if="limit<events.length" class="btn btn-ghost btn-sm mt-2" @click="limit+=10">查看更多</button>
    </section>
    <NotificationPanel v-if="info" :channels="info.channels" @refresh="refresh" @unauthorized="emit('unauthorized')" />
  </div>
  <KeepAlive>
    <Backup v-if="tab==='backup'" @refresh="refresh" @unauthorized="emit('unauthorized')" />
    <Usage v-else-if="tab==='usage'" @refresh="refresh" @unauthorized="emit('unauthorized')" />
    <Health v-else-if="tab==='health'" @refresh="refresh" @unauthorized="emit('unauthorized')" />
  </KeepAlive>
</template>

<style scoped>
.general,.summaries,.summary { display:grid; gap:16px; min-width:0; grid-template-columns:minmax(0,1fr) }
.summaries { grid-template-columns:repeat(3,minmax(0,1fr)); gap:0; padding: 14px 0 }
.summary + .summary { border-left: 1px solid var(--line) }
.summary { padding:2px 18px; gap:4px; text-align:left; color:var(--color-text);  }
.summary:hover .summary-name { color:var(--primary); text-decoration: underline; text-underline-offset:4px }
.summary-name { display:flex; align-items:center; gap:8px; font-size:13px; font-weight:600 }
.summary-name svg { color:var(--primary) }
.summary strong { font-size:19px; font-weight:650; font-variant-numeric:tabular-nums }
.hint,time { color:var(--color-text-muted); font-size:12.5px }
.event { display:grid; grid-template-columns:98px 90px minmax(0,1fr); align-items:baseline; gap:12px; padding:12px 0; font-size:13px; border-top:1px solid var(--line); overflow-wrap:anywhere }
.ok { color:var(--primary) }
.warn { color:light-dark(#a55a00,#ffbc65) }
.error { color:var(--color-err,#d43f55) }
@container(max-width:680px) {
  .summaries { grid-template-columns:1fr; gap:0; padding: 0 14px }
  .summary + .summary { border:0; border-top:1px solid var(--line) }
  .summary .hint { display: none }
  .summary { grid-template-columns:1fr auto; gap:3px 8px; min-height: 48px; padding:8px 0; align-items:center }
  .summary strong { font-size:16px }
  .summary-name svg:last-child { display:none }
  .hint { grid-column:1/-1 }
  .event { grid-template-columns:1fr auto; gap:4px }
  .event span:last-child { grid-column:1/-1 }
}
</style>
