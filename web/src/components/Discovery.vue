<script setup lang="ts">
import {readBackup,importBackup} from '@/lib/readerBackup'
import {toast} from '@/lib/toast'
import {originals,snapshot,type SnapshotKind} from '@/lib/sourceSnapshot'
import {computed,ref,watch} from 'vue'
import {ChevronRight,BookOpen,Bookmark,ArrowRight} from 'lucide-vue-next'
import SearchBar from './SearchBar.vue'
import SelectMenu from './SelectMenu.vue'
import LazyImage from './LazyImage.vue'
import SpecialSourceToggle from './SpecialSourceToggle.vue'
const props=defineProps<{kind?:string,snapshotKind?:SnapshotKind,error?:string,loading:boolean,canBrowse:boolean,options:any[],sections:any[],shelf:any[],hasSpecial?:boolean}>()
const emit=defineEmits(['restored','library','retry','browse','search','pick','saved','resume','more','source-picked'])
const query=defineModel<string>('query',{required:true})
const source=defineModel<string|number>('source',{required:true})
const includeSpecial=defineModel<boolean>('includeSpecial',{default:false})
function pickSource(value: string | number) { source.value=value; emit('source-picked', value) }
const library=ref(false)
const backupKind = computed(()=>props.kind==='小说'?'book':'comic')
const fileInput = ref<HTMLInputElement>()
function downloadBackup(){
  try {
    const data = readBackup(backupKind.value,localStorage)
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
    importBackup(backupKind.value,await file.text(),localStorage)
    emit('restored')
    toast('已合并收藏和进度，重复项保留本机记录','ok')
  } catch(e){toast(e instanceof Error && !(e instanceof SyntaxError)?e.message:'无法读取备份文件','err')}
}
function pick(b:any){emit('pick',b.sourceKey,b.id,b.title)}
const broken=ref(new Set<string>())
watch([library,()=>props.loading],([active,loading])=>{if(active&&!loading)emit("library")})
watch(source,()=>{broken.value.clear();library.value=false})
const previous=ref<any[]>([])
watch(()=>[props.snapshotKind,source.value,props.loading,props.sections,props.error],()=>{
  previous.value=[]
  if(!props.snapshotKind || props.loading || source.value==null || (!props.sections.length&&!props.error))return
  try{previous.value=snapshot(props.snapshotKind,source.value,props.sections,localStorage)}catch{}
},{immediate:true})
const displayed=computed(()=>props.sections.length?props.sections:previous.value)
const split=computed(()=>displayed.value.length===2 && displayed.value[1].ranked && !displayed.value[0].ranked && displayed.value[1].items.length>=3)
const ordered=computed(()=>displayed.value.length===2 && displayed.value[1].ranked && !displayed.value[0].ranked ? [...displayed.value].reverse() : displayed.value)
</script>
<template>
<section class="discovery">
 <div class="d-head browse-hero card">
   <div class="d-nav"><h1>{{kind||"漫画"}}</h1>
     <button :class="{active:!library}" @click="library=false">精选</button>
     <button v-if="canBrowse" @click="emit('browse')">分类</button>
     <button :class="{active:library}" @click="library=true"><Bookmark :size="16"/>我的收藏<span v-if="shelf.length">{{shelf.length}}</span></button>
   </div>
   <SearchBar v-model="query" :placeholder="'搜索'+(kind||'漫画')" @submit="emit('search')"><SelectMenu v-if="options.length" :model-value="source" :options="options" @update:model-value="pickSource"/></SearchBar>
   <SpecialSourceToggle v-if="hasSpecial" v-model="includeSpecial" class="mt-2" />
 </div>

 <div v-if="!library && !loading && snapshotKind && !sections.length && error" role="status" class="flex flex-wrap gap-2 items-center text-sm text-dim">
   <span>{{ error }}{{ previous.length ? ' · 显示本机上次加载的榜单' : '' }}</span>
   <a :href="originals[snapshotKind]" target="_blank" rel="noopener noreferrer" class="btn btn-soft btn-sm">原站榜单</a>
   <button class="btn btn-ghost btn-sm" @click="emit('retry')">重新加载</button>
 </div>
 <div v-if="library" class="d-library">
    <div class="flex items-center justify-end gap-3 mb-3 text-sm text-primary-deep">
      <button type="button" @click="downloadBackup">导出收藏和进度</button>
      <button type="button" @click="fileInput?.click()">导入备份</button>
      <input ref="fileInput" hidden type="file" accept=".json,application/json" @change="restoreBackup">
    </div>
    <div v-if="shelf.length" class="shelf-set">
      <button v-for="(b,i) in shelf" :key="b.source+b.id" @click="b.resume ? emit('resume',i) : emit('saved',i)">
       <span class="saved-cover">
        <slot v-if="b.cover&&!broken.has(b.cover)" name="cover" :item="b">
          <LazyImage :src="b.cover" alt="" class="h-full w-full object-cover" @error="broken.add(b.cover)"/>
        </slot>
        <BookOpen v-else :size="28"/>
       </span>
       <span><b>{{b.title}}</b><small>{{b.sub}}</small><strong>{{b.resume?'继续阅读':'查看作品'}} <ArrowRight :size="15"/></strong></span>
      </button>
    </div>
    <p v-if="!shelf.length" class="empty">收藏喜欢的作品后，就能在这里找到它。</p>
 </div>
 <div v-else-if="displayed.length" class="bookcase" :class="{split}">
  <section v-for="row in ordered" :key="row.key" :class="{rail:split&&!row.ranked, paired:row.items.length>=5}">
   <div class="ed-heading">
    <h2>{{row.title}}<small>{{row.sourceName}}</small></h2>
    <button v-if="sections.length" @click="emit('more',row)">查看全部<ChevronRight :size="15"/></button>
   </div>
   <div class="volumes">
    <button v-for="(b,i) in row.items.slice(0,split?(row.ranked?3:6):6)" :key="b.id" @click="pick(b)">
     <span class="jacket">
      <slot v-if="b.cover&&!broken.has(b.cover)" name="cover" :item="b">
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
.saved-cover{width:96px;aspect-ratio:8/11;display:grid;place-items:center;flex:none;overflow:hidden;border-radius:10px;color:var(--ed-blue);background:var(--tint)}
@media(max-width:760px){.saved-cover{width:78px}}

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
.saved-cover img,.jacket img{width:100%;height:100%;object-fit:cover;object-position:center}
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
