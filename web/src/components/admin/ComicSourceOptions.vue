<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { api, put } from '@/lib/api'
import { callSource, loadSources, type LoadedSource } from '@/lib/comicWorker'
import { cacheDeletePrefix } from '@/lib/sessionCache'
import { toast } from '@/lib/toast'
import SourceModal from './SourceModal.vue'

type Filter = { label:string; type:string; choices:{label:string; value:string}[]; value:string|null }
type Source = { source_key:string; script:string; preferences?:{
  settings?:Record<string,string|number|boolean>; search?:(string|null)[]
}}
const props = defineProps<{ id:number; name:string }>()
const emit = defineEmits(['close'])
const settings = ref<NonNullable<LoadedSource['settings']>>([])
const filters = ref<(Omit<Filter,'value'> & {value:string|string[]|null})[]>([])
const loading = ref(true)
const saving = ref(false)
const error = ref('')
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
    const {source:s} = await api<{source:Source}>(path,{signal})
    const {loaded} = await loadSources([{key:s.source_key,script:s.script,settings:s.preferences?.settings}],signal)
    const src = loaded[0]
    if(!src) throw Error()
    const groups = await callSource<Filter[]>(src.key,'__searchOptions',[],undefined,signal,{fresh:true})
    settings.value = (src.settings||[]).map(item=>({...item}))
    filters.value = groups.map((f,i)=>({...f,value:initial(f,s.preferences?.search?.[i])}))
  } catch { error.value='读取书源选项失败，请重试' }
  finally { loading.value=false }
})
async function save(){
  if(loading.value||saving.value)return
  saving.value=true
  let ok=false
  try {
    await put(path+'/options',{
      settings:Object.fromEntries(settings.value.filter(x=>x.value!==undefined).map(x=>[x.key,x.value])),
      search:filters.value.map(f=>Array.isArray(f.value)?JSON.stringify(f.value):f.value)
    })
    cacheDeletePrefix('comic:')
    toast('已保存书源选项','ok')
    ok=true
  } catch { toast('保存失败，请重试','err') }
  finally { saving.value=false }
  if(ok) emit('close')
}
</script>
<template>
  <SourceModal
    :title="name + ' · 书源选项'"
    :busy="saving"
    @close="emit('close')"
    @submit="save"
  >
    <template #description>
      <span v-if="error" class="src-cfg-err-inline" role="alert">{{ error }}</span>
      <template v-else>
        {{ loading ? '正在读取书源选项…' : hasOptions ? '以下选项对所有访客生效。请勿填写账号或密钥。' : '该书源没有可配置选项。' }}
      </template>
    </template>
    <template v-if="!error && !loading">
      <label v-for="s in settings" :key="s.key" class="field">{{ s.title }}
        <select v-model="s.value" class="inp"><option v-for="(o,i) in s.options" :key="i" :value="o.value">{{ o.text }}</option></select>
      </label>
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
      <button type="button" class="btn" :disabled="saving" @click="emit('close')">关闭</button>
      <span class="src-spacer"></span>
      <button v-if="hasOptions" type="submit" class="btn src-primary" :disabled="loading || saving">保存</button>
    </template>
  </SourceModal>
</template>
