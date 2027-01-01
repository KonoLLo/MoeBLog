<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { CloudUpload, Play, Bell, BookOpen, Check, CheckCheck, CircleAlert, Clock, Download, Ellipsis, Flag, FolderInput, LayoutGrid, List, ListChecks, Pin, PinOff, RefreshCw, Trash2, Upload } from 'lucide-vue-next'
import { compareShelfRows, useShelfUpdates, type LibraryTools, type ShelfItem } from './shelfUpdates'
import type { Bookmark, Picture } from '@/lib/shelfTypes'
import LazyImage from '@/components/LazyImage.vue'

const props=defineProps<{tools:LibraryTools;items:ShelfItem[];comic:boolean;listening?:boolean;labels:string[];localEntries?:number}>()
const emit=defineEmits<{open:[index:number,resume:boolean,picture?:Picture];backup:[];restore:[];merge:[]}>()
const cloud = props.tools.shelf.isOwner
const more=ref<HTMLDetailsElement>()
function trackMore(event:Event) {
  const menu=event.currentTarget as HTMLDetailsElement
  if (menu.open) {
    if (more.value && more.value!==menu) more.value.open=false
    more.value=menu
    const rect=menu.getBoundingClientRect()
    const height=menu.querySelector<HTMLElement>('.popup')?.offsetHeight ?? 0
    const below=window.innerHeight-rect.bottom-12
    menu.classList.toggle('above',below<height && rect.top-80>below)
  } else if (more.value===menu) more.value=undefined
}
function closeMore(event:Event) {
  const menu=(event.currentTarget as HTMLElement).closest('details')
  if (!menu?.open) return
  menu.open=false
  menu.querySelector('summary')?.focus()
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
const query=defineModel<string>('query',{required:true})
const group=defineModel<string>('group',{required:true})
const covers=ref(true)
const editing=ref(false), selected=ref(new Set<string>()), target=ref('')
const broken=ref(new Set<string>())
const filtered=computed(()=>{
  const q=query.value.trim().toLowerCase()
  return rows.value.filter(row=>{
    if (group.value && group.value!==row.group) return false
    return !q || [row.title,row.author,row.sub,row.readTitle,...row.tags??[]].some(v=>v?.toLowerCase().includes(q))
  }).sort(compareShelfRows)
})
const allSelected = computed(() => filtered.value.length > 0 && selected.value.size === filtered.value.length)
const allPinned = computed(() => selected.value.size > 0 &&
  filtered.value.every(row => !selected.value.has(row.key) || row.pinned))
watch([query,group,editing],()=>{
  selected.value.clear()
  target.value=''
})
watch(filtered,list=>{
  if (!selected.value.size && rows.value.length) return
  const keys=new Set(list.map(x=>x.key))
  for(const key of selected.value) if(!keys.has(key))selected.value.delete(key)
  if (!rows.value.length) editing.value=false
})
function change(keys:Set<string>,patch:Partial<Bookmark>) {
  return props.tools.shelf.edit(keys,b=>({...b,...patch}))
}
function move(clear=false) {
  const label=target.value.trim()
  if (!label&&!clear) return
  if (change(selected.value,{group:clear?undefined:label})) {
    if (more.value) more.value.open=false
    selected.value.clear()
    target.value=''
  }
}
function remove(){
  const message=props.listening?' 部作品？收听进度会保留。':' 部作品及其图片索引？阅读进度会保留。'
  if (confirm('移除选中的 '+selected.value.size+message) &&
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
    <div v-if="!editing" class="commands" role="group" aria-label="书架工具">
      <button v-if="!busy" class="sync" @click="check()"><RefreshCw :size="16"/>一键追更</button>
      <button v-else class="sync" @click="cancel">取消检查</button>
      <button class="manage" @click="editing=true">
        <ListChecks :size="17" aria-hidden="true"/>批量管理
      </button>
      <button class="view icon" :aria-label="covers?'列表视图':'封面视图'" :title="covers?'列表视图':'封面视图'" @click="covers=!covers">
        <List v-if="covers" :size="19"/><LayoutGrid v-else :size="19"/>
      </button>
      <details class="more" @toggle="trackMore" @keydown.esc.prevent="closeMore">
        <summary class="icon" aria-label="更多书架操作" title="更多书架操作"><Ellipsis :size="21"/></summary>
        <div class="popup">
          <button v-if="cloud && localEntries" @click="closeMore($event);emit('merge')"><CloudUpload :size="17"/>合并本机收藏 · {{localEntries}}</button>
          <button @click="closeMore($event);emit('restore')"><Upload :size="17"/>导入备份</button>
          <button @click="closeMore($event);emit('backup')"><Download :size="17"/>{{cloud?'导出云端收藏':'导出收藏和进度'}}</button>
        </div>
      </details>
    </div>
    <div v-else class="batch" role="group" aria-label="批量管理书架">
      <label class="select-all">
        <input type="checkbox" :checked="allSelected" :indeterminate="selected.size>0 && !allSelected"
          :disabled="!filtered.length" @change="allSelected ? selected.clear() : selected=keys()">
        全选
      </label>
      <span class="count" role="status">已选 <b>{{selected.size}}</b> / {{filtered.length}}</span>
      <div class="batch-actions">
        <details class="more groups" @toggle="trackMore" @keydown.esc.prevent="closeMore">
          <summary :aria-disabled="!selected.size" @click="!selected.size && $event.preventDefault()">
            <FolderInput :size="17"/>分组
          </summary>
          <div class="popup">
            <label for="shelf-target">移入分组</label>
            <input id="shelf-target" v-model="target" class="inp" maxlength="32" placeholder="输入新分组或选择已有分组"
              @keyup.enter="selected.size && move()">
            <div v-if="labels.length" class="group-list">
              <button v-for="name in labels" :key="name" :aria-pressed="target===name" @click="target=name">{{name}}</button>
            </div>
            <div class="group-buttons">
              <button :disabled="!selected.size" @click="move(true)">取消分组</button>
              <button :disabled="!selected.size||!target.trim()" @click="move()">确认移入</button>
            </div>
          </div>
        </details>
        <button :disabled="!selected.size" @click="change(selected,{pinned:!allPinned})">
          <PinOff v-if="allPinned" :size="17"/><Pin v-else :size="17"/>{{allPinned?'取消置顶':'置顶'}}
        </button>
        <button v-if="busy" @click="cancel"><RefreshCw :size="17" class="animate-spin"/>取消检查</button>
        <button v-else :disabled="!selected.size" @click="check(selected,true)"><RefreshCw :size="17"/>刷新</button>
        <button :disabled="!selected.size||busy" @click="mark(selected)"><CheckCheck :size="17"/>标为{{listening?'已听':'已读'}}</button>
        <button class="remove" :disabled="!selected.size||busy" @click="remove"><Trash2 :size="17"/>移除</button>
      </div>
      <button class="done" @click="editing=false"><Check :size="17"/>完成</button>
    </div>
    <p v-if="status" role="status" class="note">{{status}}</p>
    <div v-if="filtered.length" class="entries" :class="{covers}">
      <article v-for="row of filtered" :key="row.key" :class="{chosen:selected.has(row.key)}">
        <div class="shelf-set">
          <label v-if="editing" class="pick">
            <input type="checkbox" v-model="selected" :value="row.key" :aria-label="'选择 '+row.title">
            <span><Check :size="17" :stroke-width="3" aria-hidden="true"/></span>
          </label>
          <div class="open" :inert="editing">
            <button class="art" type="button" :aria-label="(row.resume?(listening?'继续收听':'继续阅读'):'查看作品')+'《'+row.title+'》'"
              @click="emit('open',row.index,!!row.resume)">
              <slot v-if="row.cover&&!broken.has(row.cover)" name="cover" :item="row">
                <LazyImage :src="row.cover" alt="" class="h-full w-full object-cover" @error="broken.add(row.cover)"/>
              </slot>
              <BookOpen v-else :size="27"/>
              <span v-if="row.resume && !editing" class="resume-hint" aria-hidden="true"><Play :size="17" fill="currentColor"/></span>
              <span class="badges">
                <span v-if="checking.has(row.key)" class="badge" role="status" title="检查中">
                  <RefreshCw :size="14" class="animate-spin"/><span class="sr-only">检查中</span>
                </span>
                <span v-else-if="row.issue" class="badge issue" role="img" :aria-label="row.issue" :title="row.issue">
                  <CircleAlert :size="16"/>
                </span>
                <span v-else-if="row.unread" class="badge unread" role="img"
                  :aria-label="row.unread+(comic?' 话未读':listening?' 章未听':' 章未读')" :title="row.unread+(comic?' 话未读':listening?' 章未听':' 章未读')">
                  <Bell :size="14" fill="currentColor"/>{{row.unread>99?'99+':row.unread}}
                </span>
                <span v-else-if="row.snapshot&&!row.finished" class="badge" role="img" :aria-label="listening?'已听':'已读'" :title="listening?'已听':'已读'">
                  <CheckCheck :size="16"/>
                </span>
                <span v-if="row.finished" class="badge finished" role="img" aria-label="已完结" title="已完结">
                  <Flag :size="14" fill="currentColor"/>
                </span>
              </span>
            </button>
            <span class="info">
              <span class="entry-title">
                <Pin v-if="row.pinned" :size="14" role="img" aria-label="已置顶"/>
                <Clock v-if="row.later" :size="14" role="img" aria-label="稍后阅读"/>
                <button type="button" :title="row.title" :aria-label="'查看详情《'+row.title+'》'" @click="emit('open',row.index,false)">{{row.title}}</button>
              </span>
              <small v-if="row.author" :title="row.author">{{row.author}}</small>
              <small v-if="row.sub || (covers && row.readTitle)" :title="row.sub">{{[row.sub, covers && row.readTitle].filter(Boolean).join(' · ')}}</small>
              <small v-if="!covers && row.readTitle" class="chapter" :title="row.readTitle">{{row.readTitle}}</small>
            </span>
          </div>
          <details v-if="!editing" class="more item-menu" @toggle="trackMore" @keydown.esc.prevent="closeMore">
            <summary :aria-label="row.title+'的更多操作'" title="更多操作"><Ellipsis :size="19"/></summary>
            <div class="popup" @click="closeMore">
              <div v-if="row.issue||row.snapshot||row.finished" class="summary">
                <p v-if="row.finished">已完结</p>
                <p v-if="row.issue">{{row.issue}}</p>
                <template v-if="row.snapshot">
                  <p>{{row.issue?'上次':'最新'}} · {{row.snapshot.latest}}</p>
                  <p>{{row.unread?row.unread+(comic?' 话未读':listening?' 章未听':' 章未读'):listening?'已听':'已读'}}</p>
                </template>
              </div>
              <button :disabled="busy" @click="broken.clear();check(new Set([row.key]),true)"><RefreshCw :size="16"/>{{row.issue?'重试':'刷新'}}</button>
              <button v-if="row.unread&&!row.issue" :disabled="busy" @click="mark(new Set([row.key]))"><CheckCheck :size="16"/>标为{{listening?'已听':'已读'}}</button>
              <button v-if="comic" @click="change(new Set([row.key]),{later:!row.later})"><Clock :size="16"/>{{row.later?'取消稍后':'稍后阅读'}}</button>
              <button v-else @click="change(new Set([row.key]),{finished:!row.finished})"><Flag :size="16"/>{{row.finished?'恢复追更':'标为完结'}}</button>
              <button @click="change(new Set([row.key]),{pinned:!row.pinned})">
                <PinOff v-if="row.pinned" :size="16"/><Pin v-else :size="16"/>{{row.pinned?'取消置顶':'置顶'}}
              </button>
            </div>
          </details>
        </div>
        <details v-if="!editing&&comic&&row.pictures?.length">
          <summary>图片收藏 · {{row.pictures.length}}</summary>
          <div class="tools" v-for="p of row.pictures" :key="p.chapter+'/'+p.page">
            <button @click="emit('open',row.index,false,p)">{{p.label}} · 第 {{p.page+1}} 张</button>
            <button @click="drop(row.key,p)" aria-label="移除图片索引">移除</button>
          </div>
        </details>
      </article>
    </div>
    <p v-else class="empty">没有匹配的作品。<button class="text-primary-deep" @click="reset">清空筛选</button></p>
  </section>
  <div v-else class="empty">
    <p>{{cloud?'云书架暂无收藏':'收藏喜欢的作品后，就能在这里找到它。'}}</p>
    <div class="tools empty-tools">
      <button v-if="cloud && localEntries" @click="emit('merge')"><CloudUpload :size="16"/>合并本机收藏 · {{localEntries}}</button>
      <button @click="emit('restore')"><Upload :size="16"/>导入备份</button>
      <button @click="emit('backup')"><Download :size="16"/>{{cloud?'导出云端收藏':'导出收藏和进度'}}</button>
    </div>
  </div>
</template>

<style scoped>
.shelf{display:grid;min-width:0;gap:16px}
.tools{display:flex;align-items:center;gap:8px 14px;flex-wrap:wrap}
.note,details{color:var(--dim);font-size:13px;font-weight:400}
.tools button,summary{min-height:44px;display:flex;align-items:center;justify-content:center;cursor:pointer}
.tools button:disabled,.popup button:disabled{opacity:.45;cursor:default}
.tools button:not(.btn):hover,.tools button[aria-pressed=true],details button:first-child{color:var(--primary-deep)}
.icon{border-radius:var(--radius-control);background:var(--tint)}
.commands,.commands .icon,.commands button,.empty-tools button{display:flex;align-items:center;justify-content:center;gap:6px}
.commands .icon{width:44px;height:44px;list-style:none;color:var(--ed-blue)}
.commands{justify-content:flex-end}
.commands button.icon{padding:0;flex:none}
.more summary::-webkit-details-marker{display:none}
.commands button{min-height:44px;border-radius:var(--radius-control);white-space:nowrap;padding:0 13px;font-size:14px;font-weight:550}
.sync{background:var(--primary);color:var(--on-primary)}
.sync:hover{background:var(--primary-deep)}
.manage{color:var(--primary-deep);background:var(--primary-soft)}
.manage:hover{background:color-mix(in srgb,var(--primary) 10%,var(--primary-soft))}
.commands .icon:hover,.more[open] .icon,.popup button:hover{background:var(--primary-soft)}
.empty-tools{color:var(--ed-blue)}
.more{position:relative}
.popup{position:absolute;z-index:10;top:calc(100% + 6px);right:0;min-width:188px;padding:5px;border-radius:15px;background:var(--surface);border:1px solid var(--rule);box-shadow:0 8px 28px #13284021}
.shelf .popup button{display:flex;align-items:center;min-height:44px;border:0;border-radius:10px;padding:0 12px;font-size:14px;width:100%;justify-content:flex-start;gap:12px;color:var(--text);font-weight:450}
.popup button svg{color:var(--ed-blue)}
.empty-tools{justify-content:center;margin-top:12px;font-size:14px}
.batch {
  display:flex; align-items:center; gap:12px;
  padding:7px 9px 7px 16px; border-radius:var(--r-l);
  background:var(--surface); border:1px solid var(--line); box-shadow:var(--sh-1);
  font-size:14px; font-weight:550;
}
.batch-actions,.select-all,.batch-actions>button,.groups summary,.done {
  display:flex; align-items:center; justify-content:center; gap:7px; white-space:nowrap;
}
.select-all { min-height:42px; cursor:pointer; user-select:none; }
.select-all input { width:17px; height:17px; accent-color:var(--primary); }
.count { font-size:13px; color:var(--dim); font-variant-numeric:tabular-nums; white-space:nowrap; }
.count b { color:var(--primary); }
.batch-actions { margin-left:auto; gap:3px; }
.batch-actions>button,.groups summary,.done {
  min-height:42px; padding:0 12px; border-radius:var(--r-s); line-height:1.3;
}
.groups summary { list-style:none; color:var(--text); font-size:14px; font-weight:550; }
.batch-actions>button:enabled:hover,.groups[open] summary,.groups summary:not([aria-disabled=true]):hover {
  color:var(--primary); background:var(--primary-soft);
}
.batch-actions>button:disabled,.groups summary[aria-disabled=true] { color:var(--faint); opacity:.65; cursor:default; }
.batch-actions .remove:enabled { color:var(--err); }
.batch-actions .remove:enabled:hover { background:var(--err-soft); }
.done { background:var(--primary); color:var(--on-primary); padding-inline:16px; }
.done:hover { background:var(--primary-deep); }
.groups .popup { width:min(306px,calc(100vw - 60px)); padding:14px; display:grid; grid-template-columns:minmax(0,1fr); gap:12px; }
.groups label { font-size:15px; font-weight:650; color:var(--text); }
.groups .inp { width:100%; min-width:0; font-size:16px; }
.group-list { display:flex; flex-wrap:wrap; gap:6px; max-height:124px; overflow:auto; }
.groups .group-list button { width:auto; max-width:100%; min-height:34px; overflow-wrap:anywhere; background:var(--tint); }
.groups .group-list button[aria-pressed=true] { background:var(--primary-soft); color:var(--primary); }
.group-buttons { display:flex; gap:8px; }
.groups .group-buttons button { justify-content:center; }
.groups .group-buttons button:last-child { color:var(--on-primary); background:var(--primary); }
@media(max-width:870px) {
  .batch { display:grid; grid-template-columns:auto 1fr auto; gap:4px 12px; padding:6px 10px 5px; }
  .batch-actions { grid-column:1/-1; grid-row:2; display:grid; grid-template-columns:repeat(5,minmax(0,1fr));
    margin:0; border-top:1px solid var(--line); padding-top:4px; }
  .batch-actions>button,.groups summary { flex-direction:column; gap:4px; font-size:12px; min-height:50px; padding:0; }
  .groups .popup { left:0; right:auto; }
  .done { min-height:36px; padding-inline:12px; }
}
@media(max-width:355px) {
  .batch-actions>button,.groups summary { font-size:11px; }
}
.entries{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr));gap:18px 30px}
article{border-top:1px solid var(--rule);padding-top:16px;min-width:0;overflow-wrap:anywhere}
.chosen{border-color:var(--primary)}
.pick { position:absolute; inset:0; z-index:1; cursor:pointer; border-radius:10px; }
.pick input { position:absolute; width:1px; height:1px; opacity:0; }
.pick span {
  display:grid; place-items:center; position:absolute; top:9px; right:9px;
  width:25px; height:25px; border-radius:50%; border:2px solid #fff; color:white;
  background:#17203155; box-shadow:0 1px 5px #10172355;
}
.pick input:not(:checked)+span svg { visibility:hidden; }
.pick input:checked+span { background:var(--primary); color:var(--on-primary); }
.pick:has(input:focus-visible) { outline:2px solid var(--primary); outline-offset:6px; }
.chosen .art { outline:3px solid var(--primary); outline-offset:2px; }
.chosen .entry-title { color:var(--primary-deep); }
.chosen .art::after { content:''; position:absolute; inset:0; background:color-mix(in srgb,var(--primary) 12%,transparent); }
.shelf-set{position:relative}
.open{display:flex;align-items:stretch;gap:15px}
.art{position:relative;display:grid;place-items:center;overflow:hidden;width:92px;aspect-ratio:8/11;align-self:flex-start;background:var(--tint);border-radius:10px;flex:none;color:var(--ed-blue)}
.art :deep(img){width:100%;height:100%;object-fit:cover}
.info{display:flex;flex:1;flex-direction:column;align-items:flex-start;min-width:0;gap:3px}
.entry-title{display:flex;align-items:center;gap:4px;width:100%;padding-right:44px}
.entry-title svg{flex:none;color:var(--primary-deep)}
.entry-title button,.info small{max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.entry-title button{font-size:18px;line-height:1.35}
.info small{font-size:13px;line-height:1.35;color:var(--soft-type)}
.entry-title button{font-weight:700;text-align:left}
.entries:not(.covers) .info{justify-content:center;gap:6px}
.info .chapter{color:var(--ed-blue)}
.art{padding:0;border:0}
.resume-hint{position:absolute;bottom:8px;right:8px;display:grid;place-items:center;width:30px;height:30px;padding-left:2px;border-radius:50%;background:#10172365;border:1px solid #ffffff80;color:white;backdrop-filter:blur(6px);pointer-events:none}
.covers .resume-hint{width:36px;height:36px;bottom:10px;right:10px}
@media(hover:hover){
  .entry-title button:hover{color:var(--ed-blue)}
  .art:hover .resume-hint{background:#101723aa}
}
@media(hover:hover) and (prefers-reduced-motion:no-preference){
  .art :deep(img){transition:transform .24s ease-out}
  .art:hover :deep(img){transform:scale(1.045)}
}
.badges{position:absolute;top:6px;left:6px;display:grid;justify-items:start;gap:4px}
.badge{display:flex;align-items:center;justify-content:center;gap:3px;min-width:24px;height:24px;padding:0 5px;border-radius:12px;background:#263341e6;color:white;font-size:12px;font-weight:650;box-shadow:0 1px 4px #0003}
.badge.unread{background:#0066d4}
.badge.finished{background:#137652}
.badge.issue{background:#b34209}
.item-menu{position:absolute;top:0;right:0}
.item-menu summary{display:grid;place-items:center;width:44px;list-style:none}
.item-menu summary svg{width:29px;height:29px;border-radius:var(--radius-control);padding:5px;background:var(--surface);color:var(--ed-blue)}
.item-menu summary:hover svg,.item-menu[open] summary svg{background:var(--primary-soft)}
.item-menu .popup{width:184px;min-width:0;top:100%}
.more.above .popup{top:auto;bottom:100%}
:global(#app>main:has(.shelf .more[open])){z-index:11}
.summary{padding:6px 10px 10px;border-bottom:1px solid var(--rule);line-height:1.5}
.covers .entry-title{padding-right:0}
.covers .item-menu summary svg{box-shadow:0 1px 5px #0002}
summary{display:list-item;line-height:40px}
details .tools{justify-content:space-between}
.covers{grid-template-columns:repeat(auto-fill,minmax(min(100%,175px),1fr));gap:24px}
.covers .shelf-set .open{flex-direction:column;align-items:stretch;gap:10px}
.covers .art{width:100%}
.covers article{padding:0;border:0}
@media(max-width:360px){
  .shelf .commands button:not(.icon){padding-inline:7px;gap:4px;font-size:13px}
}
@media(max-width:760px){
  .commands{justify-content:flex-start;flex-wrap:wrap}
  .commands .view{margin-left:auto}
  .commands button{padding-inline:10px}
  .covers{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
  .covers article:nth-child(odd) .item-menu .popup{right:-56px}
  .art{width:78px}
  .entry-title button{font-size:16px}
  .entries:not(.covers) .info{gap:4px}
  .info small{font-size:12px}
}
</style>
