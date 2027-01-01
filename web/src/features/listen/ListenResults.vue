<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import type { ListenBook, ListenList } from '@shared/media/listen'
import { groupResults, searchAuthor } from '@/features/reader/searchGroups'
import { useSearchPages, type SearchMode } from '@/features/reader/useSearchPages'
import { service, listenApi } from './service'
import { itemKey } from '@/features/reader/shelfUpdates'
import SearchStatus from '@/features/reader/SearchStatus.vue'
import SearchResult from '@/features/reader/SearchResult.vue'
import MediaCard from '@/components/MediaCard.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import PageNav from '@/components/PageNav.vue'
import BrowsePanel from '@/components/BrowsePanel.vue'
import BrowseBar from '@/components/BrowseBar.vue'
import SearchBar from '@/components/SearchBar.vue'
import MediaGrid from '@/components/MediaGrid.vue'

type Result = ListenBook & { srcIndex:number }
const props = defineProps<{ source:string; detail:boolean }>()
const q = defineModel<string>({required:true})
const emit = defineEmits<{pick:[book:ListenBook];back:[]}>()
const sources = service.value.items
const targets = sources.map((s,i)=>({...s,index:i})).filter(s=>!s.special)
const chosen = targets.find(s=>s.id===props.source)
const searchedScope = chosen?.name || '普通书源'
const pool = useSearchPages<Result>(itemKey,computed(()=>props.detail?'detail':'results'),b=>b.title)
const {results, progress, searchIssues, searchPage, searchHasNext, canFillPage, multiSource} = pool
const searching = ref(false)
const resultQuery = ref(q.value)
const error = ref('')
const searchNotice = ref('')
const sourceName = (idx:number)=>sources[idx]?.name || ''
const openBook = (b:ListenBook)=>emit('pick',b)
function repeatSearch() {
  if (!resultQuery.value.trim()) return
  if (q.value===resultQuery.value.trim()) void search(1,'new')
  else q.value=resultQuery.value.trim()
}
let request: AbortController | undefined
onScopeDispose(()=>request?.abort())
async function search(page:number,mode:SearchMode) {
  request?.abort()
  const {signal} = request = new AbortController()
  const term = q.value.trim()
  if (mode==='new') {
    pool.reset()
    resultSrcFilter.value=-1
  }
  searching.value=true
  error.value=searchNotice.value=''
  try {
    if (!targets.length) { error.value='没有可参与搜索的普通书源。'; return }
    await pool.read(page,signal,(chosen?[chosen]:targets).map(s=>({
      id:s.index, name:s.name,
      async load(n:number) {
        const data=await listenApi<ListenList>(s.id,'list?'+new URLSearchParams({q:term,page:String(n)}),signal)
        return {items:data.items.map(b=>({...b,srcIndex:s.index})),more:data.more}
      },
    })),mode)
    if (!signal.aborted && !results.value.length && searchIssues.value.length) error.value='可用书源中没有匹配的书籍'
  } catch {
    if (!signal.aborted) searchNotice.value='暂时无法搜索，请稍后重试。'
  } finally { if (!signal.aborted) searching.value=false }
}
function gotoSearchPage(page:number) {
  void search(page,'page')
  if (page!==searchPage.value) window.scrollTo(0,0)
}
function retryFailed() { void search(searchPage.value,'retry') }
function clearResults() { emit('back') }
const SORT_OPTIONS = [{value:'default',label:'默认排序'},{value:'name',label:'按书名'}]
const resultSort = ref('default')
const resultSrcFilter = ref(-1)
const grouped = ref(true)
const searchSourceIdxs = computed(()=>[...new Set(results.value.map(b=>b.srcIndex))])
const resultGroups = computed(()=>{
  const all = resultSrcFilter.value===-1
  const rows = groupResults(all?results.value:results.value.filter(b=>b.srcIndex===resultSrcFilter.value),{
    enabled:all && grouped.value,namedResults:pool.namedResults,title:b=>b.title,source:b=>b.srcIndex,
    edition:b=>JSON.stringify([searchAuthor(b.author),searchAuthor(b.teller)]),
  })
  return resultSort.value==='name'?rows.sort((a,b)=>a.item.title.localeCompare(b.item.title,'zh')):rows
})
const resultItems = computed(()=>resultGroups.value.map(g=>g.item))
watch(q,()=>{void search(1,'new')},{immediate:true})
</script>

<template>
  <div class="book-results flex flex-col gap-7">
    <BrowseBar back-label="返回首页" @back="clearResults">
      <span v-if="q.trim()" class="chip on hidden sm:inline-flex">{{ q.trim() }}</span>
      <span class="text-[12.5px] text-faint">
        搜索范围：{{ searchedScope || '普通书源' }}
      </span>
    </BrowseBar>

    <SearchBar v-model="resultQuery" class="result-search" placeholder="搜索听书…" @submit="repeatSearch" />

    <BrowsePanel title="搜索结果">
      <SearchStatus :searching="searching" :progress="progress" :issues="searchIssues"
        :notice="results.length ? searchNotice : ''" :count="resultItems.length" unit="本" @retry="retryFailed" />
      <template #pills>
        <button class="chip" :class="{ on: resultSrcFilter === -1 }" @click="resultSrcFilter = -1">
          全部书源
        </button>
        <button
          v-for="idx in searchSourceIdxs"
          :key="idx"
          class="chip"
          :class="{ on: resultSrcFilter === idx }"
          @click="resultSrcFilter = idx"
        >
          {{ sourceName(idx) || `书源 ${idx + 1}` }}
        </button>
      </template>

      <template #filters>
        <button v-if="multiSource && resultSrcFilter === -1" class="chip" :class="{ on: grouped }"
          :aria-pressed="grouped" @click="grouped = !grouped">合并同名</button>
        <SelectMenu v-model="resultSort" :options="SORT_OPTIONS" />
        <button v-if="resultSrcFilter !== -1 || resultSort !== 'default' || (multiSource && !grouped)" class="btn btn-ghost btn-sm"
          @click="resultSrcFilter = -1; resultSort = 'default'; grouped = true">清除筛选</button>
      </template>

      <MediaGrid
        :stagger="false"
        :loading="searching && !resultItems.length"
        :empty="resultItems.length ? '' : results.length ? '本页没有这个书源的结果，请切换书源' : searchNotice || error || '这些书源都没搜到相关内容'"
      >
        <SearchResult
          v-for="{ item: b, versions } in resultGroups"
          :key="JSON.stringify([b.srcIndex, b.id])"
          :title="b.title" :current="b.srcIndex" :versions="versions"
          :source="v => v.srcIndex" :source-name="sourceName"
          @pick="v => openBook(v)"
        >
          <MediaCard kind="listen"

            :title="b.title"
            :cover="b.cover"
            :sub="b.teller || b.author"
            :tag="versions.length === 1 ? sourceName(b.srcIndex) : ''"
            @click="openBook(b)"
          />
        </SearchResult>
      </MediaGrid>

      <button v-if="!searching && canFillPage" class="btn btn-soft self-center"
        @click="gotoSearchPage(searchPage)">继续加载本页</button>
      <PageNav
        v-if="!searching && results.length"
        :page="searchPage"
        :pages="0"
        :has-next="searchHasNext && !canFillPage"
        @change="gotoSearchPage"
      />
    </BrowsePanel>
  </div>
</template>

<style scoped>
.result-search { display: none; }
.book-results :deep(.browse-pills) { flex-wrap: nowrap; overflow-x: auto; }
.book-results :deep(.browse-pills button) { flex: none; }
@media (max-width: 639px) {
  .book-results { gap: 12px; }
  .book-results .result-search { display: grid; }
  .book-results :deep(.browse-bar > button), .book-results :deep(.browse-pills button) { min-height: 42px; }
}
</style>
