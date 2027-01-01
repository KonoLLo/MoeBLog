<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { ListenBook, ListenList } from '@shared/media/listen'
import { service, listenApi, loadService } from '@/features/listen/service'
import { mediaPages, PAGE_SIZE } from '@/lib/mediaPages'
import { sourceLabel } from '@/lib/sourceSearch'
import MediaCard from '@/components/MediaCard.vue'
import MediaGrid from '@/components/MediaGrid.vue'
import BrowsePanel from '@/components/BrowsePanel.vue'
import PageNav from '@/components/PageNav.vue'
import Discovery from '@/features/reader/Discovery.vue'
import { itemKey } from '@/features/reader/shelfUpdates'
import { useListenLibrary } from '@/features/listen/library'
import ListenDetail from '@/features/listen/ListenDetail.vue'
import ListenResults from '@/features/listen/ListenResults.vue'

type Section = {key:string;title:string}
type Row = Section & {sourceName:string;ranked:boolean;items:ListenBook[]}
const route = useRoute()
const router = useRouter()
const library = useListenLibrary()
const { shelf, displayShelf, loadRecent, fillCovers } = library
const initialized = ref(false)
const source = ref<string|number>('')
const available = computed(()=>service.value.items)
const options = computed(()=>available.value.length ? [
  {value:'',label:'全部书源（搜索普通源）'},
  ...available.value.map(item=>({value:item.id,label:sourceLabel(item.name,item.special),browseOnly:item.special})),
] : [])
const previewSource = ref('')
const current = computed(()=>available.value.find(item=>item.id===(source.value || previewSource.value)) || available.value[0])
const tab = ref<'home'|'browse'|'results'>('home')
const origin = ref('home')
const autoResume = ref(false)
const query = ref('')
const section = ref('hot')
const sort = ref<'default'|'name'>('default')
const sortOptions = [{value:'default',label:'默认排序'},{value:'name',label:'按书名'}]
const page = ref(1)
const refresh = ref(0)
const busy = ref(false)
const error = ref('')
const chaptersOpen = computed(()=>!!route.query.id)
const rows = shallowRef<Row[]>([])
const results = shallowRef<ListenList>({items:[],more:false})
const shown = computed(()=>sort.value==='name' ? [...results.value.items].sort((a,b)=>a.title.localeCompare(b.title,'zh')) : results.value.items)
const extra = ref<Record<string,Record<string,string>>>({})
const base = computed(()=>[{key:'hot',title:current.value?.hot || '热门排行'},{key:'latest',title:'最近更新'}])
const types = computed(()=>[...base.value,...Object.entries(extra.value[current.value?.id] || {}).map(([key,title])=>({key,title}))])
function show(next:'home'|'browse',category='latest') {
  section.value=category
  sort.value='default'
  page.value=1
  tab.value=next
}
watch(source,()=>show(tab.value==='browse'?'browse':'home'))
function search() {
  if (!query.value.trim() || !available.value.length) return
  query.value=query.value.trim()
  tab.value='results'
  window.scrollTo(0,0)
}
function open(book:Pick<ListenBook,'source'|'id'>,resume=false,from:string=tab.value) {
  const batch=library.recent.value[itemKey(book)]?.batch || 1
  origin.value=from
  autoResume.value=resume
  void router.push({name:'listen',query:{source:book.source,id:book.id,batch}})
}
function turn(n:number) {
  page.value=n
  window.scrollTo(0,0)
}

watch(refresh,async (_,__,cleanup)=>{
  if(initialized.value) return
  const ctrl=new AbortController()
  cleanup(()=>ctrl.abort())
  busy.value=true
  error.value=''
  try {
    const data=await loadService(ctrl.signal)
    if (ctrl.signal.aborted) return
    source.value=data.find(item=>item.id===route.query.source)?.id || service.value.defaultId || data[0]?.id || ''
    initialized.value=true
  } catch {
    if (!ctrl.signal.aborted) error.value='听书源列表加载失败'
  } finally { if (!ctrl.signal.aborted) busy.value=false }
},{immediate:true})

let loaded=''
let poolKey=''
const readPage=mediaPages<ListenBook>(itemKey)
// 精选已取过首批书单，进入分类时复用，避免重复请求。
const previews=new Map<string,ListenList>()
watch([initialized,tab,source,section,page,refresh,chaptersOpen],async (_,__,cleanup)=>{
  if (!initialized.value || chaptersOpen.value || tab.value==='results') return
  if (!current.value) { error.value='还没有配置听书源'; return }
  const version=JSON.stringify([tab.value,source.value,section.value,page.value,refresh.value])
  if (version===loaded) return
  loaded=''
  const ctrl=new AbortController()
  const signal=ctrl.signal
  cleanup(()=>{ctrl.abort(); busy.value=false})
  busy.value=true
  error.value=''
  rows.value=[]
  results.value={items:[],more:false}
  const list=(name:string,part:string,n=1)=>listenApi<ListenList>(name,'list?'+new URLSearchParams({section:part,page:String(n)}),signal)
  try {
    if (tab.value==='home') {
      poolKey=''
      previews.clear()
      // 选「全部书源」时只在当前站没有可用书单时依次尝试其他站。
      const candidates=source.value ? [current.value] : [current.value,...available.value.filter(s=>s!==current.value)]
      for (const {id,name} of candidates) {
        previewSource.value=id
        await Promise.allSettled(base.value.map(async row=>{
          const first=await list(id,row.key)
          if (signal.aborted) return
          if (first.items.length) previews.set(id+':'+row.key,first)
          const items=first.items.map(b=>({...b,sourceKey:id,subTitle:b.teller || b.author}))
          if (!signal.aborted && items.length) {
            rows.value=[...rows.value,{...row,sourceName:name,ranked:row.key==='hot',items}]
              .sort((a,b)=>Number(b.ranked)-Number(a.ranked))
          }
        }))
        if (signal.aborted) return
        if (rows.value.length) break
      }
      if (!rows.value.length) throw Error('未能读取书目，请重试或切换来源')
    } else {
      const name=current.value.id
      const filters=!extra.value[name] ? listenApi<Record<string,string>>(name,'filters',signal).catch(()=>({})) : undefined
      const key=name+':'+section.value
      const reset=poolKey!==key
      poolKey=key
      const load=async (n:number)=>n===1 && previews.has(key) ? previews.get(key)! : list(name,section.value,n)
      const batch=readPage(page.value,signal,load,reset,items=>{
        if (!signal.aborted) results.value={items,more:true}
      })
      const [data,categories]=await Promise.all([batch,filters])
      if (signal.aborted) return
      if (!data.items.length && page.value>1) {
        page.value--
        return
      }
      results.value=data
      if (categories) {
        if (Object.keys(categories).length) extra.value[name]=categories
        else error.value='暂时无法读取更多分类'
      }
    }
    loaded=version
  } catch(e) {
    if (!signal.aborted) error.value=e instanceof Error?e.message:'书目加载失败'
  } finally { if (!signal.aborted) busy.value=false }
})
</script>

<template>
  <ListenDetail v-if="chaptersOpen && initialized" :key="route.fullPath" :library="library" :origin="origin" :resume="autoResume" @started="autoResume=false" />
  <div v-show="!chaptersOpen || !initialized">
    <ListenResults v-if="tab==='results'" v-model="query" :source="String(source)" :detail="chaptersOpen"
      @pick="open($event)" @back="query=''; show('home')" />
    <Discovery v-else kind="听书" :catalog="tab==='browse'" :can-browse="!!available.length"
      v-model:query="query" v-model:source="source" :options="options"
      :sections="rows" :loading="busy" :error="error" :tools="library" :shelf="displayShelf"
      @home="show('home')" @browse="show('browse')" @more="show('browse',$event.key)"
      @library="fillCovers" @restored="shelf.reload();loadRecent();fillCovers()" @retry="refresh++"
      @search="search" @pick="(source,id)=>open({source,id})"
      @history="(row,resume)=>open(row,resume,'listened')"
      @saved="open(displayShelf[$event],false,'shelf')" @resume="open(displayShelf[$event],true,'shelf')">
      <template #catalog>
        <BrowsePanel :title="current?.name || '浏览全部听书'" catalog :count="shown.length+' 本'"
          :category="types.find(row=>row.key===section)?.title" :category-key="section"
          v-model:sort="sort" :sort-options="section==='hot'?undefined:sortOptions">
          <template #pills="{close}">
            <div class="category-group">
              <button v-for="row in types" :key="row.key" class="chip" :class="{on:section===row.key}"
                :aria-pressed="section===row.key" @click="show('browse',row.key);close()"><span>{{ row.title }}</span></button>
            </div>
          </template>
          <p v-if="error" role="status" class="text-sm text-dim">
            {{ error }} <button class="btn btn-ghost btn-sm" @click="refresh++">重试</button>
          </p>
          <MediaGrid v-if="busy || shown.length || !error" :loading="busy && !shown.length" :empty="shown.length?'':'这个分类没有内容'">
            <MediaCard v-for="(b,i) in shown" :key="itemKey(b)" :title="b.title" :cover="b.cover"
              :tag="section==='hot'?String((page-1)*PAGE_SIZE+i+1):undefined" :sub="b.teller || b.author" @click="open(b)" />
          </MediaGrid>
          <PageNav v-if="!busy && (shown.length || page>1)" :page="page" :pages="0" :has-next="results.more && !!shown.length" @change="turn" />
        </BrowsePanel>
      </template>
    </Discovery>
  </div>
</template>
