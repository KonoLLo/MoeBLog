<script setup lang="ts">
import {confirmDialog} from '@/lib/confirm'
import {readBackup,importBackup,backupBookmarks} from './readerBackup'
import {toast} from '@/lib/toast'
import {originals,snapshot,type SnapshotKind} from './sourceSnapshot'
import {isFeaturedChart} from './discoveryRows'
import {computed,ref,watch,type Component} from 'vue'
import {ChevronRight,BookOpen,Bookmark,History} from 'lucide-vue-next'
import ShelfPanel from './ShelfPanel.vue'
import ReadingHistory from './ReadingHistory.vue'
import type { ReadingHistory as HistoryModel } from './readingHistory'
import type { Picture } from '@/lib/shelfTypes'
import type { LibraryTools, ShelfItem } from './shelfUpdates'
import SearchBar from '@/components/SearchBar.vue'
import CatalogSearch from './CatalogSearch.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import LazyImage from '@/components/LazyImage.vue'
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
const backupKind = computed(()=>props.kind==='小说'?'book':'comic')
const fileInput = ref<HTMLInputElement>()
const owner = props.tools.shelf.owner
const cloud = computed(() => !!owner?.active.value)
const localEntries = ref(0)
function checkLocal() {
  localEntries.value = 0
  if (!cloud.value || !library.value) return
  try {
    const current = new Set(props.shelf.map(b=>JSON.stringify([b.source,b.id])))
    localEntries.value = readBackup(backupKind.value,localStorage).items
      .filter(b=>!current.has(JSON.stringify([b.source,b.id]))).length
  } catch { /* Guest data is never required to open the cloud shelf. */ }
}
watch([library,cloud,()=>props.shelf],checkLocal)
async function mergeLocal() {
  if (!cloud.value || !await confirmDialog({title:'合并本机收藏？',
    text:'把本机书架中缺少的作品、分组和图片索引加入管理员云书架。本机收藏和访客进度会保留，已有云端记录不会被覆盖。',okText:'合并收藏'})) return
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
const broken=ref(new Set<string>())
watch([library,()=>props.loading],([active,loading])=>{if(active&&!loading)emit("library")})
watch(source,()=>broken.value.clear())
const previous=ref<any[]>([])
watch(()=>[props.snapshotKind,props.snapshotSourceId,source.value,props.loading,props.sections,props.error],()=>{
  previous.value=[]
  if(!props.snapshotKind || source.value==null) return
  if(props.loading ? props.sections.length : !props.sections.length && !props.error) return
  try{previous.value=snapshot(props.snapshotKind,source.value,props.sections,localStorage,props.snapshotSourceId)}catch{}
},{immediate:true})
// 旧缓存可能只保留栏目名。只在精选页把榜单排在前面，分类仍按源顺序浏览。
const displayed=computed(()=>{
  const rows=props.sections.length ? props.sections : previous.value.map(row=>({
    ...row,ranked:row.ranked||isFeaturedChart(row.title),
  }))
  return rows.length===2 && rows[1].ranked && !rows[0].ranked ? [rows[1],rows[0]] : rows
})
const split=computed(()=>displayed.value.length===2 && displayed.value[0].ranked &&
  !displayed.value[1].ranked && displayed.value[0].items.length>=3)
</script>
<template>
<section class="discovery">
 <div class="d-head browse-hero card">
   <div class="d-nav"><h1>{{kind||"漫画"}}</h1>
     <button :class="{active:!library && !catalog && !history}" :aria-pressed="!library && !catalog && !history" @click="showHome(false)">精选</button>
     <button v-if="canBrowse || catalog" :class="{active:catalog}" :aria-pressed="catalog" @click="browse">分类</button>
     <button :class="{active:library}" :aria-pressed="library" @click="showHome(true)"><Bookmark :size="16"/>我的书架<span v-if="shelf.length">{{shelf.length}}</span></button>
     <button :class="{active:history}" :aria-pressed="history" aria-label="阅读历史" title="阅读历史" @click="showHome(false,true)">
       <History :size="17"/><span class="history-caption">历史</span>
     </button>
   </div>
   <SearchBar v-if="history" v-model="historyQuery" placeholder="搜索阅读历史" @submit="submitShelfSearch" />
   <SearchBar v-else-if="library" v-model="shelfQuery" placeholder="搜索书架" @submit="submitShelfSearch">
     <SelectMenu :model-value="shelfGroup" :options="groupOptions" sr-label="书架分组" @update:model-value="shelfGroup=String($event)"/>
   </SearchBar>
   <CatalogSearch v-else v-model:query="query" v-model:source="source" :defer-source="catalog"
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
    <p v-else-if="!owner?.syncError.value" role="status" class="empty">加载阅读历史…</p>
 </div>
 <div v-else-if="library" class="d-library">
    <div v-if="owner?.syncError.value" class="tools text-sm text-err" role="status">
      {{owner.syncError.value}} <button class="btn btn-soft btn-sm" @click="owner.refresh()">重试</button>
    </div>
    <ShelfPanel v-if="owner?.mode.value !== 'checking' || shelf.length" :local-entries="localEntries" @merge="mergeLocal" v-model:query="shelfQuery" v-model:group="shelfGroup" :labels="groupNames"
      :tools="tools" :items="shelf" :comic="backupKind==='comic'" @open="openSaved"
      @backup="downloadBackup" @restore="fileInput?.click()">
      <template v-if="$slots.cover" #cover="{item}"><slot name="cover" :item="item"/></template>
    </ShelfPanel>
    <p v-else-if="!owner?.syncError.value" class="empty">加载书架…</p>
    <input ref="fileInput" hidden type="file" accept=".json,application/json" @change="restoreBackup">
 </div>
 <div v-else-if="catalog" class="d-catalog"><slot name="catalog" /></div>
 <div v-else-if="displayed.length" class="bookcase" :class="{split}">
  <section v-for="row in displayed" :key="row.key" :class="{rail:split&&!row.ranked, paired:row.items.length>=5}">
   <div class="ed-heading">
    <h2>{{row.title}}<small>{{row.sourceName}}</small></h2>
    <button v-if="sections.length" @click="emit('more',row)">查看全部<ChevronRight :size="15"/></button>
   </div>
   <div class="volumes">
    <button v-for="(b,i) in row.items.slice(0,split?(row.ranked?3:6):6)" :key="b.id" @click="pick(b)">
     <span class="jacket">
      <slot v-if="b.cover && (sections.length || !loading) && !broken.has(b.cover)" name="cover" :item="b">
        <LazyImage :src="b.cover" alt="" class="h-full w-full object-cover" @error="broken.add(b.cover)"/>
      </slot>
      <span v-else class="paper"><BookOpen :size="20"/><b>{{b.title}}</b></span>
     </span>
     <em v-if="row.ranked">{{String(Number(i)+1).padStart(2,'0')}}</em>
     <span class="caption"><b>{{b.title}}</b><small>{{b.subTitle||b.author}}</small></span>
    </button>
   </div>
  </section>
 </div>
 <div v-else-if="!loading&&error&&!snapshotKind" class="empty">{{error}} <button class="btn btn-ghost btn-sm" @click="emit('retry')">重新加载</button></div>
 <p v-else-if="loading||!error" class="empty" role="status">{{loading?'正在读取书源…':'暂无可展示的栏目，试试搜索作品或切换书源。'}}</p>
</section>
</template>
<style scoped>
.d-nav { min-width:0; overflow-x:auto; scrollbar-width:none }
.d-nav > * { flex-shrink:0 }
.d-nav button .history-caption { background:none; color:inherit; padding:0; font-size:inherit }
@media(max-width:480px), (min-width:761px) and (max-width:970px) {
  .d-nav .history-caption { display:none }
}
@media(max-width:420px) { .discovery .d-head .d-nav { gap:clamp(3px,calc(15vw - 45px),14px) } }

.bookcase{display:grid;gap:36px;margin-top:32px}
.bookcase.split{grid-template-columns:1.83fr 1fr;gap:4%}
.bookcase section,.caption,.volumes button,.ed-heading h2{min-width:0}
.ed-heading h2{flex-wrap:wrap;overflow-wrap:anywhere}
.ed-heading button{flex:none;white-space:nowrap}
.bookcase small{display:block;color:var(--soft-type);font-size:13px;font-weight:400;line-height:1.6}
.ed-heading small{padding-left:10px;border-left:1px solid var(--line);margin-left:4px}
.volumes{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:clamp(14px,1.6vw,26px)}
.split .volumes{grid-template-columns:repeat(3,minmax(0,1fr))}
.volumes button{text-align:left;position:relative;display:flex;flex-direction:column;gap:13px}
.jacket{width:100%;aspect-ratio:2/3;border-radius:10px;overflow:hidden;background:var(--tint);box-shadow:0 5px 13px #16293714,0 1px 3px #16293714;transition:transform .2s}
.jacket img{width:100%;height:100%;object-fit:cover;object-position:center}
.paper{display:flex;height:100%;align-items:center;justify-content:center;text-align:center;flex-direction:column;gap:16px;padding:12%;background:linear-gradient(150deg,#e6eee9,#bfd5cd);color:#365748;font-family:serif}
.volumes b{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;font-size:17px;line-height:1.5;overflow-wrap:anywhere}
.caption small{margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.caption{max-width:100%}
em{font-style:normal;font-weight:750;font-size:18px;font-variant-numeric:tabular-nums;color:var(--soft-type)}
:not(.rail)>.volumes em{position:absolute;top:0;left:0;border-radius:9px 0;background:#142633db;color:white;padding:3px 10px}
.rail .volumes{display:flex;flex-direction:column;gap:14px}
.rail .volumes button{display:grid;grid-template-columns:clamp(48px,5.1vw,76px) 1fr;align-items:center}
.rail .jacket{grid-area:1/1;border-radius:6px}
.rail .paper b{display:none}
@media(hover:hover){.volumes button:hover .jacket{transform:translateY(-3px)}}
@media(max-width:900px){
 .bookcase.split,.bookcase{grid-template-columns:100%;gap:26px;margin-top:0}
 .bookcase .volumes{grid-template-columns:repeat(3,minmax(0,1fr));gap:16px 10px}
 .volumes button{gap:8px}
 .volumes b{font-size:14px}
 .bookcase small{font-size:12px}
 .rail .volumes{gap:12px}
 .rail .volumes button{grid-template-columns:52px 1fr;gap:12px}
 .rail b{font-size:16px}
 .jacket{border-radius:7px}
 .paper{padding:5px}
}
@media(min-width:1100px){
 .bookcase.split:has(.rail.paired){grid-template-columns:1.56fr 1fr;gap:3%}
 .rail.paired .volumes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
 .rail.paired .volumes button{grid-template-columns:clamp(58px,5.2vw,74px) minmax(0,1fr);gap:10px}
 .rail.paired b{font-size:15px}
}
@media(min-width:901px) and (max-width:1099px){
 .rail .volumes button:nth-child(n+5){display:none}
 .rail .volumes button{grid-template-columns:44px minmax(0,1fr)}
}
</style>
