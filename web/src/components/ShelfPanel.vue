<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowRight, BookOpen, Check, Download, Ellipsis, LayoutGrid, List, ListChecks, Pin, RefreshCw, Search, Upload } from 'lucide-vue-next'
import { useShelfUpdates, type LibraryTools, type Picture, type ShelfItem } from '@/lib/shelfUpdates'
import type { Bookmark } from '@/lib/readerLocal'
import LazyImage from './LazyImage.vue'

const props=defineProps<{tools:LibraryTools;items:ShelfItem[];comic:boolean}>()
const emit=defineEmits<{open:[index:number,resume:boolean,picture?:Picture];backup:[];restore:[]}>()
const more=ref<HTMLDetailsElement>()
function closeMore() {
  if (!more.value?.open) return
  more.value.open=false
  more.value.querySelector('summary')?.focus()
}
function dismiss(event:Event) {
  if (more.value?.open && !more.value.contains(event.target as Node)) more.value.open=false
}
onMounted(()=>{
  document.addEventListener('pointerdown',dismiss)
  document.addEventListener('focusin',dismiss)
})
onBeforeUnmount(()=>{
  document.removeEventListener('pointerdown',dismiss)
  document.removeEventListener('focusin',dismiss)
})
const {rows,check,mark,cancel,busy,status,checking}=useShelfUpdates(props.tools,()=>props.items)
const query=ref(''), group=ref(''), covers=ref(false)
const editing=ref(false), selected=ref(new Set<string>()), target=ref('')
const broken=ref(new Set<string>())
const labels=computed(()=>[...new Set(rows.value.map(x=>x.group).filter((g):g is string=>!!g))])
const shortcuts=computed(()=>{
  const counts=new Map<string,number>()
  for(const row of rows.value) {
    for(const label of new Set([...(row.author||'').split('、'),...row.tags??[]])) {
      if (label) counts.set(label,1+(counts.get(label)??0))
    }
  }
  return [...counts].sort((a,b)=>b[1]-a[1]).slice(0,12)
})
const filtered=computed(()=>{
  const q=query.value.trim().toLowerCase()
  return rows.value.filter(row=>{
    if (group.value && group.value!==row.group) return false
    return !q || [row.title,row.author,row.sub,...row.tags??[]].some(v=>v?.toLowerCase().includes(q))
  }).sort((a,b)=>{
    return Number(!!b.pinned)-Number(!!a.pinned) || (b.addedAt||0)-(a.addedAt||0) || a.index-b.index
  })
})
watch(labels,list=>{if(!list.includes(group.value))group.value=''})
watch([query,group,editing],()=>selected.value.clear())
watch(rows,list=>{
  const keys=new Set(list.map(x=>x.key))
  for(const key of selected.value) if(!keys.has(key))selected.value.delete(key)
  if (!list.length) editing.value=false
})
function change(keys:Set<string>,patch:Partial<Bookmark>) {
  return props.tools.shelf.edit(keys,b=>({...b,...patch}))
}
function move(clear=false) {
  const label=target.value.trim()
  if (!label&&!clear) return
  if (change(selected.value,{group:clear?undefined:label})) {
    selected.value.clear()
    target.value=''
  }
}
function remove(){
  if (confirm('移除选中的 '+selected.value.size+' 部作品及其图片索引？阅读进度会保留。') &&
    props.tools.shelf.edit(selected.value,()=>null)) selected.value.clear()
}
function reset(){query.value=group.value=''}
function keys(){return new Set(filtered.value.map(x=>x.key))}
function drop(key:string,picture:Picture) {
  props.tools.shelf.edit(new Set([key]),item=>({...item,pictures:item.pictures?.filter(
    p=>p.page!==picture.page||p.chapter!==picture.chapter)}))
}
</script>

<template>
  <section v-if="rows.length" class="shelf" aria-label="我的书架">
    <div class="filters" role="group" aria-label="书架工具">
      <label class="find">
        <Search :size="17" aria-hidden="true"/>
        <input type="search" class="inp" v-model="query" placeholder="搜索书架" :title="comic?'搜索作品、作者或标签':'搜索书名、作者或书源'" aria-label="搜索书架">
      </label>
      <select class="inp" v-model="group" aria-label="收藏分组">
        <option value="">所有分组</option>
        <option v-for="name of labels" :key="name">{{name}}</option>
      </select>
      <button class="view icon" :aria-label="covers?'列表视图':'封面视图'" :title="covers?'列表视图':'封面视图'" @click="covers=!covers">
        <List v-if="covers" :size="19"/><LayoutGrid v-else :size="19"/>
      </button>
      <div class="commands">
        <button v-if="!busy" class="sync" @click="check()"><RefreshCw :size="16"/>一键追更</button>
        <button v-else class="sync" @click="cancel">取消检查</button>
        <button class="manage" :aria-pressed="editing" @click="editing=!editing">
          <Check v-if="editing" :size="17" aria-hidden="true"/><ListChecks v-else :size="17" aria-hidden="true"/>
          {{editing?'完成管理':'批量管理'}}
        </button>
        <details class="more" ref="more" @keydown.esc.prevent="closeMore">
          <summary class="icon" aria-label="更多书架操作" title="更多书架操作"><Ellipsis :size="21"/></summary>
          <div class="backup">
            <button @click="closeMore();emit('restore')"><Upload :size="17"/>导入备份</button>
            <button @click="closeMore();emit('backup')"><Download :size="17"/>导出收藏和进度</button>
          </div>
        </details>
      </div>
    </div>
    <p v-if="status" role="status" class="note">{{status}}</p>
    <div v-if="comic&&shortcuts.length" class="tools quick">
      <span>作者与标签</span>
      <button v-for="[label,count] of shortcuts" :key="label" :aria-pressed="query===label" @click="query=query===label?'':label">{{label}} <small>{{count}}</small></button>
    </div>
    <div v-if="editing" class="tools batch">
      <button @click="selected.size===filtered.length?selected.clear():selected=keys()">{{selected.size===filtered.length?'取消全选':'全选当前'}} · {{selected.size}}</button>
      <input class="inp" v-model="target" list="shelf-groups" maxlength="32" aria-label="分组名称" placeholder="新建或选择分组" @keyup.enter="selected.size&&move()">
      <datalist id="shelf-groups"><option v-for="name of labels" :key="name" :value="name"/></datalist>
      <button :disabled="!selected.size||!target.trim()" @click="move()">移入分组</button>
      <button :disabled="!selected.size" @click="move(true)">取消分组</button>
      <button :disabled="!selected.size" @click="change(selected,{pinned:true})">置顶</button>
      <button :disabled="!selected.size" @click="change(selected,{pinned:false})">取消置顶</button>
      <button :disabled="!selected.size||busy" @click="check(selected,true)">刷新选中</button>
      <button :disabled="!selected.size||busy" @click="mark(selected)">标为已读</button>
      <button :disabled="!selected.size||busy" @click="remove">移除</button>
    </div>
    <div v-if="filtered.length" class="entries" :class="{covers}">
      <article v-for="row of filtered" :key="row.key" :class="{chosen:selected.has(row.key)}">
        <label v-if="editing" class="pick"><input type="checkbox" v-model="selected" :value="row.key" :aria-label="'选择 '+row.title">选择</label>
        <div class="shelf-set">
          <button class="open" @click="emit('open',row.index,!!row.resume)">
            <span class="art">
              <slot v-if="row.cover&&!broken.has(row.cover)" name="cover" :item="row">
                <LazyImage :src="row.cover" alt="" class="h-full w-full object-cover" @error="broken.add(row.cover)"/>
              </slot>
              <BookOpen v-else :size="27"/>
            </span>
            <span class="info">
              <span v-if="row.pinned||row.group||row.finished||row.later" class="labels">
                <Pin v-if="row.pinned" :size="13" aria-label="已置顶"/>
                {{[row.group,row.finished?'已完结':'',row.later?'稍后阅读':''].filter(Boolean).join(' · ')}}
              </span>
              <b>{{row.title}}</b><small v-if="row.author">{{row.author}}</small><small>{{row.sub}}</small>
              <strong>{{row.resume?'继续阅读':'查看作品'}} <ArrowRight :size="15"/></strong>
            </span>
          </button>
        </div>
        <div class="update">
          <span v-if="row.snapshot">{{row.issue?'上次':'最新'}} · {{row.snapshot.latest}}</span>
          <span v-if="checking.has(row.key)" role="status">检查中…</span>
          <span v-else-if="row.issue" class="problem">{{row.issue}}{{row.snapshot?' · 上次未读 '+row.unread:''}}</span>
          <span v-else-if="row.snapshot" class="count">{{row.unread?row.unread+' '+(comic?'话':'章')+'未读':'已读'}}</span>
          <span v-else>尚未检查</span>
        </div>
        <div class="tools actions">
          <button :disabled="busy" @click="broken.clear();check(new Set([row.key]),true)">{{row.issue?'重试':'刷新'}}</button>
          <button v-if="row.unread&&!row.issue" :disabled="busy" @click="mark(new Set([row.key]))">标为已读</button>
          <button v-if="comic" @click="change(new Set([row.key]),{later:!row.later})">{{row.later?'取消稍后':'稍后阅读'}}</button>
          <button v-else @click="change(new Set([row.key]),{finished:!row.finished})">{{row.finished?'恢复追更':'标为完结'}}</button>
          <button @click="change(new Set([row.key]),{pinned:!row.pinned})">{{row.pinned?'取消置顶':'置顶'}}</button>
        </div>
        <details v-if="comic&&row.pictures?.length">
          <summary>图片收藏 · {{row.pictures.length}}</summary>
          <div class="tools" v-for="p of row.pictures" :key="p.chapter+'/'+p.page">
            <button @click="emit('open',row.index,false,p)">{{p.label}} · 第 {{p.page+1}} 张</button>
            <button @click="drop(row.key,p)" aria-label="移除图片索引">移除</button>
          </div>
        </details>
      </article>
    </div>
    <p v-else class="empty">没有匹配的作品。<button class="text-primary-deep" @click="reset">清空筛选</button></p>
    <details class="note"><summary>追更与已读说明</summary>主动检查会复用 5 分钟内的结果{{comic?'':'，跳过已完结作品'}}。单项刷新会重新获取目录和封面。标为已读仅作用于已检查的章节，保留续读位置。</details>
  </section>
  <div v-else class="empty">
    <p>收藏喜欢的作品后，就能在这里找到它。</p>
    <div class="tools empty-tools">
      <button @click="emit('restore')"><Upload :size="16"/>导入备份</button>
      <button @click="emit('backup')"><Download :size="16"/>导出收藏和进度</button>
    </div>
  </div>
</template>

<style scoped>
.shelf{display:grid;min-width:0;gap:16px}
.tools,.labels,.pick,.update{display:flex;align-items:center;gap:8px 14px;flex-wrap:wrap}
.note,.quick,.update,.pick,details{color:var(--dim);font-size:13px;font-weight:400}
.tools button,.pick,summary{min-height:44px;display:flex;align-items:center;justify-content:center;cursor:pointer}
.tools button:disabled{opacity:.45;cursor:default}
.tools button:not(.btn):hover,.tools button[aria-pressed=true],.count,.labels,details button:first-child{color:var(--primary-deep)}
.filters{display:grid;grid-template-columns:minmax(0,1fr) minmax(112px,auto) 44px auto;gap:8px;align-items:center}
.inp{min-height:44px;font-size:14px}
input.inp{flex:1 1 200px;min-width:0}
select.inp{min-width:0;width:100%;max-width:150px;text-overflow:ellipsis}
.find{position:relative;min-width:0}
.find svg{position:absolute;left:13px;top:50%;transform:translateY(-50%);color:var(--soft-type);pointer-events:none}
.find .inp{width:100%;padding-left:39px}
.icon,.quick button,.batch{border-radius:11px;background:var(--tint)}
.commands,.filters .icon,.commands button,.empty-tools button{display:flex;align-items:center;justify-content:center;gap:6px}
.commands{padding-left:12px;position:relative}
.commands:before{content:'';position:absolute;left:0;height:24px;border-left:1px solid var(--rule)}
.filters .icon{width:44px;height:44px;list-style:none;color:var(--ed-blue)}
.more summary::-webkit-details-marker{display:none}
.commands button{min-height:44px;border-radius:11px;white-space:nowrap;padding:0 13px;font-size:14px;font-weight:550}
.sync{background:var(--primary);color:white}
.manage{color:var(--primary-deep);background:var(--primary-soft);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--primary) 16%,transparent)}
.manage:hover,.manage[aria-pressed=true]{background:color-mix(in srgb,var(--primary) 10%,var(--primary-soft))}
.manage[aria-pressed=true]{box-shadow:inset 0 0 0 1.5px var(--primary)}
.filters .icon:hover,.more[open] .icon,.backup button:hover{background:var(--primary-soft)}
.empty-tools{color:var(--ed-blue)}
.more{position:relative}
.backup{position:absolute;z-index:10;top:calc(100% + 6px);right:0;min-width:188px;padding:5px;border-radius:15px;background:var(--surface);border:1px solid var(--rule);box-shadow:0 8px 28px #13284021}
.backup button{width:100%;justify-content:flex-start;gap:12px;color:var(--text);font-weight:450}
.backup button svg{color:var(--ed-blue)}
.empty-tools{justify-content:center;margin-top:12px;font-size:14px}
.quick{gap:6px}
.quick button{gap:7px;min-height:32px;padding:4px 10px}
.quick small{opacity:.8}
.batch{padding:12px;font-size:14px}
.entries{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:18px 30px}
article{border-top:1px solid var(--rule);padding-top:16px;min-width:0;overflow-wrap:anywhere}
.chosen{border-color:var(--primary)}
.pick{justify-content:flex-start}
.pick input{width:18px;height:18px;accent-color:var(--primary)}
.shelf .shelf-set{display:block}
.shelf .shelf-set .open{display:flex;align-items:center;width:100%;padding:0;border:0;gap:16px;text-align:left}
.art{display:grid;place-items:center;overflow:hidden;width:92px;aspect-ratio:8/11;background:var(--tint);border-radius:10px;flex:none;color:var(--ed-blue)}
.shelf .art :deep(img){width:100%;height:100%;object-fit:cover}
.info{min-width:0}
.info b,.info small{display:-webkit-box;overflow:hidden;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.labels{font-size:12px;gap:4px;margin-bottom:4px}
.update{margin-top:14px;justify-content:space-between}
.count{font-weight:600}
.problem{color:var(--text)}
.actions{font-size:13px;color:var(--dim);gap:0 18px}
summary{display:list-item;line-height:40px}
details .tools{justify-content:space-between}
.covers{grid-template-columns:repeat(auto-fill,minmax(min(100%,175px),1fr));gap:24px}
.covers .shelf-set .open{flex-direction:column;align-items:stretch;gap:10px}
.covers .art{width:100%}
.covers article{padding:0;border:0}
@media(max-width:760px){
  .filters{grid-template-columns:minmax(0,1fr) clamp(92px,28vw,150px) 44px;gap:8px 6px}
  .find .inp{font-size:16px}
  .commands{grid-column:1/-1;justify-content:flex-start;padding:0}
  .commands:before{display:none}
  .more{margin-left:auto}
  .filters select{padding-inline:5px;font-size:13px}
  .commands button{padding-inline:10px}
  .quick button{min-height:44px}
  .covers{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
  .actions{gap:0 14px}
  .art{width:78px}
}
</style>
