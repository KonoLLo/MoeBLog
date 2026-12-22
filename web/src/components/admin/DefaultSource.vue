<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { loadSiteConfig, refreshSiteConfig } from '@/lib/siteConfig'
import { put } from '@/lib/api'
import { toast } from '@/lib/toast'
const props=defineProps<{kind:'book'|'comic'|'video'; items:{id:number;name:string;enabled:number;is_special?:number}[]}>()
const active=computed(()=>props.items.filter(s=>s.enabled))
const key=(props.kind+'_default') as 'book_default'|'comic_default'|'video_default'
const selected=ref('')
const busy=ref(true)
onMounted(async()=>{try{selected.value=(await loadSiteConfig())[key]||''}finally{busy.value=false}})
async function set(event:Event){
  const el=event.target as HTMLSelectElement
  const value=el.value
  busy.value=true
  try{
    await put('/api/blog/admin/config',{values:{[key]:value}})
    selected.value=value
    await refreshSiteConfig()
    toast('默认源已更新','ok')
  }catch{el.value=selected.value;toast('默认源保存失败','err')}
  finally{busy.value=false}
}
</script>
<template>
  <label class="src-default-pick">默认源
    <select class="inp" :disabled="busy" :value="active.some(s=>String(s.id)===selected)?selected:''" :aria-label="kind==='video'?'默认视频源':kind==='comic'?'默认漫画源':'默认小说源'" @change="set">
      <option value="">首个已启用的源</option>
      <option v-for="s in active" :key="s.id" :value="s.id">{{s.name}}{{s.is_special ? ' · 特殊源' : ''}}</option>
    </select>
  </label>
</template>
