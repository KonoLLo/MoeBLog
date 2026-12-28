<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { Activity, Download, Square } from 'lucide-vue-next'
import { checkLimits, checkStatus, createChecks, runChecks, type BookCheck, type CheckTarget } from '@/lib/bookChecks'
import { bookDiagnosticsCsv, isBookAnomaly } from '@/lib/bookDiagnostics'
import { toast } from '@/lib/toast'

const props=defineProps<{sources:CheckTarget[];selected:Set<number>}>()
const emit=defineEmits<{refresh:[];unauthorized:[];busy:[active:boolean];disable:[id:number];edit:[id:number]}>()
const byId=computed(()=>new Map(props.sources.map(s=>[s.id,s])))
const box=ref<HTMLElement>()
const keyword=ref('斗破苍穹')
const running=ref(false)
const canceled=ref(false)
const anomalies=ref(false)
const checks=ref<BookCheck[]>([])
const budget=ref({used:0,limit:checkLimits.total})
const finished=computed(()=>checks.value.filter(c=>c.done).length)
const hasIssue=(c:BookCheck)=>c.stages.some(entry=>isBookAnomaly(entry.state))
const visible=computed(()=>checks.value.filter(c=>byId.value.has(c.id)&&(!anomalies.value||hasIssue(c))))
const active=computed(()=>checks.value.filter(c=>c.stages.some(entry=>entry.state==='检测中')).length)
let task:AbortController|undefined
function cancel(){task?.abort()}
onBeforeUnmount(cancel)

async function start(id?:number){
  if(task)return
  const targets=id?[byId.value.get(id)!]:props.sources.filter(s=>props.selected.has(s.id))
  const key=keyword.value.trim()
  box.value?.scrollIntoView({block:'start'})
  if(!key)return toast('请填写检测关键词','info')
  if(!targets.length||targets.length>checkLimits.sources)return toast('请选择 1 至 '+checkLimits.sources+' 个书源','info')
  checks.value=createChecks(targets)
  anomalies.value=false
  canceled.value=false
  budget.value={used:0,limit:checkLimits.total}
  const controller=new AbortController()
  task=controller
  running.value=true
  emit('busy',true)
  try {
    await runChecks(checks.value,{
      keyword:key, signal:controller.signal, budget:budget.value,
      unauthorized:()=>{cancel();emit('unauthorized')},
    })
  } catch {toast('本次检测未完成','err')}
  finally {
    canceled.value=controller.signal.aborted
    task=undefined
    running.value=false
    emit('busy',false)
    emit('refresh')
  }
}
defineExpose({start})

function download(){
  const data=bookDiagnosticsCsv(visible.value.flatMap(c=>c.stages))
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob(['\ufeff',data],{type:'text/csv;charset=utf-8'}))
  a.download='book-checks.csv'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),15000)
}
</script>

<template>
  <section ref="box" class="card checks" aria-label="主动检测">
    <div class="bar">
      <h2><Activity class="size-4"/>书源检测</h2>
      <span class="src-muted">仅手动运行 · 不会自动停用</span>
    </div>
    <div class="bar">
      <label class="key">检测关键词
        <input v-model="keyword" class="inp" type="search" maxlength="64" :disabled="running" autocomplete="off" />
      </label>
      <button v-if="running" type="button" class="src-btn danger" @click="cancel"><Square class="size-3.5"/>取消检测</button>
      <button v-else type="button" class="btn src-primary" :disabled="!selected.size||!keyword.trim()||selected.size>checkLimits.sources" @click="start()">检测所选（{{ selected.size }}）</button>
    </div>
    <p class="src-modal-note">勾选书源后批量检测，也可点击行内「检测」。每源抽查一本书的首个公开文字章节，已停用的源跳过阅读。每批最多 {{ checkLimits.sources }} 个源，{{ checkLimits.concurrency }} 个并行，每阶段限 {{ checkLimits.stageMs/1000 }} 秒。请求上限为每源 {{ checkLimits.perSource }} 次、整批 {{ checkLimits.total }} 次，含规则读取与签名。</p>
    <template v-if="checks.length">
      <div class="bar results">
        <span role="status">{{ running?'检测中':canceled?'已取消':'检测结束' }} · {{ finished }}/{{ checks.length }} 个源 · 请求 {{ budget.used }}/{{ budget.limit }}<template v-if="running"> · 进行中 {{ active }}</template></span>
        <label class="flex items-center gap-1"><input v-model="anomalies" type="checkbox" class="src-check"/>仅显示异常源</label>
        <button type="button" class="src-btn" :disabled="running||!visible.length" @click="download"><Download class="size-3.5"/>导出检测结果</button>
      </div>
      <div class="reports">
        <article v-for="c in visible" :key="c.id">
          <div class="bar">
            <strong>{{ byId.get(c.id)?.name }} <small>#{{ c.id }}</small></strong>
            <button type="button" class="src-btn accent" :disabled="running" @click="emit('edit',c.id)">编辑规则</button>
            <button v-if="byId.get(c.id)?.enabled" type="button" class="src-btn danger" :disabled="running" @click="emit('disable',c.id)">手动停用</button>
            <span v-else>已停用</span>
          </div>
          <ol class="stages">
            <li v-for="r in c.stages" :key="r.stage" :data-state="checkStatus(r.state)">
              <span>{{ r.stage }}</span>
              <b>{{ checkStatus(r.state) }}</b>
              <small v-if="r.state!==checkStatus(r.state)">{{ r.state }}</small>
              <small v-if="r.ms||['正常','失败','已取消'].includes(checkStatus(r.state))">{{ r.ms }} ms</small>
            </li>
          </ol>
        </article>
        <p v-if="!visible.length" class="src-muted">当前筛选下没有检测结果。</p>
      </div>
    </template>
  </section>
</template>

<style scoped>
.checks{padding:16px;display:grid;gap:12px;grid-template-columns:minmax(0,1fr);font-size:13px;scroll-margin-top:80px}
.bar,h2,.key{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
h2,strong,.key,.results>span{margin-right:auto}
h2{font-size:16px;font-weight:650;color:var(--src-ink)}
strong{overflow-wrap:anywhere}
.key{flex:1 1 240px}
.key input{flex:1;min-width:130px;max-width:320px}
.results,article{border-top:1px solid var(--src-line);padding-top:10px}
.reports{display:grid;gap:14px;max-height:55dvh;overflow:auto;overscroll-behavior:contain}
.stages{display:grid;gap:6px;grid-template-columns:repeat(auto-fit,minmax(min(100%,104px),1fr));margin:6px 0 0;padding:0}
.stages li{display:flex;flex-direction:column;gap:2px;padding:8px;border-radius:8px;background:var(--src-wash);color:var(--src-muted);overflow-wrap:anywhere}
.stages [data-state="正常"]{background:var(--src-good-bg);color:var(--src-good)}
.stages [data-state="失败"]{background:var(--src-bad-bg);color:var(--src-bad)}
.stages [data-state="不支持"]{background:var(--src-warn-bg);color:var(--src-warn)}
.stages [data-state="检测中"]{background:var(--src-active);color:var(--src-accent)}
small{font-size:12px}
</style>
