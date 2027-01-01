<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Trash2 } from 'lucide-vue-next'
import { type ListenBook, type ListenList, type ListenSource } from '@shared/media/listen'
import { service, listenApi, loadService } from '@/features/listen/service'
import { confirmDialog } from '@/lib/confirm'
import MediaCard from '@/components/MediaCard.vue'
import MediaGrid from '@/components/MediaGrid.vue'
import BrowsePanel from '@/components/BrowsePanel.vue'
import PageNav from '@/components/PageNav.vue'
import SearchBar from '@/components/SearchBar.vue'
import DiscoveryTabs from '@/features/reader/DiscoveryTabs.vue'
import CatalogSearch from '@/features/reader/CatalogSearch.vue'
import FeaturedBooks from '@/features/reader/FeaturedBooks.vue'
import { featuredPanels } from '@/features/reader/discoveryRows'
import { shelf, history, key, forget, position } from '@/features/listen/library'
import ListenDetail from '@/features/listen/ListenDetail.vue'

type Section = {key:string;title:string}
type Row = Section & {sourceName:string;ranked:boolean;items:ListenBook[]}
type Tab = 'home'|'browse'|'results'|'shelf'|'listened'
const route=useRoute()
const router=useRouter()
const available=computed(()=>service.value.items)
const initialized=ref(false)
const options=computed(()=>available.value.map(item=>({value:item.id,label:item.name})))
const source=ref<ListenSource>('')
const current=computed(()=>available.value.find(item=>item.id===source.value))
const selected=computed<string|number>({
  get:()=>source.value,
  set:value=>{
    if (typeof value!=='string' || !available.value.some(item=>item.id===value)) return
    source.value=value
    section.value='hot'
    page.value=1
  },
})
const tab=ref<Tab>('home')
const query=ref('')
const keyword=ref('')
const filter=ref('')
const section=ref('hot')
const page=ref(1)
const refresh=ref(0)
const busy=ref(false)
const error=ref('')
const chaptersOpen=computed(()=>!!route.query.id)
const rows=shallowRef<Row[]>([])
const results=shallowRef<ListenList>({items:[],more:false})
const extra=ref<Record<string,Record<string,string>>>({})
const base=computed(()=>[{key:'hot',title:current.value?.hot || '热门排行'},{key:'latest',title:'最近更新'}])
const types=computed(()=>[...base.value,...Object.entries(extra.value[source.value] || {})
  .map(([key,title])=>({key,title}))])
const panels=computed(()=>featuredPanels(rows.value))
const local=computed(()=>tab.value==='shelf'||tab.value==='listened')
const recent=computed(()=>new Map(history.value.map(r=>[key(r.book),r])))
const library=computed(()=>{
  const books=tab.value==='shelf'?shelf.value:history.value.map(r=>r.book)
  const q=filter.value.trim().toLowerCase()
  return books.filter(b=>[b.title,b.author,b.teller].join(' ').toLowerCase().includes(q))
})
function show(next:Tab,category='hot') {
  filter.value=''
  section.value=category
  page.value=1
  tab.value=next
}
function search(){
  if(!query.value.trim()) return
  keyword.value=query.value.trim()
  show('results')
}
function open(book:ListenBook){
  const batch=recent.value.get(key(book))?.batch || 1
  void router.push({name:'listen',query:{source:book.source,id:book.id,batch}})
}
async function clear(){
  if(await confirmDialog({title:'清空收听历史？',text:'本机听书进度也会清除，书架保留。',okText:'清空',danger:true})) forget()
}
function turn(n:number){
  page.value=n
  window.scrollTo(0,0)
}

let loaded=''
watch([tab,source,section,keyword,page,refresh,chaptersOpen],async (_,__,cleanup)=>{
  if (initialized.value && (chaptersOpen.value || local.value)) return
  const version=JSON.stringify([tab.value,source.value,section.value,keyword.value,page.value,refresh.value])
  if (version===loaded) return
  loaded=''
  const ctrl=new AbortController()
  const signal=ctrl.signal
  cleanup(()=>ctrl.abort())
  busy.value=true
  error.value=''
  rows.value=[]
  results.value={items:[],more:false}
  if (!initialized.value) {
    try {
      const data=await loadService(signal)
      if(signal.aborted)return
      initialized.value=true
      source.value=data.find(item=>item.id===route.query.source)?.id || data[0]?.id || ''
    } catch {
      if(!signal.aborted)error.value='听书源列表加载失败'
    } finally { if(!signal.aborted)busy.value=false }
    return
  }
  if(!available.value.length){busy.value=false;return}
  const name=source.value
  const list=(part:string)=>{
    const params=new URLSearchParams({section:part,page:String(page.value)})
    if(tab.value==='results') params.set('q',keyword.value)
    return listenApi<ListenList>(name,'list?'+params,signal)
  }
  try{
    if(tab.value==='home'){
      const groups=await Promise.allSettled(base.value.map(async row=>({
        ...row,sourceName:current.value!.name,ranked:row.key==='hot',items:(await list(row.key)).items.map(b=>({...b,subTitle:b.teller || b.author})),
      })))
      if(signal.aborted)return
      rows.value=groups.flatMap(r=>r.status==='fulfilled'&&r.value.items.length?[r.value]:[])
      if(!rows.value.length)throw Error('未能读取书目，请重试或切换来源')
      if(groups.some(r=>r.status==='rejected'))error.value='部分栏目未能加载'
    }else{
      const filters=tab.value==='browse' && !extra.value[name]
        ? listenApi<Record<string,string>>(name,'filters',signal).catch(()=>({})) : undefined
      const [data,categories]=await Promise.all([list(section.value),filters])
      if(signal.aborted)return
      results.value=data
      if(categories){
        if(Object.keys(categories).length) extra.value[name]=categories
        else error.value='暂时无法读取更多分类'
      }
    }
    loaded=version
  }catch(e){
    if(!signal.aborted)error.value=e instanceof Error?e.message:'书目加载失败'
  }finally{if(!signal.aborted)busy.value=false}
},{immediate:true})
</script>

<template>
  <ListenDetail v-if="chaptersOpen && initialized" :origin="tab" />
  <section v-else class="discovery pb-16">
    <div class="d-head browse-hero card">
      <DiscoveryTabs kind="听书" :library="tab==='shelf'" :history="tab==='listened'" :catalog="tab==='browse'"
        :can-browse="!!available.length" :count="shelf.length" @home="show('home')" @browse="show('browse')" @shelf="show('shelf')" @history="show('listened')" />
      <SearchBar v-if="local" v-model="filter" :placeholder="tab==='shelf'?'搜索书架':'搜索收听历史'" />
      <CatalogSearch v-else-if="available.length" v-model:query="query" v-model:source="selected" kind="听书" :options="options" @search="search" />
    </div>
    <p v-if="error && !local" class="mt-4 text-sm text-dim" role="alert">
      {{ error }} <button class="btn btn-soft btn-sm" @click="refresh++">重试</button>
    </p>
    <p v-if="!busy && !error && !local && !available.length" class="empty">还没有配置听书源</p>
    <template v-else-if="tab==='home'">
      <FeaturedBooks v-if="panels.length" :key="source" :displayed="panels" more :loading="busy" @pick="open" @more="show('browse',$event.key)" />
      <p v-else-if="busy" class="empty" role="status">正在读取书源…</p>
    </template>
    <div v-else-if="local" class="d-library">
      <div class="flex items-center justify-between gap-2">
        <h2 class="h-sec">{{ tab==='shelf'?'我的书架':'收听历史' }} <small class="text-xs text-faint">{{ library.length }} 本 · 仅本机</small></h2>
        <button v-if="tab==='listened' && history.length" class="btn btn-ghost btn-sm text-err" @click="clear">清空记录</button>
      </div>
      <MediaGrid :empty="library.length?'':filter?'没有匹配的书':tab==='shelf'?'在书籍详情页点击「加入书架」即可收藏':'还没有收听记录'">
        <div v-for="b in library" :key="key(b)" class="relative min-w-0">
          <MediaCard class="w-full" :title="b.title" :cover="b.cover" :tag="b.sourceName || b.source"
            :sub="recent.has(key(b))?position(recent.get(key(b))!):b.teller || b.author" @click="open(b)" />
          <button v-if="tab==='listened'" class="ico absolute left-1 top-1 bg-surface" :aria-label="'删除 '+b.title+' 的收听记录'" @click="forget(b)"><Trash2 :size="16"/></button>
        </div>
      </MediaGrid>
    </div>
    <div v-else class="d-catalog">
      <BrowsePanel :title="tab==='results'?'搜索结果 · '+keyword:current?.name || '听书'" :catalog="tab==='browse'" :count="results.items.length+' 本'"
        :category="tab==='browse'?types.find(row=>row.key===section)?.title:undefined" :category-key="section">
        <template v-if="tab==='browse'" #pills="{close}">
          <div class="category-group">
            <button v-for="row in types" :key="row.key" class="chip" :class="{on:section===row.key}"
              :aria-pressed="section===row.key" @click="show('browse',row.key);close()">{{ row.title }}</button>
          </div>
        </template>
        <MediaGrid :loading="busy" :empty="results.items.length||error?'':'暂无结果，试试其他关键词或来源'">
          <MediaCard v-for="b in results.items" :key="key(b)" :title="b.title" :cover="b.cover"
            :sub="b.teller || b.author" @click="open(b)" />
        </MediaGrid>
        <PageNav v-if="!busy && (results.more || page>1)" :page="page" :pages="0" :has-next="results.more" @change="turn" />
      </BrowsePanel>
    </div>
  </section>
</template>
