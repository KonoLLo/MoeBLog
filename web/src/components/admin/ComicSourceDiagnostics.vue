<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { diagnoseComic, diagnosticRows } from '@/lib/comicDiagnostics'
import SourceModal from './SourceModal.vue'

const props=defineProps<{id:number;name:string}>()
const emit=defineEmits(['close'])
const keyword=ref('测试')
const sample=ref('')
const rows=ref(diagnosticRows())
const running=ref(false)
const status=ref('')
let controller:AbortController | undefined
onBeforeUnmount(()=>controller?.abort())

async function start(){
  if(running.value || !keyword.value.trim()) return
  controller=new AbortController()
  const signal=controller.signal
  running.value=true
  rows.value=diagnosticRows()
  status.value='正在检测…'
  const timer=window.setTimeout(()=>controller?.abort('timeout'),90000)
  try {
    await diagnoseComic(props.id,keyword.value,sample.value,rows.value,signal)
    status.value=signal.reason==='timeout' ? '已达到 90 秒上限' : signal.aborted ? '已停止' : '检测结束'
  } catch { status.value='诊断中断，请重新检测' }
  finally {
    window.clearTimeout(timer)
    running.value=false
  }
}
</script>
<template>
  <SourceModal :title="name+' · 漫画源诊断'" @close="emit('close')" @submit="start">
    <template #description>匿名请求首批结果，取指定或首部作品的第一章，抽查首图、中间页和章末。仅验证本次样本能否解码。</template>
    <div class="diag-inputs">
      <label class="field">搜索词<input v-model="keyword" class="inp" required maxlength="80" :disabled="running" autocomplete="off"></label>
      <label class="field">漫画 ID（可选）<input v-model="sample" class="inp" maxlength="128" :disabled="running" autocomplete="off"></label>
    </div>
    <ol class="diag-list">
      <li v-for="row in rows" :key="row.key" :data-status="row.status">
        <span>{{ row.title }}</span>
        <span>{{ row.text }}</span>
        <small v-if="row.elapsed!=null">{{ row.elapsed }} ms</small>
      </li>
    </ol>
    <template #footer>
      <span role="status">{{ status }}</span>
      <span class="src-spacer"></span>
      <button type="button" class="btn" @click="emit('close')">关闭</button>
      <button v-if="running" type="button" class="btn" @click="controller?.abort()">停止</button>
      <button v-else type="submit" class="btn src-primary" :disabled="!keyword.trim()">开始诊断</button>
    </template>
  </SourceModal>
</template>
<style scoped>
.diag-inputs { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px }
.diag-inputs label { min-width:0 }
.diag-list { list-style:none; margin:12px 0 0; padding:0; font-size:14px }
.diag-list li { display:grid; grid-template-columns:5em 1fr auto; gap:6px; padding:8px 0; border-top:1px solid var(--line, #8883) }
.diag-list small { align-self:center; font-variant-numeric:tabular-nums; opacity:.75 }
[data-status="skip"] { opacity:.74 }
[data-status="pass"] span:nth-child(2)::before { content:'✓ '; color:#15976a }
[data-status="fail"] span:nth-child(2) { color:var(--danger,#cf4141) }
[data-status="running"] { font-weight:600 }
</style>
