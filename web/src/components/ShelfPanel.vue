<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowRight, BookOpen, LayoutGrid, List, Pin, RefreshCw } from 'lucide-vue-next'
import { useShelfUpdates, type LibraryTools, type Picture, type ShelfItem } from '@/lib/shelfUpdates'
import type { Bookmark } from '@/lib/readerLocal'
import LazyImage from './LazyImage.vue'

const props=defineProps<{tools:LibraryTools;items:ShelfItem[];comic:boolean}>()
const emit=defineEmits<{open:[index:number,resume:boolean,picture?:Picture]}>()
const {rows,check,mark,cancel,busy,status,checking}=useShelfUpdates(props.tools,()=>props.items)
const query=ref(''), group=ref(''), scope=ref(''), sort=ref('added'), covers=ref(false)
const editing=ref(false), selected=ref(new Set<string>()), target=ref('')
const broken=ref(new Set<string>())
const labels=computed(()=>[...new Set(rows.value.map(x=>x.group).filter((g):g is string=>!!g))])
const stats=computed(()=>rows.value.filter(x=>!!x.unread&&!x.issue).length)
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
    if (scope.value==='later'&&!row.later || scope.value==='images'&&!row.pictures?.length ||
        scope.value==='unread'&&(!row.unread||row.issue) || scope.value==='finished'&&!row.finished ||
        scope.value==='issues'&&!row.issue || scope.value==='none'&&row.group) return false
    return !q || [row.title,row.author,row.sub,...row.tags??[]].some(v=>v?.toLowerCase().includes(q))
  }).sort((a,b)=>{
    const time=(x:typeof a)=>sort.value==='update'?x.snapshot?.updatedAt:sort.value==='read'?x.readAt:x.addedAt
    return Number(!!b.pinned)-Number(!!a.pinned) || (time(b)||0)-(time(a)||0) || a.index-b.index
  })
})
watch(labels,list=>{if(!list.includes(group.value))group.value=''})
watch([query,scope,group,editing],()=>selected.value.clear())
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
function reset(){query.value=group.value=scope.value=''}
function keys(){return new Set(filtered.value.map(x=>x.key))}
function drop(key:string,picture:Picture) {
  props.tools.shelf.edit(new Set([key]),item=>({...item,pictures:item.pictures?.filter(
    p=>p.page!==picture.page||p.chapter!==picture.chapter)}))
}
</script>

<template>
  <section v-if="rows.length" class="shelf" :aria-label="comic?'漫画收藏':'小说书架'">
    <header class="tools">
      <h2>{{comic?'漫画收藏':'小说书架'}} <small>{{rows.length}} 部<span v-if="stats"> · {{stats}} 部未读</span></small></h2>
      <button class="btn btn-sm" v-if="!busy" @click="check()"><RefreshCw :size="15"/>一键追更</button>
      <button class="btn btn-soft btn-sm" v-else @click="cancel">取消检查</button>
      <button class="btn btn-ghost btn-sm" :aria-pressed="editing" @click="editing=!editing">{{editing?'完成管理':'批量管理'}}</button>
    </header>
    <p v-if="status" role="status" class="note">{{status}}</p>
    <div class="tools filters">
      <input type="search" class="inp" v-model="query" :placeholder="comic?'搜索作品、作者或标签':'搜索书名、作者或书源'" aria-label="搜索收藏">
      <select class="inp" v-model="group" aria-label="收藏分组">
        <option value="">所有分组</option>
        <option v-for="name of labels" :key="name">{{name}}</option>
      </select>
      <select class="inp" v-model="scope" aria-label="筛选收藏">
        <option value="">全部作品</option><option value="unread">有未读</option>
        <option v-if="comic" value="later">稍后阅读</option>
        <option v-if="comic" value="images">图片收藏</option>
        <option v-else value="finished">已完结</option>
        <option value="none">未分组</option><option value="issues">检查异常</option>
      </select>
      <select class="inp" v-model="sort" aria-label="收藏排序">
        <option value="added">加入时间</option><option value="update">最近更新</option><option value="read">最近阅读</option>
      </select>
      <button class="view" :aria-label="covers?'列表视图':'封面视图'" :title="covers?'列表视图':'封面视图'" @click="covers=!covers">
        <List v-if="covers" :size="19"/><LayoutGrid v-else :size="19"/>
      </button>
    </div>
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
        <details v-if="comic&&row.pictures?.length" :open="scope==='images'">
          <summary>图片收藏 · {{row.pictures.length}}</summary>
          <div class="tools" v-for="p of row.pictures" :key="p.chapter+'/'+p.page">
            <button @click="emit('open',row.index,false,p)">{{p.label}} · 第 {{p.page+1}} 张</button>
            <button @click="drop(row.key,p)" aria-label="移除图片索引">移除</button>
          </div>
        </details>
      </article>
    </div>
    <p v-else class="empty">没有匹配的作品。<button class="text-primary-deep" @click="reset">清空筛选</button></p>
    <p class="note">主动检查会复用 5 分钟内的结果{{comic?'':'，跳过已完结作品'}}。单项刷新会重新获取目录和封面。标为已读仅作用于已检查的章节，保留续读位置。</p>
  </section>
  <p v-else class="empty">收藏喜欢的作品后，就能在这里找到它。</p>
</template>

<style scoped>
.shelf{display:grid;min-width:0;gap:16px}
.tools,.labels,.pick,.update{display:flex;align-items:center;gap:8px 14px;flex-wrap:wrap}
.tools h2{font-size:20px;font-weight:650;margin-right:auto}
.tools h2 small,.note,.quick,.update,.pick,details{color:var(--dim);font-size:13px;font-weight:400}
.tools button,.pick,summary{min-height:40px;display:flex;align-items:center;justify-content:center;cursor:pointer}
.tools button:disabled{opacity:.45;cursor:default}
.tools button:not(.btn):hover,.tools button[aria-pressed=true],.count,.labels,details button:first-child{color:var(--primary-deep)}
.filters{gap:8px}
.inp{min-height:42px;font-size:14px}
input.inp{flex:1 1 200px;min-width:0}
select.inp{width:auto;max-width:185px}
.view,.quick button,.batch{border-radius:10px;background:var(--tint)}
.view{width:42px;min-height:42px}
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
  .tools h2{width:100%}
  .filters{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) 42px}
  .filters input{grid-column:1/-1;font-size:16px}
  .filters select{width:100%;padding-inline:6px;font-size:13px}
  .covers{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
  .actions{gap:0 14px}
  .art{width:78px}
}
</style>
