<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Headphones } from 'lucide-vue-next'
import { mediaId, sourceId, type ListenDetail, type ListenSource, type ListenChapter } from '@shared/media/listen'
import DetailActions from '@/features/reader/DetailActions.vue'
import ChapterDirectory from '@/features/reader/ChapterDirectory.vue'
import PageNav from '@/components/PageNav.vue'
import LazyImage from '@/components/LazyImage.vue'
import MusicCard from '@/features/music/MusicCard.vue'
import { playing, toggle } from '@/features/music/player'
import { detail, shelf, history, key, toggleShelf, position, startBook } from './library'
import { listeningNow } from './now'

defineProps<{origin:string}>()
const route=useRoute()
const router=useRouter()
const book=computed(()=>({source:route.query.source as ListenSource,id:String(route.query.id||'')}))
const batch=computed(()=>Number(route.query.batch || 1))
const sameBook=computed(()=>listeningNow.value && key(listeningNow.value)===key(book.value))
const data=shallowRef<ListenDetail>()
const retry=ref(0)
const problem=ref('')
const query=ref('')
const descending=ref(false)
const page=ref(1)
const saved=computed(()=>shelf.value.some(row=>key(row)===key(book.value)))
const last=computed(()=>history.value.find(row=>key(row.book)===key(book.value)))
const filtered=computed(()=>{
  const q=query.value.trim().toLowerCase()
  const items=data.value?.chapters.filter(c=>!q || c.title.toLowerCase().includes(q) || String(c.number)===q) || []
  return descending.value ? items.reverse() : items
})
const size=60
const pages=computed(()=>Math.ceil(filtered.value.length/size))
const visible=computed(()=>filtered.value.slice((page.value-1)*size,page.value*size))
const selected=computed(()=>sameBook.value?listeningNow.value?.chapter:last.value?.chapter.id)
const resume=computed(()=>data.value?.chapters.find(ch=>ch.id===last.value?.chapter.id))
function back(){
  if (window.history.state?.back?.startsWith('/listen/')) router.back()
  else void router.replace({name:'listen'})
}
function switchBatch(n:number){
  void router.replace({query:{...route.query,batch:n}})
}
function play(chapter:ListenChapter){
  if (!data.value) return
  if (sameBook.value && listeningNow.value?.chapter===chapter.id) return toggle()
  startBook(data.value,chapter,last.value && resume.value===chapter && !last.value.ended?last.value.seconds:0)
  const panel=document.querySelector('.listen-overview')
  if(panel && panel.getBoundingClientRect().top<0)panel.scrollIntoView({block:'start'})
}
function goPage(n:number){
  page.value=n
  document.querySelector('.chapter-directory')?.scrollIntoView({block:'start'})
}
watch([query,descending],()=>{page.value=1})
watch([book,batch,retry],async (_,__,cleanup)=>{
  const ctrl=new AbortController()
  cleanup(()=>ctrl.abort())
  data.value=undefined
  problem.value=''
  query.value=''
  page.value=1
  if (typeof book.value.source!=='string' || !sourceId.test(book.value.source) || !mediaId.test(book.value.id)){
    problem.value='无效的听书链接'
    return
  }
  try {
    const info=await detail(book.value,batch.value,ctrl.signal)
    if(ctrl.signal.aborted)return
    data.value=info
    const at=filtered.value.findIndex(row=>row.id===selected.value)
    if(at>0) page.value=1+Math.floor(at/size)
  }catch(e){
    if(!ctrl.signal.aborted) problem.value=e instanceof Error?e.message:'目录加载失败'
  }
},{immediate:true})
</script>

<template>
  <div class="book-detail space-y-5 pb-16">
    <DetailActions :origin="origin" unit="书架" :saved="saved" :ready="!!data" @back="back" @toggle="data && toggleShelf(data.book)" />
    <p v-if="problem" role="alert" class="empty">{{ problem }} <button class="btn btn-soft btn-sm" @click="retry++">重试</button></p>
    <p v-else-if="!data" class="empty" role="status">正在读取目录…</p>
    <template v-else>
      <div class="listen-overview" :class="{active:sameBook}">
        <section class="card min-w-0 p-4 sm:p-6">
          <div class="flex gap-4">
            <div class="jacket">
              <LazyImage v-if="data.book.cover" :src="data.book.cover" alt="" class="size-full object-cover"/>
              <Headphones v-else :size="28"/>
            </div>
            <div class="min-w-0 space-y-2">
              <h1 class="text-xl font-bold break-words">{{ data.book.title }}</h1>
              <p class="text-sm text-dim">{{ [data.book.author, data.book.teller && '演播 · '+data.book.teller].filter(Boolean).join('　') }}</p>
              <p class="text-xs text-faint">{{ data.book.sourceName || data.book.source }} · 共 {{ data.count }} 章</p>
              <button v-if="!sameBook && data.chapters.length" class="btn btn-soft btn-sm" @click="play(resume || data.chapters[0])">
                <Headphones :size="16"/>{{ resume && last ? '继续收听 · '+position(last) : '开始收听' }}
              </button>
            </div>
          </div>
          <p v-if="data.intro" class="mt-4 line-clamp-4 text-sm leading-7 text-dim">{{ data.intro }}</p>
        </section>
        <MusicCard v-if="sameBook" listen-only />
      </div>
      <div v-if="data.batches>1 && data.batchSize" class="flex flex-wrap items-center gap-2">
        <label class="text-sm text-dim" for="listen-batch">章节范围</label>
        <select id="listen-batch" class="inp !w-auto" :value="batch" @change="switchBatch(Number(($event.target as HTMLSelectElement).value))">
          <option v-for="n in data.batches" :key="n" :value="n">{{ (n-1)*data.batchSize+1 }} – {{ Math.min(n*data.batchSize,data.count) }} 章</option>
        </select>
        <button v-if="sameBook && listeningNow && listeningNow.batch!==batch" class="btn btn-soft btn-sm" @click="switchBatch(listeningNow.batch)">正在收听的章节</button>
      </div>
      <ChapterDirectory v-model:query="query" v-model:descending="descending" :shown-chapter-count="filtered.length">
        <div v-if="visible.length" class="toc-list">
          <button v-for="ch in visible" :key="ch.id" :class="{on:ch.id===selected}" :aria-current="ch.id===selected?'true':undefined"
            :title="ch.title" @click="play(ch)">
            <span v-if="sameBook && ch.id===selected">{{ playing?'播放中':'已暂停' }} · </span>{{ ch.title }}
          </button>
        </div>
        <p v-else class="empty">{{ query?'当前章节范围没有匹配项':'暂无可播放章节' }}</p>
        <PageNav v-if="pages>1" :page="page" :pages="pages" jumpable @change="goPage"/>
      </ChapterDirectory>
    </template>
  </div>
</template>

<style scoped>
.listen-overview { scroll-margin-top:90px; display:grid; grid-template-columns:minmax(0,1fr); gap:16px; align-items:start }
@media(min-width:900px){ .listen-overview.active { grid-template-columns:minmax(0,1fr) 340px } }
.jacket { width:clamp(76px,18vw,106px); flex:none; aspect-ratio:2/3; align-self:start; display:grid; place-items:center; overflow:hidden; border-radius:var(--r-s); background:var(--surface-2); color:var(--dim) }
.toc-list .on { background:var(--primary-soft); color:var(--primary-deep) }
.chapter-directory { scroll-margin-top:100px }
</style>
