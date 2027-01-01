<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { loadSiteConfig, refreshSiteConfig } from '@/lib/siteConfig'
import { put } from '@/lib/api'
import { toast } from '@/lib/toast'
const props=defineProps<{kind:'book'|'comic'|'listen'; defaultId?:string; saveDefault?:(value:string)=>Promise<void>; items:{id:number;name:string;enabled:number;source_key?:string;is_special?:number}[]}>()
const active=computed(()=>props.items.filter(s=>s.enabled))
const key=(props.kind+'_default') as 'book_default'|'comic_default'
const selected=ref('')
const busy=ref(true)
const current=computed(()=>props.kind==='listen'?props.defaultId:selected.value)
onMounted(async()=>{
  try { if(props.kind!=='listen') selected.value=(await loadSiteConfig())[key]||'' }
  finally{busy.value=false}
})
async function set(event:Event){
  const el=event.target as HTMLSelectElement
  const value=el.value
  busy.value=true
  try{
    if(props.saveDefault) await props.saveDefault(value)
    else {
      await put('/api/blog/admin/config',{values:{[key]:value}})
      selected.value=value
      await refreshSiteConfig()
    }
    toast('默认源已更新','ok')
  }catch{el.value=current.value||'';toast('默认源保存失败','err')}
  finally{busy.value=false}
}
</script>
<template>
  <label class="src-default-pick">默认源
    <select class="inp" :disabled="busy" :value="active.some(s=>String(kind==='listen'?s.source_key:s.id)===current)?current:''" :aria-label="kind==='comic'?'默认漫画源':kind==='listen'?'默认听书源':'默认小说源'" @change="set">
      <option value="">首个已启用的源</option>
      <option v-for="s in active" :key="s.id" :value="kind==='listen'?s.source_key:s.id">{{s.name}}{{s.is_special ? ' · 特殊源' : ''}}</option>
    </select>
  </label>
</template>
