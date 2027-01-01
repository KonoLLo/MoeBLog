<script setup lang="ts">
import { computed, ref, shallowRef, watch, onScopeDispose } from 'vue'
import { searchChapters } from '@/features/reader/chapterSearch'
import { CHAPTER_PAGE_SIZE as size } from '@/lib/mediaPages'
import { useRoute, useRouter } from 'vue-router'
import { itemKey } from '@/features/reader/shelfUpdates'
import { mediaId, sourceId, type ListenDetail, type ListenSource, type ListenChapter } from '@shared/media/listen'
import DetailActions from '@/features/reader/DetailActions.vue'
import ChapterDirectory from '@/features/reader/ChapterDirectory.vue'
import PageNav from '@/components/PageNav.vue'
import LazyImage from '@/components/LazyImage.vue'
import MusicCard from '@/features/music/MusicCard.vue'
import { playing, toggle } from '@/features/music/player'
import { detail, bookmark, type ListenLibrary } from './library'
import { listeningNow } from './now'

const props=defineProps<{origin:string; library:ListenLibrary; resume:boolean}>()
const emit=defineEmits<{started:[]}>()
const {shelf,recent,startBook}=props.library
const introOpen=ref(false)
const coverBroken=ref(false)
const route=useRoute()
const router=useRouter()
const book=computed(()=>({source:route.query.source as ListenSource,id:String(route.query.id||'')}))
const batch=computed(()=>Number(route.query.batch || 1))
const sameBook=computed(()=>listeningNow.value && itemKey(listeningNow.value)===itemKey(book.value))
const data=shallowRef<ListenDetail>()
const retry=ref(0)
const problem=ref('')
const query=ref('')
const descending=ref(false)
const page=ref(1)
const saved=computed(()=>shelf.contains(book.value.source,book.value.id))
const last=computed(()=>recent.value[itemKey(book.value)])
const selected=computed(()=>sameBook.value?listeningNow.value?.chapter:last.value?.chapter.id)
const visible=shallowRef<ListenChapter[]>([])
const found=ref(0)
const pages=computed(()=>Math.ceil(found.value/size))
const loading=ref(false)
const issue=ref('')
const cache=new Map<number,Promise<ListenDetail>>()
const lifetime=new AbortController()
onScopeDispose(()=>lifetime.abort())
try { descending.value=localStorage.getItem('listen.toc.desc')==='1' } catch {}
watch(descending,value=>{try{localStorage.setItem('listen.toc.desc',value?'1':'0')}catch{}})

function back(){
  if (window.history.state?.back?.startsWith('/listen/')) router.back()
  else void router.replace({name:'listen'})
}
function load(n:number) {
  if (!cache.has(n)) {
    const request=detail(book.value,n,lifetime.signal)
    cache.set(n,request)
    request.catch(()=>cache.delete(n))
  }
  return cache.get(n)!
}
function batchAt(number:number) {
  const length=data.value?.batchSize
  return length ? Math.ceil(number/length) : 1
}
function locate(number:number) {
  const total=data.value?.count || 1
  if (number<1 || number>total) return
  page.value=Math.floor((descending.value?total-number:number-1)/size)+1
}
async function play(chapter?:ListenChapter,fromStart=false) {
  if (!data.value) return
  const resume=last.value
  try {
    const info=await load(fromStart?1:chapter?batchAt(chapter.number):resume?.batch || 1)
    if (lifetime.signal.aborted) return
    const target=chapter || (fromStart?info.chapters[0]:info.chapters.find(c=>c.id===resume?.chapter.id))
    if (!target) throw Error('未找到上次收听的章节，请从目录选择')
    if (!fromStart && sameBook.value && listeningNow.value?.chapter===target.id) {
      if (!playing.value) toggle()
      return
    }
    startBook(info,target,!fromStart && resume?.chapter.id===target.id && !resume.ended ? resume.seconds : 0)
    document.querySelector('.book-detail')?.scrollIntoView({block:'start'})
  } catch(e) { if(!lifetime.signal.aborted) issue.value=e instanceof Error?e.message:'章节加载失败' }
}
function goPage(n:number) {
  page.value=n
  document.querySelector('.chapter-directory')?.scrollIntoView({block:'start'})
}
watch([query,descending],()=>{page.value=1},{flush:'sync'})
watch(retry,async()=>{
  problem.value=''
  if (typeof book.value.source!=='string' || !sourceId.test(book.value.source) || !mediaId.test(book.value.id)){
    problem.value='无效的听书链接'
    return
  }
  try {
    const info=await load(batch.value)
    if (lifetime.signal.aborted) return
    data.value=info
    const offset=info.chapters.findIndex(ch=>ch.id===selected.value)
    locate(offset<0?1:(info.batch-1)*(info.batchSize || 0)+offset+1)
    if (props.resume) {
      emit('started')
      await play()
    }
  } catch(e) {
    if(!lifetime.signal.aborted) problem.value=e instanceof Error?e.message:'目录加载失败'
  }
},{immediate:true})

// 分段目录在界面上合为一本书，翻页只加载该页所跨的段，按章号搜索直接定位。
const reload=ref(0)
watch([data,page,query,descending,reload],async([info,n,term,desc],_,cleanup)=>{
  if (!info) return
  let canceled=false
  cleanup(()=>{canceled=true})
  const start=(n-1)*size
  const q=term.trim()
  issue.value=''
  loading.value=true
  try {
    let list:ListenChapter[]
    if (!q) {
      const first=desc?Math.max(1,info.count-start-size+1):start+1
      const end=desc?info.count-start:Math.min(info.count,start+size)
      const a=batchAt(first), b=batchAt(end)
      const groups=await Promise.all(Array.from({length:b-a+1},(_,i)=>load(a+i)))
      if (canceled) return
      const offset=first-1-(a-1)*(info.batchSize || 0)
      list=groups.flatMap(g=>g.chapters).slice(offset,offset+size)
      found.value=info.count
      if (desc) list.reverse()
    } else {
      const number=q.normalize('NFKC').replace(/\s+/g,'').match(/^(?:第)?(\d+)(?:章|话|回|节|集)?$/)
      if (info.batches>1) await new Promise(resolve=>setTimeout(resolve,300))
      if (canceled) return
      const target=number && Number(number[1])>0 && Number(number[1])<=info.count ? batchAt(Number(number[1])) : 0
      // 大部头按标题查询时只搜索已加载的段，避免输入一次就抓取几百个目录。
      const batches=target?[target]:info.batches<=4?Array.from({length:info.batches},(_,i)=>i+1):[...cache.keys()].sort((a,b)=>a-b)
      const groups=await Promise.all(batches.map(load))
      if (canceled) return
      if (!target && batches.length<info.batches) issue.value='按章名搜索已加载的目录，输入章号可以直接定位。'
      const chapters=groups.flatMap(g=>g.chapters)
      const matches=searchChapters(chapters.map(ch=>({...ch,name:ch.title})),q)
      if (!matches.length && number) matches.push(...chapters.filter(ch=>ch.number===Number(number[1])).map(ch=>({...ch,name:ch.title})))
      found.value=matches.length
      if (desc) matches.reverse()
      list=matches.slice(start,start+size)
    }
    visible.value=list
  } catch {
    if (!canceled) { issue.value='目录加载失败'; visible.value=[] }
  } finally { if (!canceled) loading.value=false }
},{immediate:true})
watch(()=>listeningNow.value,now=>{
  if (!now || !sameBook.value || !data.value) return
  const info=data.value
  if (info.batches>1 && batchAt(last.value?.chapter.number || 1)!==now.batch) {
    query.value=''
    locate((now.batch-1)*(info.batchSize || 0)+1)
  }
})
</script>

<template>
  <div class="book-detail space-y-5">
    <DetailActions :origin="origin" unit="书架" :saved="saved" :ready="!!data" @back="back" @toggle="data && shelf.toggle(bookmark(data.book))" />
    <p v-if="problem" role="alert" class="empty">{{ problem }} <button class="btn btn-soft btn-sm" @click="retry++">重试</button></p>
    <p v-else-if="!data" class="empty" role="status">正在读取目录…</p>
    <template v-else>
      <section class="card p-6">
        <div class="book-overview flex gap-5">
          <div v-if="data.book.cover && !coverBroken"
            class="h-[136px] w-[96px] shrink-0 overflow-hidden rounded-[var(--r-s)] border border-line bg-surface-2">
            <LazyImage :src="data.book.cover" alt="" class="size-full object-cover" @error="coverBroken=true"/>
          </div>
          <div class="min-w-0 flex-1">
            <h1 class="text-[20px] font-extrabold">{{ data.book.title }}</h1>
            <p class="mt-1 text-[13px] text-faint">
              <span class="block">{{ [data.book.author, data.book.teller && '演播 · '+data.book.teller].filter(Boolean).join('　') }}</span>
              {{ data.book.sourceName || data.book.source }} · 共 {{ data.count }} 章
            </p>
          </div>
        </div>
        <div v-if="data.chapters.length" class="book-actions mt-4 flex gap-2">
          <button v-if="last" class="btn" @click="play()">继续收听</button>
          <button class="btn" :class="{'btn-soft':last}" @click="play(undefined,true)">{{last?'从头收听':'开始收听'}}</button>
        </div>
        <div v-if="data.intro" class="mt-4 text-[13px] leading-relaxed text-dim">
          <p :class="{ 'intro-preview': !introOpen && data.intro.length > 80 }" class="whitespace-pre-line">{{data.intro}}</p>
          <button v-if="data.intro.length>80" class="intro-toggle" :aria-expanded="introOpen" @click="introOpen=!introOpen">{{introOpen?'收起简介':'展开简介'}}</button>
        </div>
      </section>
      <MusicCard v-if="sameBook" listen-only />
      <section class="card p-6 scroll-mt-24">
        <ChapterDirectory v-model:query="query" v-model:descending="descending" :shown-chapter-count="found">
          <p v-if="issue" class="my-3 text-sm text-dim" role="status">
            {{issue}} <button v-if="issue==='目录加载失败'" class="btn btn-soft btn-sm" @click="reload++">重试目录</button>
          </p>
          <div v-if="loading" class="skel h-40"></div>
          <div v-else-if="visible.length" class="toc-list">
            <button v-for="ch in visible" :key="ch.id" :aria-current="ch.id===selected?'true':undefined"
              :title="ch.title" @click="play(ch)">{{ ch.title }}</button>
          </div>
          <p v-else-if="!issue" class="empty !py-8">没有匹配的章节</p>
          <PageNav v-if="pages>1" :page="page" :pages="pages" jumpable @change="goPage"/>
        </ChapterDirectory>
      </section>
    </template>
  </div>
</template>

<style scoped src="../reader/bookDetail.css"></style>
