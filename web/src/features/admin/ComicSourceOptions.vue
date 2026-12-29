<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { put } from '@/lib/api'
import { adminRequest, ComicAdminSession, ComicIssue, readAdminSource, type SourcePrompt } from './comicAdminSession'
import { invalidateComicRuntime, type LoadedSource } from '@/features/comic/comicWorker'
import { cacheDeletePrefix } from '@/lib/sessionCache'
import { toast } from '@/lib/toast'
import SourceModal from './SourceModal.vue'

type Filter = { label:string; type:string; choices:{label:string; value:string}[]; value:string|null }
const props = defineProps<{ id:number; name:string; sourceKey:string }>()
const emit = defineEmits(['close'])
const settings = ref<NonNullable<LoadedSource['settings']>>([])
const filters = ref<(Omit<Filter,'value'> & {value:string|string[]|null})[]>([])
const loading = ref(true)
const saving = ref(false)
const error = ref('')
const working = ref(false)
const notice = ref('')
const hint = ref('')
const clearing = ref(false)
const prompt = shallowRef<SourcePrompt>()
const input = ref('')
const choice = ref(0)
const promptControl = ref<HTMLElement>()
let answer: (value: string | number | boolean | null) => void
let session: ComicAdminSession
const path = '/api/comic/admin/sources/' + props.id
const controller = new AbortController()
onUnmounted(()=>controller.abort())
const hasOptions = computed(()=>settings.value.length + filters.value.length > 0)

function initial(f:Filter, saved?:string|null) {
  const valid = (v:unknown)=>f.choices.some(c=>c.value===v)
  if(f.type==='multi-select'){
    for(const raw of [saved,f.value]){
      try {
        const list = JSON.parse(raw || 'null')
        if(Array.isArray(list) && list.every(valid))return list as string[]
      } catch {}
    }
    return []
  }
  return saved!==undefined && (valid(saved) || (saved===null && f.type==='dropdown')) ? saved : f.value
}
onMounted(async ()=>{
  const signal = controller.signal
  try {
    const source = await readAdminSource(props.id,signal)
    if (signal.aborted) return
    session = new ComicAdminSession('options',signal)
    session.onPrompt = (spec, respond) => {
      prompt.value = spec
      answer = respond
      input.value = ''
      choice.value = spec.initial ?? 0
      void nextTick(()=>promptControl.value?.focus())
    }
    const src = await session.load(source)
    const groups = await session.call<Filter[]>('__searchOptions')
    settings.value = src.settings || []
    filters.value = groups.map((f,i)=>({...f,value:initial(f,source.preferences?.search?.[i])}))
    if(src.capabilities?.unsupportedSettings) hint.value = '已略过暂不支持或涉及敏感信息的选项。'
  } catch (e) { error.value=e instanceof ComicIssue ? e.message : '读取书源选项失败，请重试' }
  finally { loading.value=false }
})

function respond(value:string|number|boolean|null) {
  prompt.value = undefined
  answer(value)
}

async function run(key?:string){
  if(loading.value || saving.value || working.value || clearing.value || error.value)return
  working.value=true
  notice.value=''
  const values = Object.fromEntries(settings.value.filter(x=>x.value!==undefined).map(x=>[x.key,x.value]))
  try {
    const result = await session.call<{invalid?:string; settings?:LoadedSource['settings']; message?:string}>(
      key ? '__runSetting' : '__validateSettings',[values,key],key ? 60000 : 3000)
    if(result.invalid) {
      notice.value = (settings.value.find(x=>x.key===result.invalid)?.title || '输入')+' 格式不正确，请修改后重试。'
      return
    }
    if(key) {
      if(result.settings) settings.value = result.settings
      notice.value = result.message || '操作已结束'
      invalidateComicRuntime(props.sourceKey)
      return
    }
    saving.value=true
    await adminRequest(controller.signal,signal=>put(path+'/options',{
      settings:values,
      search:filters.value.map(f=>Array.isArray(f.value)?JSON.stringify(f.value):f.value)
    },{signal}))
    cacheDeletePrefix('comic:')
    invalidateComicRuntime(props.sourceKey)
    toast('已保存书源选项','ok')
    emit('close')
  } catch (e) {
    const reason = e instanceof ComicIssue ? e.message : '操作失败'
    if(saving.value) notice.value = '保存未确认，请重新打开核对。'
    else if(session.closed) error.value = reason+'，请重新打开书源选项。'
    else notice.value = reason
  } finally {
    working.value=false
    saving.value=false
    prompt.value=undefined
  }
}

function clearData(){
  try {
    invalidateComicRuntime(props.sourceKey,true)
    toast('已清除此源在当前浏览器的运行数据','ok')
    emit('close')
  } catch { notice.value='浏览器存储不可用，清除失败' }
  clearing.value=false
}

function submit(){
  if(prompt.value?.kind==='input') respond(input.value)
  else if(prompt.value?.kind==='select') respond(choice.value)
  else if(!prompt.value && hasOptions.value) void run()
}
</script>
<template>
  <SourceModal
    :title="name + ' · 书源选项'"
    :busy="saving"
    @close="emit('close')"
    @submit="submit"
  >
    <template #description>
      <span v-if="error" class="src-cfg-err-inline" role="alert">{{ error }}</span>
      <template v-else>
        {{ loading ? '正在读取书源选项…' : hasOptions ? '保存的选项对所有访客公开。请勿填写账号或密钥。' : '该书源没有可配置选项。' }}
      </template>
    </template>
    <p v-if="notice" role="status">{{ notice }}</p>
    <template v-if="clearing">
      <p>仅清除该源在当前浏览器保存的运行数据，保留后台选项、书架与阅读记录。</p>
    </template>
    <template v-else-if="prompt">
      <label class="field">{{ prompt.title }}
        <input v-if="prompt.kind==='input'" ref="promptControl" v-model="input" class="inp" maxlength="512" autocomplete="off">
        <select v-if="prompt.kind==='select'" ref="promptControl" v-model="choice" class="inp">
          <option v-for="(o,i) in prompt.options" :key="i" :value="i">{{ o }}</option>
        </select>
      </label>
      <p v-if="prompt.invalid" role="alert" class="src-cfg-err-inline">输入未通过书源校验，请重试。</p>
      <p v-if="prompt.content">{{ prompt.content }}</p>
      <template v-if="prompt.kind==='dialog'">
        <button v-for="(o,i) in prompt.options" :key="i" type="button" class="btn" @click="respond(i)">{{ o }}</button>
      </template>
    </template>
    <p v-else-if="working" role="status">{{ saving ? '正在保存…' : '操作中，关闭可停止…' }}</p>
    <template v-else-if="!error && !loading">
      <p v-if="hint">{{ hint }}</p>
      <template v-for="s in settings" :key="s.key">
        <div v-if="s.type==='callback'" class="field">{{ s.title }}
          <button type="button" class="btn" @click="run(s.key)">{{ s.buttonText }}</button>
        </div>
        <label v-else class="field">{{ s.title }}
          <input v-if="s.type==='input'" v-model="s.value" class="inp" maxlength="512" autocomplete="off">
          <select v-else v-model="s.value" class="inp"><option v-for="(o,i) in s.options" :key="i" :value="o.value">{{ o.text }}</option></select>
        </label>
      </template>
      <template v-if="filters.length">
        <h3 class="src-opt-sub">搜索选项</h3>
        <label v-for="(f,i) in filters" :key="i" class="field">{{ f.label || '选项 '+(i+1) }}
          <select
            v-model="f.value"
            class="inp"
            :class="{ 'src-opt-multi': f.type === 'multi-select' }"
            :multiple="f.type === 'multi-select'"
          >
            <option v-if="f.type === 'dropdown'" :value="null">默认</option>
            <option v-for="o in f.choices" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </label>
      </template>
    </template>
    <template #footer>
      <template v-if="clearing">
        <button type="button" class="btn" @click="clearing=false">取消</button>
        <button type="button" class="btn src-danger" @click="clearData">确认清除</button>
      </template>
      <template v-else-if="prompt">
        <button type="button" class="btn" @click="respond(null)">取消</button>
        <button v-if="prompt.kind==='confirm'" type="button" class="btn src-primary" @click="respond(true)">确认</button>
        <button v-else-if="prompt.kind!=='dialog'" type="submit" class="btn src-primary">确定</button>
      </template>
      <template v-else>
        <button v-if="!working && !loading" type="button" class="btn src-danger" @click="clearing=true">清除运行数据</button>
        <span class="src-spacer"></span>
        <button type="button" class="btn" :disabled="saving" @click="emit('close')">关闭</button>
        <button v-if="hasOptions && !error && !working" type="submit" class="btn src-primary">保存</button>
      </template>
    </template>
  </SourceModal>
</template>
