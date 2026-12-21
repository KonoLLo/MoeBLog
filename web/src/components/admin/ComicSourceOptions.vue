<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { api, put } from '@/lib/api'
import { callSource, loadSources, type LoadedSource } from '@/lib/comicWorker'
import { cacheDeletePrefix } from '@/lib/sessionCache'
import { toast } from '@/lib/toast'

type Filter = { label:string; type:string; choices:{label:string; value:string}[]; value:string|null }
type Source = { source_key:string; script:string; preferences?:{
  settings?:Record<string,string|number|boolean>; search?:(string|null)[]
}}
const props = defineProps<{ id:number; name:string }>()
const emit = defineEmits(['close'])
const dialog = ref<HTMLDialogElement>()
const settings = ref<NonNullable<LoadedSource['settings']>>([])
const filters = ref<(Omit<Filter,'value'> & {value:string|string[]|null})[]>([])
const busy = ref(true)
const error = ref('')
const path = '/api/comic/admin/sources/' + props.id
const controller = new AbortController()
onUnmounted(()=>controller.abort())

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
  dialog.value?.showModal()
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
  finally { busy.value=false }
})
async function save(){
  if(busy.value)return
  busy.value=true
  try {
    await put(path+'/options',{
      settings:Object.fromEntries(settings.value.filter(x=>x.value!==undefined).map(x=>[x.key,x.value])),
      search:filters.value.map(f=>Array.isArray(f.value)?JSON.stringify(f.value):f.value)
    })
    cacheDeletePrefix('comic:')
    toast('已保存书源选项','ok')
    dialog.value?.close()
  } catch { toast('保存失败，请重试','err') }
  finally { busy.value=false }
}
</script>
<template>
  <dialog ref="dialog" class="card m-auto w-[min(92vw,30rem)] max-h-[85dvh] overflow-auto text-inherit" @close="emit('close')">
    <form class="grid gap-4" @submit.prevent="save">
      <h2 class="h-sec">{{ name }} · 书源选项</h2>
      <p class="text-sm text-dim">{{ error || (busy?'处理中…':settings.length+filters.length?'以下选项对所有访客生效。请勿填写账号或密钥。':'该书源没有可配置选项。') }}</p>
      <label v-for="s in settings" :key="s.key" class="grid gap-1">{{ s.title }}
        <select v-model="s.value" class="input min-w-0"><option v-for="(o,i) in s.options" :key="i" :value="o.value">{{ o.text }}</option></select>
      </label>
      <h3 v-if="filters.length">搜索选项</h3>
      <label v-for="(f,i) in filters" :key="i" class="grid gap-1">{{ f.label || '选项 '+(i+1) }}
        <select v-model="f.value" class="input min-w-0" :style="f.type==='multi-select'?{height:'8rem'}:undefined" :multiple="f.type==='multi-select'">
          <option v-if="f.type==='dropdown'" :value="null">默认</option>
          <option v-for="o in f.choices" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </label>
      <div class="flex justify-end gap-2">
        <button type="button" class="btn btn-ghost" @click="dialog?.close()">关闭</button>
        <button v-if="settings.length+filters.length" class="btn" :disabled="busy">保存</button>
      </div>
    </form>
  </dialog>
</template>
