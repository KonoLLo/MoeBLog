<script setup lang="ts">
import {confirmDialog} from '@/lib/confirm'
import {readBackup,importBackup,backupBookmarks} from './readerBackup'
import {toast} from '@/lib/toast'
import {originals,snapshot,type SnapshotKind} from './sourceSnapshot'
import {featuredPanels,isFeaturedChart} from './discoveryRows'
import {computed,ref,watch,type Component} from 'vue'
import DiscoveryTabs from './DiscoveryTabs.vue'
import FeaturedBooks from './FeaturedBooks.vue'
import ShelfPanel from './ShelfPanel.vue'
import ReadingHistory from './ReadingHistory.vue'
import type { ReadingHistory as HistoryModel } from './readingHistory'
import type { Picture } from '@/lib/shelfTypes'
import { itemKey, type LibraryTools, type ShelfItem } from './shelfUpdates'
import SearchBar from '@/components/SearchBar.vue'
import CatalogSearch from './CatalogSearch.vue'
import SelectMenu from '@/components/SelectMenu.vue'
const props=defineProps<{kind?:string,catalog?:boolean,snapshotSourceId?:number,snapshotKind?:SnapshotKind,error?:string,loading:boolean,canBrowse:boolean,options:any[],sections:any[],shelf:ShelfItem[],tools:LibraryTools & {history: HistoryModel},suggestions?:readonly {value:string;label:string;detail:string}[],searchComponent?:Component}>()
const emit=defineEmits(['home','restored','library','retry','browse','search','pick','saved','resume','more','picture','history'])
const query=defineModel<string>('query',{required:true})
const source=defineModel<string|number>('source',{required:true})
const library=ref(false)
const {active:history,query:historyQuery} = props.tools.history
function showHome(shelf: boolean, recent=false) {
  history.value = recent
  library.value = shelf
  if (props.catalog) emit('home')
}
function browse() {
  if (props.catalog) return
  history.value = false
  library.value = false
  emit('browse')
}
const shelfQuery=ref('')
const shelfGroup=ref('')
const groupNames=computed(()=>[...new Set(props.shelf.map(item=>item.group).filter((g):g is string=>!!g))])
const groupOptions=computed(()=>[
  {value:'',label:'所有分组'},
  ...groupNames.value.map(name=>({value:name,label:name})),
])
watch(groupNames,names=>{if(!names.includes(shelfGroup.value))shelfGroup.value=''})
watch(library,active=>{
  if (active && props.tools.shelf.isOwner.value) void props.tools.shelf.owner?.refresh()
  if (!active) shelfQuery.value=shelfGroup.value=''
})
function submitShelfSearch(){
  // 书架随输入实时筛选，提交时收起手机键盘。
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
}
const backupKind = computed(()=>props.kind==='小说'?'book':props.kind==='听书'?'listen':'comic')
const fileInput = ref<HTMLInputElement>()
const owner = props.tools.shelf.owner
const cloud = computed(() => !!owner?.active.value)
const localEntries = ref(0)
function checkLocal() {
  localEntries.value = 0
  if (!cloud.value || !library.value) return
  try {
    const current = new Set(props.shelf.map(itemKey))
    localEntries.value = readBackup(backupKind.value,localStorage).items
      .filter(b=>!current.has(itemKey(b))).length
  } catch { /* Guest data is never required to open the cloud shelf. */ }
}
watch([library,cloud,()=>props.shelf],checkLocal)
async function mergeLocal() {
  if (!cloud.value || !await confirmDialog({title:'合并本机收藏？',
    text:'把本机书架中缺少的作品、分组'+(backupKind.value==='comic'?'和图片索引':'')+'加入管理员云书架。本机收藏和访客进度会保留，已有云端记录不会被覆盖。',okText:'合并收藏'})) return
  try {
    await owner?.refresh()
    const entries=readBackup(backupKind.value,localStorage).items
    if (!cloud.value || !props.tools.shelf.mergeBookmarks(entries)) return
    await owner?.flush()
    if (cloud.value && !owner?.syncError.value) toast('本机收藏已合并到云书架','ok')
  } catch { toast('本机收藏读取失败','err') }
}
function downloadBackup(){
  try {
    const data = cloud.value
      ? { version:1, kind:backupKind.value, items:props.tools.shelf.items.value.map(({snapshot,issue,...item})=>item), positions:{}, history:{} }
      : readBackup(backupKind.value,localStorage)
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}))
    link.download = 'KLein-'+backupKind.value+'-'+new Date().toISOString().slice(0,10)+'.json'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),15000)
  } catch { toast('读取本机数据失败','err') }
}
async function restoreBackup(event:Event){
  const input=event.target as HTMLInputElement
  const file=input.files?.[0]
  input.value=''
  if(!file)return
  if(file.size>8*1024*1024)return toast('文件超过 8 MB','err')
  try {
    const wasCloud = cloud.value
    const raw = await file.text()
    if (wasCloud !== cloud.value || owner?.mode.value === 'checking') return toast('登录状态变化，请重新导入','err')
    if (wasCloud) {
      const entries = backupBookmarks(backupKind.value,raw)
      if (!await confirmDialog({title:'导入到云书架？',text:'仅合并缺少的收藏，保留云端进度和本机记录。',okText:'导入'})) return
      if (!cloud.value || !props.tools.shelf.mergeBookmarks(entries)) return
      await owner?.flush()
      if (cloud.value && !owner?.syncError.value) toast('云书架已合并','ok')
      return
    }
    importBackup(backupKind.value,raw,localStorage)
    emit('restored')
    toast('已合并收藏和进度，重复项保留本机记录','ok')
  } catch(e){toast(e instanceof Error && !(e instanceof SyntaxError)?e.message:'无法读取备份文件','err')}
}
function openSaved(index:number,resume:boolean,picture?:Picture) {
  if (picture) emit('picture',index,false,picture)
  else if(resume) emit('resume',index)
  else emit('saved',index)
}
function pick(b:any){emit('pick',b.sourceKey,b.id,b.title)}
watch([library,()=>props.loading],([active,loading])=>{if(active&&!loading)emit("library")})
const previous=ref<any[]>([])
watch(()=>[props.snapshotKind,props.snapshotSourceId,source.value,props.loading,props.sections,props.error],()=>{
  previous.value=[]
  if(!props.snapshotKind || source.value==null) return
  if(props.loading ? props.sections.length : !props.sections.length && !props.error) return
  try{previous.value=snapshot(props.snapshotKind,source.value,props.sections,localStorage,props.snapshotSourceId)}catch{}
},{immediate:true})
// 旧缓存可能只保留栏目名，按标题补齐榜单标识。
const displayed=computed(()=>{
  const rows=props.sections.length ? props.sections : previous.value.map(row=>({
    ...row,ranked:row.ranked||isFeaturedChart(row.title),
  }))
  return featuredPanels(rows)
})
</script>
<template>
<section class="discovery">
 <div class="d-head browse-hero card">
   <DiscoveryTabs :kind="kind" :library="library" :catalog="catalog" :history="history" :can-browse="canBrowse"
     :count="shelf.length" @home="showHome(false)" @browse="browse" @shelf="showHome(true)" @history="showHome(false,true)" />
   <SearchBar v-if="history" v-model="historyQuery" :placeholder="'搜索'+tools.history.verb+'历史'" @submit="submitShelfSearch" />
   <SearchBar v-else-if="library" v-model="shelfQuery" placeholder="搜索书架" @submit="submitShelfSearch">
     <SelectMenu :model-value="shelfGroup" :options="groupOptions" sr-label="书架分组" @update:model-value="shelfGroup=String($event)"/>
   </SearchBar>
   <CatalogSearch v-else v-model:query="query" v-model:source="source"
     :kind="kind || '漫画'" :options="options" :search-component="searchComponent" :suggestions="suggestions" @search="emit('search')" />
 </div>

 <p v-if="!catalog && !library && !history && loading && previous.length" role="status" class="mt-3 text-sm text-dim">正在更新，暂时显示上次加载的栏目</p>
 <div v-if="!catalog && !library && !history && !loading && snapshotKind && !sections.length && error" role="status" class="flex flex-wrap gap-2 items-center text-sm text-dim">
   <span>{{ error }}{{ previous.length ? ' · 显示本机上次加载的栏目' : '' }}</span>
   <a :href="originals[snapshotKind]" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm">原站榜单</a>
   <button class="btn btn-ghost btn-sm" @click="emit('retry')">重新加载</button>
 </div>
 <div v-if="history" class="d-library">
    <div v-if="owner?.syncError.value" role="status" class="text-sm text-err">
      {{owner.syncError.value}} <button class="btn btn-soft btn-sm" @click="owner.refresh()">重试</button>
    </div>
    <ReadingHistory v-if="owner?.mode.value !== 'checking'" :history="tools.history" :loading="loading"
      @open="(row,resume)=>emit('history',row,resume)" />
    <p v-else-if="!owner?.syncError.value" role="status" class="empty">加载{{tools.history.verb}}历史…</p>
 </div>
 <div v-else-if="library" class="d-library">
    <div v-if="owner?.syncError.value" class="tools text-sm text-err" role="status">
      {{owner.syncError.value}} <button class="btn btn-soft btn-sm" @click="owner.refresh()">重试</button>
    </div>
    <ShelfPanel v-if="owner?.mode.value !== 'checking' || shelf.length" :local-entries="localEntries" @merge="mergeLocal" v-model:query="shelfQuery" v-model:group="shelfGroup" :labels="groupNames"
      :tools="tools" :items="shelf" :comic="backupKind==='comic'" :listening="backupKind==='listen'" @open="openSaved"
      @backup="downloadBackup" @restore="fileInput?.click()">
      <template v-if="$slots.cover" #cover="{item}"><slot name="cover" :item="item"/></template>
    </ShelfPanel>
    <p v-else-if="!owner?.syncError.value" class="empty">加载书架…</p>
    <input ref="fileInput" hidden type="file" accept=".json,application/json" @change="restoreBackup">
 </div>
 <div v-else-if="catalog" class="d-catalog"><slot name="catalog" /></div>
 <FeaturedBooks v-else-if="displayed.length" :key="source" :displayed="displayed" :more="!!sections.length" :loading="loading"
    @more="emit('more',$event)" @pick="pick">
    <template v-if="$slots.cover" #cover="{item}"><slot name="cover" :item="item" /></template>
 </FeaturedBooks>
 <div v-else-if="!loading&&error&&!snapshotKind" class="empty">{{error}} <button class="btn btn-ghost btn-sm" @click="emit('retry')">重新加载</button></div>
 <p v-else-if="loading||!error" class="empty" role="status">{{loading?'正在读取书源…':'暂无可展示的栏目，试试搜索作品或切换书源。'}}</p>
</section>
</template>
