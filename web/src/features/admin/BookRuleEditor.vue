<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { api, ApiError, put } from '@/lib/api'
import type { BookSource } from '@/features/book/source'
import { maxSampleLength, previewRule } from '@/features/book/source/bookRulePreview'
import { bookRuleGroups, maxRuleLength, ruleField } from '@shared/book/bookRuleFields'
import { problem, within } from '@/lib/mediaRuntime'
import { cacheDeletePrefix } from '@/lib/sessionCache'
import { toast } from '@/lib/toast'
import SourceModal from './SourceModal.vue'

const props=defineProps<{target:{id:number;name:string}}>()
const emit=defineEmits<{close:[];saved:[];unauthorized:[]}>()
const controller=new AbortController()
const source=shallowRef<BookSource>()
const error=ref('')
const saving=ref(false)
const previewing=ref(false)
const choice=ref('ruleSearch.name')
const fields=bookRuleGroups.flatMap(g=>g.fields.map(field=>({group:g.key,field,id:g.key+'.'+field})))
const selected=computed(()=>fields.find(f=>f.id===choice.value)!)
const current=computed(()=>ruleField(source.value,selected.value.group,selected.value.field))
const draft=ref('')
const dirty=computed(()=>current.value!==undefined && draft.value!==current.value)
const sample=ref('')
const output=ref('')
const discard=ref(false)
watch(current,original=>{draft.value=original??''})
watch([choice,draft,sample],()=>{output.value='';discard.value=false})
onBeforeUnmount(()=>controller.abort())
onMounted(async()=>{
  try {
    const {id}=props.target
    const loaded=await within(controller.signal,8000,signal=>api<{
      source:{id:number;name:string;source_url:string;rule_json:string}
    }>('/api/read/admin/sources/'+id,{signal,cache:'no-store'}))
    const rule:BookSource=JSON.parse(loaded.source.rule_json)
    if(loaded.source.id!==id || !rule || typeof rule!=='object' || Array.isArray(rule)) throw Error('规则解析异常')
    source.value={...rule,sourceId:id,bookSourceUrl:rule.bookSourceUrl||loaded.source.source_url,
      bookSourceName:rule.bookSourceName||loaded.source.name}
  } catch(e) {
    if(e instanceof ApiError && e.status===401)return emit('unauthorized')
    error.value='无法读取书源规则，请关闭后重试。'
  }
})
function close(){
  if(dirty.value){discard.value=true;return}
  emit('close')
}
async function preview(){
  if(!source.value||previewing.value||saving.value||!sample.value.trim()||!draft.value.trim())return
  previewing.value=true
  output.value=''
  try {
    const {group,field}=selected.value
    const result=await previewRule(source.value,group,field,draft.value,sample.value,controller.signal)
    output.value=result ? result.slice(0,1500)+(result.length>1500?'…（已截断）':'') : '规则无匹配或结果为空'
  } catch(e) {
    output.value=String(e).includes('此处不支持网络')?'本地预览不支持网络请求':'预览失败 · '+problem(e)
  } finally {previewing.value=false}
}
async function save(){
  if(!source.value||!dirty.value||saving.value||previewing.value||draft.value.length>maxRuleLength)return
  saving.value=true
  try {
    const {group,field}=selected.value
    await put('/api/read/admin/sources/'+props.target.id+'/rule-field',{
      group,field,previous:current.value,value:draft.value,
    },{signal:controller.signal})
    cacheDeletePrefix('book:')
    toast('已保存所选规则','ok')
    emit('saved')
  } catch(e) {
    if(controller.signal.aborted)return
    if(e instanceof ApiError && e.status===401)return emit('unauthorized')
    toast(e instanceof ApiError && e.status===409?'书源已更新，请复制草稿并重新打开':'规则保存失败，请检查后重试','err')
  } finally {saving.value=false}
}
</script>
<template>
  <SourceModal title="编辑书源规则" :description="target.name" :busy="saving" @close="close">
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="!source" role="status">正在读取规则…</p>
    <template v-else>
      <label class="field">规则字段
        <select v-model="choice" class="inp" :disabled="dirty||saving||previewing">
          <optgroup v-for="g in bookRuleGroups" :key="g.key" :label="g.name">
            <option v-for="f in g.fields" :key="f" :value="g.key+'.'+f">{{ g.name }} · {{ f }}</option>
          </optgroup>
        </select>
      </label>
      <p v-if="current===undefined" class="src-modal-note">原字段格式不支持单独修改。</p>
      <template v-else>
        <label class="field">规则草稿
          <textarea v-model="draft" class="ta code" :maxlength="maxRuleLength" :disabled="saving||previewing" spellcheck="false" placeholder="填写当前字段的解析规则"></textarea>
        </label>
        <div v-if="dirty" class="flex flex-wrap items-center gap-2">
          <span class="src-modal-note">{{ draft.trim()?'有未保存的修改，保存或还原后可切换字段。':'保存将清空当前字段。' }}</span>
          <button type="button" class="src-btn" :disabled="saving||previewing" @click="draft=current">还原</button>
        </div>
        <label class="field">测试样本
          <textarea v-model="sample" class="ta code" :disabled="saving||previewing" :maxlength="maxSampleLength" spellcheck="false"
            placeholder="粘贴脱敏 HTML 或 JSON。字段规则请提供单行节点或对象，净化规则请提供原文片段。"></textarea>
        </label>
        <p class="src-modal-note">只对样本运行当前规则，不请求源站，不保存样本和预览。列表最多展示前三项。请勿粘贴私人信息。</p>
        <button type="button" class="btn btn-soft" :disabled="!draft.trim()||!sample.trim()||saving||previewing" @click="preview">{{ previewing?'预览中…':'预览规则' }}</button>
        <pre v-if="output" class="output" role="status">{{ output }}</pre>
      </template>
    </template>
    <template #footer>
      <template v-if="discard">
        <span>放弃未保存的修改？</span>
        <button type="button" class="src-btn" @click="discard=false">继续编辑</button>
        <button type="button" class="src-btn danger" @click="emit('close')">放弃修改</button>
      </template>
      <template v-else>
        <button type="button" class="btn" :disabled="saving" @click="close">关闭</button>
        <button type="button" class="btn src-primary" :disabled="!dirty||saving||previewing||draft.length>maxRuleLength" @click="save">{{ saving?'保存中…':'保存此规则' }}</button>
      </template>
    </template>
  </SourceModal>
</template>
<style scoped>
.code,.output{font:13px/1.6 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;min-width:0}
.code.ta{min-height:88px;height:98px;resize:vertical}
.output{max-height:180px;overflow:auto;padding:12px;background:var(--src-wash);border-radius:8px}
</style>
