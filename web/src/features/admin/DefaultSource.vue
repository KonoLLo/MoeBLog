<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { loadSiteConfig, refreshSiteConfig } from '@/lib/siteConfig'
import { put } from '@/lib/api'
import SelectMenu from '@/components/SelectMenu.vue'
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
const options = computed(() => [
  { value: '', label: '首个已启用的源' },
  ...active.value.map(s => ({
    value: String(props.kind === 'listen' ? s.source_key : s.id),
    label: s.name + (s.is_special ? ' · 特殊源' : ''),
  })),
])
const picked = computed(() => options.value.find(o => o.value === current.value)?.value ?? '')
async function set(option: string | number) {
  const value = String(option)
  if (busy.value || value === picked.value) return
  busy.value=true
  try{
    if(props.saveDefault) await props.saveDefault(value)
    else {
      await put('/api/blog/admin/config',{values:{[key]:value}})
      selected.value=value
      await refreshSiteConfig()
    }
    toast('默认源已更新','ok')
  }catch{toast('默认源保存失败','err')}
  finally{busy.value=false}
}
</script>
<template>
  <div class="src-default-pick">
    默认源
    <SelectMenu block :options="options" :model-value="picked" :disabled="busy"
      :sr-label="kind === 'comic' ? '默认漫画源' : kind === 'listen' ? '默认听书源' : '默认小说源'"
      @update:model-value="set" />
  </div>
</template>
