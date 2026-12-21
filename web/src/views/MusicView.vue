<script setup lang="ts">
import PageNav from "@/components/PageNav.vue"
import {PAGE_SIZE} from "@/lib/mediaPages"
import { watch, computed, onMounted, onUnmounted, ref } from 'vue'
import { ArrowLeft, Heart, ListPlus, Loader2, Music, Play } from 'lucide-vue-next'
import { toast } from '@/lib/toast'
import { loadSiteConfig } from '@/lib/siteConfig'
import { albumDirectory, type Album } from '@/music/album'
import AlbumShelf from '@/components/AlbumShelf.vue'
import BrowseHero from '@/components/BrowseHero.vue'
import MediaCard from '@/components/MediaCard.vue'
import MediaGrid from '@/components/MediaGrid.vue'
import { createDiscovery } from '@/music/discovery'
import { ALL_SOURCES, MUSIC_SOURCE_KEY, musicSourceOptions, pickMusicSources, resolveMusicSources } from '@/music/sources'
import { readAlbumProgress, type AudiobookProgress } from '@/music/progress'
import SearchBar from '@/components/SearchBar.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import { musicCatalog, listeningCharts } from '../../../src/modules/musicCatalog'
import { call } from '@/music/client'
import { identity, songs, mergeTracks, mediaUrl, type Song } from '@/music/tracks'
import {
  enqueue,
  favorite,
  favorites,
  applyMusicSettings,
  current,
  playing,
  active,
  toggle,
  fmt,
} from '@/music/player'

const tabs = ['推荐', '榜单', '听书', '收藏']
const tab = ref('推荐')
const query = ref('')
const results = ref<Song[]>([])
const tiles = ref<any[]>([])
const pending = ref(0)
const error = ref('')
const title = ref('')
const retryHint = ref('')
const detail = ref(false)
const playlists = ref<{ name: string; songs: Song[] }[]>([])
const chosen = ref(-1)
const editing = ref<Song>()
const newName = ref('')
const picker = ref<HTMLDialogElement>()
try {
  const saved = JSON.parse(localStorage.getItem('music.playlists') || '[]')
  if (Array.isArray(saved))
    playlists.value = saved.filter((x) => typeof x?.name === 'string' && Array.isArray(x.songs))
} catch {}
function pick(song: Song) {
  editing.value = song
  newName.value = ''
  picker.value?.showModal()
}
function removeEmptyList() {
  playlists.value.splice(chosen.value, 1)
  chosen.value = -1
  saveLists()
}
function saveLists() {
  try {
    localStorage.setItem('music.playlists', JSON.stringify(playlists.value))
  } catch {
    toast('存储空间不足，歌单未保存', 'err')
  }
}
function updateList(i: number) {
  const song = editing.value
  if (!song) return
  if (i < 0) {
    const name = newName.value.trim()
    if (!name) return
    i = playlists.value.findIndex((p) => p.name === name)
    if (i < 0) i = playlists.value.push({ name, songs: [] }) - 1
  }
  const tracks = playlists.value[i].songs
  const j = tracks.findIndex((x) => identity(x) === identity(song))
  if (j >= 0 && newName.value.trim()) return toast('歌单中已有这首歌', 'info')
  if (j >= 0) tracks.splice(j, 1)
  else tracks.unshift(song)
  saveLists()
  picker.value?.close()
  toast(j >= 0 ? '已从歌单移除' : '已加入歌单', 'ok')
}
const rows = computed(() =>
  detail.value
    ? results.value
    : tab.value === '收藏'
      ? (playlists.value[chosen.value]?.songs ?? favorites.value)
      : results.value,
)
const likes = computed(() => new Set(favorites.value.map(identity)))
let seq = 0
const catalog=ref(musicCatalog())
const artist = (id: string) => catalog.value.find((p) => p.id === id)?.name
const same = (song: Song) => active.value && current.value && identity(current.value) === identity(song)
const play = (i: number) => (same(rows.value[i]) ? toggle() : enqueue(rows.value, i))
const enabled = ref<string[]>([])
const configured = ref(false)
const source = ref(ALL_SOURCES)
const sourceNotice = ref('')
const sources = computed(() => catalog.value.filter((p) => p.id !== 'kwting' && enabled.value.includes(p.id)))
const sourceOptions = computed(() => musicSourceOptions(sources.value))
const chosenSources = computed(() => pickMusicSources(sources.value, source.value))
const discovery = createDiscovery(call)
function saveSource(value: string) {
  try {
    localStorage.setItem(MUSIC_SOURCE_KEY, value)
  } catch {}
}
function switchProvider(value: string | number) {
  const next = String(value)
  if (next === source.value) return
  source.value = next
  sourceNotice.value = ''
  saveSource(next)
  if (tab.value === '推荐' || tab.value === '榜单') void open(tab.value)
  else if (tab.value === '搜索') {
    if (query.value.trim()) void search()
    else void open('推荐')
  }
}
const nextSheets=ref<Record<string,number>>({})
const nextSongs=ref<Record<string,number>>({})
const expanded = ref('')
const groups = computed(() => {
  const map = new Map<string, any[]>()
  for (const tile of tiles.value) {
    const id = tile.provider || 'kwting'
    if (!map.has(id)) map.set(id, [])
    map.get(id)!.push(tile)
  }
  return Array.from(map, ([id, items]) => ({
    id,
    items,
    label:
      id === 'kwting' ? '听书专辑' : artist(id) + ' · ' + (tab.value === '推荐' ? '推荐歌单' : '热门榜单'),
  }))
})
const tilePage=ref(1),rowPage=ref(1)
const inAlbum=computed(()=>detail.value&&tab.value==='听书')
const rowStart=computed(()=>inAlbum.value?0:(rowPage.value-1)*PAGE_SIZE)
watch(chosen,()=>rowPage.value=1)
watch(expanded,()=>tilePage.value=1)
watch(()=>rows.value.length,n=>{if(!inAlbum.value)rowPage.value=Math.min(rowPage.value,Math.max(1,Math.ceil(n/PAGE_SIZE)))})
const upstream=ref(0),hasAlbums=ref(false)
function reset() {
  nextSheets.value={}
  nextSongs.value={}
  upstream.value=0
  hasAlbums.value=false
  tilePage.value=rowPage.value=1
  more.value=false
  expanded.value = ''
  seq++
  pending.value = 0
  retryHint.value = error.value = title.value = ''
  detail.value = false
  results.value = []
  tiles.value = []
  return seq
}
const chart = ref(listeningCharts[0])
const charts = new Map<string, { expires: number; items: any[]; page:number; more:boolean }>()
const browsingCharts = computed(() => tab.value === '听书' && !title.value && !detail.value)

function returnToChart() {
  query.value = ''
  void loadChart(chart.value)
}
async function loadChart(next: (typeof listeningCharts)[number]) {
  const n = reset()
  chart.value = next
  if (!enabled.value.includes('kwting')) {
    error.value = '听书暂未开放'
    return
  }
  const cached=charts.get(next.id)
  if(cached && cached.expires>Date.now()){
    tiles.value=cached.items.slice()
    upstream.value=cached.page
    hasAlbums.value=cached.more
    return
  }
  hasAlbums.value=true
  await showTiles(1,n)
}
async function showTiles(target:number,n=seq){
  if(pending.value)return
  error.value=''
  const provider=expanded.value
  if(provider && nextSheets.value[provider]){
    pending.value=1
    try{
      const current=tiles.value.filter(t=>t.provider===provider)
      const seen=new Set(current.map(t=>String(t.id)))
      while(seen.size<target*PAGE_SIZE&&nextSheets.value[provider]){
        const batch=await discovery.fetchTiles(provider,false,nextSheets.value[provider])
        if(seq!==n)return
        const fresh=batch.filter(t=>!seen.has(String(t.id)))
        nextSheets.value[provider]=fresh.length?discovery.subsequent.get(batch)||0:0
        fresh.forEach(t=>seen.add(String(t.id)))
        tiles.value.push(...fresh)
      }
      if(seen.size<=(target-1)*PAGE_SIZE)return
    }catch{if(n===seq)error.value='歌单加载失败，请重试';return}
    finally{if(n===seq)pending.value=0}
  }
  if(tab.value==='听书'){
    pending.value=1
    try{
      const key=(x:any)=>String(x.albumId??x.id)
      const seen=new Set(tiles.value.map(key))
      while(n===seq && hasAlbums.value && tiles.value.length<target*PAGE_SIZE){
        const batch=upstream.value+1
        const res=title.value
          ?await call('kwting','search',title.value,batch,'album')
          :await call('kwting','getRecommendSheetsByTag',chart.value,batch)
        if(n!==seq)return
        const before=tiles.value.length
        for(const x of res.data||[]){
          if(!x?.title||(x.albumId??x.id)==null||seen.has(key(x)))continue
          seen.add(key(x))
          tiles.value.push({...x,albumId:x.albumId??x.id})
        }
        upstream.value=batch
        hasAlbums.value=res.isEnd!==true && tiles.value.length>before && batch<50
      }
      if(!tiles.value.length)error.value=title.value?'没有搜到，试试其他关键词':'榜单暂无内容'
      else if(!title.value)charts.set(chart.value.id,{items:tiles.value.slice(),expires:Date.now()+600000,page:upstream.value,more:hasAlbums.value})
    }catch{if(n===seq)error.value='听书加载失败，请稍后重试';return}
    finally{if(n===seq)pending.value=0}
  }
  if(n!==seq)return
  if(tab.value!=='听书'||tiles.value.length>(target-1)*PAGE_SIZE)tilePage.value=target
  window.scrollTo(0,0)
}
function expand(id:string){expanded.value=id;void showTiles(1)}
const canLoadSongs=computed(()=>tab.value==='搜索' && Object.values(nextSongs.value).some(Boolean))
async function showRows(target:number){
  if(pending.value)return
  if(inAlbum.value){
    await episodes(target)
    if(inAlbum.value&&rowPage.value===target)window.scrollTo(0,0)
    return
  }
  if(canLoadSongs.value && rows.value.length<target*PAGE_SIZE){
    const n=seq
    pending.value=1
    try{
      while(canLoadSongs.value&&rows.value.length<target*PAGE_SIZE){
        for(const [id,batch] of Object.entries(nextSongs.value)){
          if(!batch)continue
          const r=await call(id,'search',title.value,batch,'music')
          if(n!==seq)return
          const incoming=songs(id,r.data||[])
          const seen=new Set(results.value.map(identity))
          const merged=mergeTracks([...results.value,...incoming.filter(x=>!seen.has(identity(x)))])
          nextSongs.value[id]=r.isEnd===true||batch>=50||!merged.some(x=>!seen.has(identity(x)))?0:batch+1
          results.value=merged
        }
      }
    }catch{if(seq===n)error.value='搜索加载失败，请重试'}
    finally{if(seq===n)pending.value=0}
  }
  while(detail.value&&more.value&&results.value.length<target*PAGE_SIZE){
    await select(selected.value,true)
    if(error.value||!detail.value)return
  }
  if(rows.value.length>(target-1)*PAGE_SIZE)rowPage.value=target
  window.scrollTo(0,0)
}
async function open(name: string) {
  tab.value = name
  if(name==='收藏')chosen.value=-1
  if (name === '听书') {
    query.value = ''
    return loadChart(listeningCharts[0])
  }
  const n = reset()
  if (!['推荐', '榜单'].includes(name)) return
  const ids = chosenSources.value.map((p) => p.id)
  if (!ids.length) {
    error.value = sources.value.length
      ? '所选音源不可用，请切换音源'
      : '暂无可用的音乐源，请在后台「音乐源」中启用'
    return
  }
  pending.value = ids.length
  let index = 0
  const missing: string[] = []
  async function task() {
    while (n === seq && index < ids.length) {
      const id = ids[index++]
      try {
        const list = await discovery.load(id, name === '榜单')
        if (n !== seq) return
        if (!list.length) throw Error()
        nextSheets.value[id]=discovery.subsequent.get(list)||0
        tiles.value.push(...list)
      } catch {
        missing.push(artist(id) || id)
      } finally {
        if (n === seq) pending.value--
      }
    }
  }
  await Promise.all([task(), task()])
  if (n !== seq || !missing.length) return
  const message = missing.join('、') + '的' + name + '暂时不可用'
  if (tiles.value.length) retryHint.value = message
  else error.value = message + '，请重试或切换音源'
}
async function search() {
  const q = query.value.trim()
  if (!q) return
  const book = tab.value === '听书'
  const n = reset()
  tab.value = book ? '听书' : '搜索'
  title.value = q
  const ids = book
    ? ['kwting']
    : chosenSources.value.map((p) => p.id)
  if (book ? !enabled.value.includes('kwting') : !ids.length) {
    error.value = book
      ? '听书暂未开放'
      : sources.value.length
        ? '所选音源不可用，请切换音源'
        : '暂无可用的音乐源，请在后台「音乐源」中启用'
    return
  }
  if(book){hasAlbums.value=true;return showTiles(1,n)}
  pending.value = ids.length
  const all: Song[] = []
  let failed = 0
  let index = 0
  async function task() {
    while (index < ids.length && n === seq) {
      const id = ids[index++]
      try {
        const data = await call(id, 'search', q, 1, 'music')
        if (n !== seq) return
        nextSongs.value[id]=data.data?.length&&data.isEnd!==true?2:0
        {
          all.push(...songs(id, data.data || []))
          results.value = mergeTracks(all).sort(
            (a, b) =>
              Number(b.name === q) - Number(a.name === q) ||
              (b.entries?.length || 0) - (a.entries?.length || 0),
          )
        }
      } catch {
        failed++
      } finally {
        if (n === seq) pending.value--
      }
    }
  }
  await Promise.all([task(), task()])
  if(n===seq && results.value.length<PAGE_SIZE && canLoadSongs.value)await showRows(1)
  if (n === seq && failed && failed < ids.length) retryHint.value = failed + ' 个音源未返回，已显示其余结果'
  if (n === seq && !tiles.value.length && !results.value.length)
    error.value =
      failed === ids.length
        ? book
          ? '暂时无法连接，请稍后再试'
          : '暂时无法连接，请重试或切换音源'
        : book
          ? '没有搜到，试试其他关键词'
          : '没有搜到，试试其他关键词或切换音源'
}
const selected=ref<any>()
const savedBooks=ref<Album[]>([])
const bookPage=ref(1)
const fromSaved=ref(false)
const descending=ref(false)
const episodeCount=ref(0)
let directory:ReturnType<typeof albumDirectory>
const hasBook=computed(()=>savedBooks.value.some(b=>String(b.albumId)===String(selected.value?.albumId)))
try{
  const stored=JSON.parse(localStorage.getItem('music.books')||'[]')
  if(Array.isArray(stored))savedBooks.value=stored.filter(b=>b?.albumId&&b.title)
  descending.value=localStorage.getItem('music.descending')==='1'
}catch{}
function saveBook(){
  const {albumId,title,artist,artwork,worksNum}=selected.value
  const next=hasBook.value?savedBooks.value.filter(b=>String(b.albumId)!==String(albumId)):
    [{albumId,title,artist,artwork,worksNum},...savedBooks.value]
  try{
    localStorage.setItem('music.books',JSON.stringify(next))
    savedBooks.value=next
    bookPage.value=Math.min(bookPage.value,Math.max(1,Math.ceil(next.length/PAGE_SIZE)))
  }catch{toast('本机存储空间不足，未能保存','err')}
}
async function episodes(target:number,desc=descending.value){
  const n=++seq
  pending.value=1
  error.value=''
  try{
    const data=await directory(target,PAGE_SIZE,desc)
    if(n!==seq)return
    episodeCount.value=data.total
    rowPage.value=target
    descending.value=desc
    results.value=songs('kwting',data.tracks)
    try{localStorage.setItem('music.descending',desc?'1':'0')}catch{}
  }catch{
    if(n===seq)error.value='目录加载失败，请重试'
  }finally{if(n===seq)pending.value=0}
}
function matchesAudiobookTrack(track: any, progress: AudiobookProgress) {
  const id = String(track?.songId ?? track?.id ?? '').replace(/^kwting_song_/, '')
  return id === progress.chapterId
}
async function resumeAlbum(item: Album) {
  const progress = readAlbumProgress(item.albumId)
  if (!progress) return episodes(1)
  const n = seq
  pending.value = 1
  error.value = ''
  try {
    let targetPage = 1
    if (progress.index != null && progress.total) {
      const visual = descending.value
        ? Math.max(0, progress.total - 1 - progress.index)
        : progress.index
      targetPage = Math.floor(visual / PAGE_SIZE) + 1
    }
    let data = await directory(targetPage, PAGE_SIZE, descending.value)
    if (n !== seq) return
    let found = data.tracks.findIndex((t) => matchesAudiobookTrack(t, progress))
    if (found < 0 && progress.index != null) {
      const visual = descending.value
        ? Math.max(0, data.total - 1 - progress.index)
        : progress.index
      const page = Math.floor(visual / PAGE_SIZE) + 1
      if (page !== targetPage) {
        data = await directory(page, PAGE_SIZE, descending.value)
        if (n !== seq) return
        targetPage = page
        found = data.tracks.findIndex((t) => matchesAudiobookTrack(t, progress))
      }
    }
    if (found < 0 && targetPage !== 1) {
      data = await directory(1, PAGE_SIZE, descending.value)
      if (n !== seq) return
      targetPage = 1
      found = data.tracks.findIndex((t) => matchesAudiobookTrack(t, progress))
    }
    episodeCount.value = data.total
    rowPage.value = targetPage
    results.value = songs('kwting', data.tracks)
    try{localStorage.setItem('music.descending',descending.value?'1':'0')}catch{}
    if (found >= 0) enqueue(results.value, found)
    window.scrollTo(0, 0)
  } catch {
    if (n === seq) error.value = '目录加载失败，请重试'
  } finally {
    if (n === seq) pending.value = 0
  }
}
function openSavedBook(item:Album){
  if(!enabled.value.includes('kwting'))return toast('听书暂未开放','info')
  reset()
  tab.value='听书'
  void select(item, false, { fromSaved: true, resume: true })
}
let page = 0
const more = ref(false)
async function select(item: any, append = false, opts: { fromSaved?: boolean; resume?: boolean } = {}) {
  selected.value = item
  if (!append) {
    rowPage.value=1
    page = 0
    results.value = []
    more.value = false
    detail.value = true
  }
  if(tab.value==='听书'){
    fromSaved.value=!!opts.fromSaved
    episodeCount.value=0
    const plugin=catalog.value.find(x=>x.id==='kwting')
    directory=albumDirectory(item,undefined,plugin?.authHost==='search.kuwo.cn'?plugin.hash:undefined)
    if(opts.resume)return resumeAlbum(item)
    return episodes(1)
  }
  const n = ++seq
  pending.value = 1
  error.value = ''
  const id = item.provider
  try {
    const res = await discovery.detail(item, tab.value === '榜单', page + 1)
    if (n !== seq) return
    const tracks = songs(id, res.musicList || res.data || [])
    const seen = new Set(results.value.map(identity))
    const fresh = tracks.filter((s) => !seen.has(identity(s)))
    results.value.push(...fresh)
    more.value = !!fresh.length && res.isEnd === false
    page++
    if(more.value && results.value.length<PAGE_SIZE)await select(item,true)
    if (!results.value.length) error.value = '暂无内容'
  } catch {
    if (n === seq) error.value = '列表加载失败，请稍后重试'
  } finally {
    if (n === seq) pending.value = 0
  }
}
function back() {
  if(inAlbum.value&&fromSaved.value)return open('收藏')
  ++seq
  pending.value = 0
  detail.value = false
  results.value = []
  error.value = ''
}
const bootFailed = ref(false)
function savedSource() {
  try {
    return localStorage.getItem(MUSIC_SOURCE_KEY)
  } catch {
    return null
  }
}
async function boot() {
  bootFailed.value = false
  configured.value = false
  error.value = ''
  const cfg = await loadSiteConfig().catch(() => null)
  if (seq) return
  catalog.value = musicCatalog(cfg?.music_plugins, cfg?.music_order)
  const resolved = resolveMusicSources(catalog.value, cfg, savedSource())
  enabled.value = [...resolved.sources.map((p) => p.id), ...(resolved.listening ? ['kwting'] : [])]
  source.value = resolved.source
  sourceNotice.value = resolved.notice
  if (resolved.fallback) saveSource(resolved.source)
  if (cfg) applyMusicSettings(cfg)
  configured.value = true
  if (!cfg) {
    bootFailed.value = true
    error.value = '音乐设置加载失败，请刷新重试'
    return
  }
  void open('推荐')
}
function retry() {
  if (bootFailed.value) return void boot()
  if (detail.value) return inAlbum.value ? void episodes(1) : void select(selected.value)
  if (tab.value === '听书') return title.value ? void showTiles(1) : void loadChart(chart.value)
  if (tab.value === '搜索') return query.value.trim() ? void search() : void open('推荐')
  if (tab.value === '推荐' || tab.value === '榜单') return void open(tab.value)
  return void boot()
}
const canRetry = computed(() => {
  if (!error.value) return false
  if (bootFailed.value) return true
  if (detail.value) return !rows.value.length
  if (tab.value === '听书') return error.value !== '听书暂未开放'
  if (tab.value === '搜索') return !!sources.value.length && !!query.value.trim()
  if (tab.value === '推荐' || tab.value === '榜单') return !!sources.value.length
  return false
})
onMounted(() => {
  void boot()
})
onUnmounted(() => {
  seq++
})
</script>

<template>
  <div v-if="!configured" class="empty">正在加载音乐…</div>
  <div v-else class="music flex flex-col gap-7">
    <BrowseHero
      title="音乐"
      description="切换音源可查看对应的推荐歌单和榜单；收藏、歌单和听书进度保存在本机。"
    >
      <template #form>
        <SearchBar
          v-model="query"
          :busy="pending > 0 && (tab === '搜索' || (tab === '听书' && !browsingCharts))"
          :placeholder="tab === '听书' ? '搜索有声书、评书…' : '搜索歌曲、歌手…'"
          @submit="search"
        >
          <SelectMenu
            v-if="tab !== '听书' && sourceOptions.length"
            :model-value="source"
            :options="sourceOptions"
            sr-label="音源"
            @update:model-value="switchProvider"
          />
        </SearchBar>
      </template>
      <template #meta>
        <nav class="sections flex flex-wrap gap-2" aria-label="音乐功能">
          <button
            v-for="t in tabs"
            :key="t"
            class="btn btn-sm"
            :class="tab === t ? 'btn-soft' : 'btn-ghost'"
            :aria-pressed="tab === t"
            @click="open(t)"
          >
            {{ t }}
          </button>
        </nav>
      </template>
    </BrowseHero>
    <p v-if="sourceNotice" class="text-dim text-sm" role="status">{{ sourceNotice }}</p>
      <section v-if="tab==='收藏' && savedBooks.length && chosen===-1">
        <h2 class="h-sec mb-4">收藏的有声书 · {{ savedBooks.length }}</h2>
        <MediaGrid>
          <MediaCard v-for="b in savedBooks.slice((bookPage-1)*PAGE_SIZE,bookPage*PAGE_SIZE)" :key="b.albumId"
            square :title="b.title" :cover="mediaUrl(b.artwork)" @click="openSavedBook(b)"/>
        </MediaGrid>
        <PageNav :page="bookPage" :pages="Math.ceil(savedBooks.length/PAGE_SIZE)" @change="bookPage=$event"/>
      </section>
      <div v-if="tab === '收藏' && playlists.length" class="flex gap-2 flex-wrap">
        <button class="btn btn-sm" :class="chosen !== -1 && 'btn-ghost'" @click="chosen = -1">我喜欢</button>
        <button
          class="btn btn-sm max-w-full"
          v-for="(p, i) in playlists"
          :key="i"
          :class="chosen !== i && 'btn-ghost'"
          @click="chosen = i"
        >
          <span class="truncate">{{ p.name }} · {{ p.songs.length }}</span>
        </button>
        <button v-if="chosen >= 0 && !rows.length" class="btn btn-ghost btn-sm" @click="removeEmptyList">
          删除空歌单
        </button>
      </div>
      <nav
        v-if="browsingCharts && enabled.includes('kwting')"
        class="card flex gap-1 ranks"
        aria-label="听书榜单"
      >
        <button
          v-for="item in listeningCharts"
          :key="item.id"
          :class="{ chosen: chart.id === item.id }"
          :aria-pressed="chart.id === item.id"
          @click="loadChart(item)"
        >
          {{ item.title }}
        </button>
      </nav>
      <button
        v-if="tab === '听书' && title && !detail"
        class="btn btn-ghost self-start"
        @click="returnToChart"
      >
        <ArrowLeft class="size-4" />返回听书榜单
      </button>
      <div v-if="detail" class="flex items-center gap-3">
        <button class="btn btn-ghost shrink-0" @click="back"><ArrowLeft class="size-4" />返回</button>
        <h2 class="font-bold truncate flex-1" :title="selected.title">{{ selected.title }}</h2>
        <button v-if="inAlbum" class="btn btn-soft shrink-0" :aria-pressed="hasBook" @click="saveBook">
          <Heart class="size-4" :class="hasBook&&'fill-current'"/>{{ hasBook?'已收藏':'收藏整本' }}
        </button>
      </div>
      <template v-else-if="tiles.length">
        <template v-for="group in groups" :key="group.id + tab">
          <section v-if="expanded === group.id || tab === '听书'">
            <header class="flex justify-between items-center mb-4">
              <h2 class="h-sec">{{ browsingCharts ? chart.title : group.label }}</h2>
              <button v-if="expanded" class="btn btn-sm btn-ghost" @click="expanded = ''">收起</button>
            </header>
            <MediaGrid>
              <MediaCard
                v-for="(item, i) in group.items.slice((tilePage-1)*PAGE_SIZE,tilePage*PAGE_SIZE)"
                :key="item.albumId??item.id"
                square
                :title="item.title"
                :cover="mediaUrl(item.artwork || item.coverImg)"
                :tag="browsingCharts ? String((tilePage-1)*PAGE_SIZE+i+1) : ''"
                @click="select(item)"
              />
            </MediaGrid>
            <PageNav :page="tilePage" :pages="hasAlbums||nextSheets[group.id]?0:Math.ceil(group.items.length/PAGE_SIZE)" :has-next="hasAlbums||!!nextSheets[group.id]" @change="showTiles($event)"/>
          </section>
          <AlbumShelf v-else-if="!expanded" :key="group.id+tab" :albums="group.items" :label="group.label" @choose="select" @more="expand(group.id)"/>
        </template>
      </template>
      <div v-if="pending" class="text-dim text-sm flex gap-2 items-center" role="status">
        <Loader2 class="animate-spin size-4" />正在加载{{
          pending > 1 ? ' · 剩余 ' + pending + ' 个音源' : '…'
        }}
      </div>
      <p v-if="retryHint" class="text-dim text-sm">{{ retryHint }}</p>
      <div v-if="error" class="card text-dim" role="status">
        {{ error }} <button v-if="canRetry" class="btn btn-sm" @click="retry">重试</button>
      </div>
      <section v-if="rows.length" class="card">
        <header class="flex flex-wrap justify-between items-center mb-3 gap-2">
          <h2 class="h-sec truncate">
            {{ detail ? (tab === '听书' ? '选集' : '歌曲') : tab === '搜索' ? title : tab }}
            · {{ inAlbum?episodeCount:rows.length }}
          </h2>
          <div v-if="inAlbum" class="ml-auto flex gap-1">
            <button v-for="(label,i) in ['正序','倒序']" :key="label" class="btn btn-sm"
              :class="descending===!!i?'btn-soft':'btn-ghost'" :aria-pressed="descending===!!i"
              :disabled="!!pending" @click="descending!==!!i && episodes(1,!!i)">{{ label }}</button>
          </div>
          <button class="btn btn-sm shrink-0" @click="enqueue(rows, 0)">
            <Play class="size-4" />{{ inAlbum?'播放本页':'播放全部' }}
          </button>
        </header>
        <div class="track-grid">
        <div v-for="(s, i) in rows.slice(rowStart,rowStart+PAGE_SIZE)" :key="identity(s) + i" class="row">
          <button class="track" @click="play(rowStart+i)">
            <span class="thumb"
              ><Music class="size-5" /><img
                v-if="s.pic"
                :src="s.pic"
                loading="lazy"
                alt=""
                referrerpolicy="no-referrer"
                @error="($event.target as HTMLElement).hidden = true"
            /></span>
            <span class="min-w-0 flex-1">
              <b class="block truncate" :class="same(s) && 'text-primary'"
                >{{ same(s) && playing ? '♫ ' : '' }}{{ s.name }}</b
              >
              <small class="block truncate text-dim"
                >{{ s.artist }}
                {{
                  s.entries
                    ? ' · ' +
                      (s.entries.length > 1 ? s.entries.length + ' 个源' : artist(s.entries[0].source))
                    : ''
                }}</small
              >
            </span>
            <small v-if="s.duration" class="text-faint">{{ fmt(s.duration) }}</small>
          </button>
          <button class="ico" aria-label="管理歌单" @click="pick(s)"><ListPlus /></button>
          <button class="ico" :aria-label="likes.has(identity(s)) ? '取消收藏' : '收藏'" @click="favorite(s)">
            <Heart :class="likes.has(identity(s)) ? 'text-primary fill-current' : ''" />
          </button>
        </div>
        </div>
        <PageNav :page="rowPage" :pages="inAlbum?Math.ceil(episodeCount/PAGE_SIZE):(detail&&more)||canLoadSongs?0:Math.ceil(rows.length/PAGE_SIZE)" :has-next="(detail&&more)||canLoadSongs" @change="showRows"/>
      </section>
      <div v-else-if="!error && !pending && !tiles.length && !(tab==='收藏' && savedBooks.length)" class="card text-center text-dim">
        {{
          tab === '听书'
            ? '在上方搜索书名或主播，选择专辑后收听'
            : tab === '收藏'
              ? '点击歌曲旁的爱心，收藏到本机'
              : '暂无内容，试试搜索歌曲'
        }}
      </div>
    <dialog ref="picker" class="card picker">
      <div class="flex items-center justify-between">
        <h2 class="h-sec">我的歌单</h2>
        <button class="btn btn-ghost btn-sm" @click="picker?.close()">关闭</button>
      </div>
      <form class="flex gap-2 my-4" @submit.prevent="updateList(-1)">
        <input v-model="newName" class="inp min-w-0" placeholder="新歌单名称" maxlength="28" />
        <button class="btn shrink-0" :disabled="!newName.trim()">新建并加入</button>
      </form>
      <button v-for="(p, i) in playlists" :key="i" class="row w-full justify-between" @click="updateList(i)">
        <span class="truncate">{{ p.name }}</span><span class="text-primary shrink-0">{{
          editing && p.songs.some((s) => identity(s) === identity(editing!)) ? '移除' : '加入'
        }}</span>
      </button>
    </dialog>
  </div>
</template>
<style scoped>
.music {
  padding-bottom: 72px;
}
.picker {
  margin: auto;
  width: min(92vw, 440px);
  color: inherit;
  background: var(--color-surface);
}
.picker::backdrop {
  background: #0e182e80;
}
.picker input {
  font-size: 16px;
}
.music > .card:not(.browse-hero) {
  padding: 20px 24px;
}
.sections {
  grid-column: 1 / -1;
}
.sections button[aria-pressed='true'] {
  border-color: var(--color-primary);
}
.ranks button {
  flex: 1;
  min-height: 40px;
  border-radius: 12px;
  font-weight: 600;
  font-size: 14px;
}
.ranks button:hover,
.chosen,
.thumb {
  color: var(--color-primary);
  background: var(--color-surface-muted);
}
.chosen {
  box-shadow: inset 0 0 0 1px var(--color-primary);
}
.music > .card.ranks {
  padding: 6px;
}
@media (max-width: 639px) {
  .music > .card:not(.browse-hero, .ranks) {
    padding: 14px;
  }
  .sections {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 4px;
  }
  .sections button {
    padding: 0;
    min-height: 40px;
    justify-content: center;
    font-size: 13px;
  }
}
.thumb {
  display: grid;
  place-items: center;
  position: relative;
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: 16px;
}
.thumb {
  width: 46px;
  border-radius: 10px;
}
img {
  position: absolute;
  inset: 0;
  object-fit: cover;
  width: 100%;
  height: 100%;
}
.row,
.track {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.row {
  padding: 10px 0;
  border-top: 1px solid var(--color-border);
}
.track {
  flex: 1;
  text-align: left;
}
.track:hover b {
  color: var(--color-primary);
}
input {
  accent-color: var(--color-primary);
}
@media (max-width: 560px) {
  .row {
    gap: 4px;
  }
  .track {
    gap: 9px;
  }
  .row .ico {
    width: 40px;
    height: 44px;
  }
}
@media(min-width:1024px){
 .track-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:16px}
 .track-grid .row{display:grid;grid-template-columns:1fr auto auto;gap:5px;border:0}
 .track-grid .track{display:grid;grid-template-columns:minmax(0,1fr);grid-column:1/-1;gap:8px;position:relative}
 .track-grid .thumb{width:100%;border-radius:12px}
 .track-grid .track>small{position:absolute;top:7px;right:7px;color:white;background:#101824bf;padding:2px 6px;border-radius:5px}
 .track-grid .track+.ico{grid-column:2}
}
</style>
