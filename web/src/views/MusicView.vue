<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Heart, ListPlus, Loader2, Music, Play } from 'lucide-vue-next'
import BrowseHero from '@/components/BrowseHero.vue'
import SearchBar from '@/components/SearchBar.vue'
import SelectMenu from '@/components/SelectMenu.vue'
import PageNav from '@/components/PageNav.vue'
import { PAGE_SIZE } from '@/lib/mediaPages'
import { RequestScope } from '@/lib/abort'
import { loadSiteConfig } from '@/lib/siteConfig'
import { toast } from '@/lib/toast'
import { lxTrackToSong, searchLxCatalog } from '../../../src/modules/lxCatalog'
import { loadLxBundle,loadLxSources,type LxBundle,type LxSummary } from '@/music/lx/client'
import { isLxCatalogEntry, legacyDirectUrl } from '@/music/lx/playback'
import { isLegadoAudioEntry } from '@/music/legadoAudioQueue'
import { directMediaUrl,identity,type Song } from '@/music/tracks'
import { readAlbumProgress } from '@/music/progress'
import { active,applyMusicSettings,current,enqueue,favorite,favorites,flushMusicProgress,fmt,parseTracks,playing,toggle } from '@/music/player'

type SavedBook={source:string;albumId:string;title:string;artist?:string;artwork?:string}
type Playlist={name:string;songs:Song[]}
const tab=ref<'音乐'|'收藏'>('音乐'),query=ref(''),applied=ref(''),selected=ref(''),playlist=ref(''),chosen=ref(-1),page=ref(1)
const pending=ref(true),error=ref(''),lxSources=ref<LxSummary[]>([]),lxBundle=ref<LxBundle>(),directTracks=ref<Song[]>([])
const scope=new RequestScope()
const DIRECT='direct:configured',options=computed(()=>[...lxSources.value.map(row=>({value:'lx/'+row.id,label:row.name})),...(directTracks.value.length?[{value:DIRECT,label:'站长直连歌单'}]:[])])
const ownLists=ref<Playlist[]>([]),savedBooks=ref<SavedBook[]>([]),bookPage=ref(1),editing=ref<Song>(),newName=ref(''),picker=ref<HTMLDialogElement>()
try{const v=JSON.parse(localStorage.getItem('music.playlists')||'[]');if(Array.isArray(v))ownLists.value=v.filter(x=>typeof x?.name==='string'&&Array.isArray(x.songs))}catch{}
try{const v=JSON.parse(localStorage.getItem('music.books')||'[]');if(Array.isArray(v))savedBooks.value=v.filter(x=>x?.source&&x?.albumId&&x?.title)}catch{}
const validRow=(s:Song)=>!!s&&typeof s.name==='string'
const results=computed<Song[]>(()=>{
  if(selected.value===DIRECT){const q=applied.value.trim().toLowerCase();return directTracks.value.filter(s=>!q||`${s.name} ${s.artist}`.toLowerCase().includes(q))}
  const bundle=lxBundle.value;if(!bundle||selected.value!=='lx/'+bundle.source.id)return []
  const list=bundle.catalog.playlists.find(p=>p.id===playlist.value)
  const tracksById=new Map(bundle.catalog.tracks.map(t=>[t.id,t]));const filtered=list?{...bundle.catalog,tracks:list.trackIds.map(id=>tracksById.get(id)!).filter(Boolean)}:bundle.catalog
  const first=searchLxCatalog(filtered,applied.value,1,30),tracks=[...first.items]
  for(let i=2;i<=Math.ceil(first.total/30);i++)tracks.push(...searchLxCatalog(filtered,applied.value,i,30).items)
  return tracks.map(t=>lxTrackToSong(bundle.source.id,t))
})
const rows=computed(()=> (tab.value==='收藏'?(ownLists.value[chosen.value]?.songs??favorites.value):results.value).filter(validRow))
const likes=computed(()=>new Set(favorites.value.map(identity)))
const pages=computed(()=>Math.max(1,Math.ceil(rows.value.length/PAGE_SIZE)))
watch([tab,selected,playlist,chosen,applied],()=>{page.value=1})
watch(pages,max=>{page.value=Math.min(max,page.value)})
const same=(s:Song)=>active.value&&current.value&&identity(current.value)===identity(s)
function unavailable(song:Song){
  const entries=song.entries||[]
  if(entries.some(isLegadoAudioEntry))return '请在小说页打开有声书目录'
  if(entries.some(isLxCatalogEntry)){
    const entry=entries.find(isLxCatalogEntry)!
    if(entry.item.media?.kind==='direct')return directMediaUrl(entry.item.media.url)?'':'直连地址无效'
    return lxSources.value.some(row=>entry.source==='lx-catalog/'+row.id)?'':'LX 音源已停用或移除'
  }
  if(entries.length)return legacyDirectUrl(song.url)?'':'旧音源已停用，记录保留'
  return directMediaUrl(song.url)?'':'暂无合法直连地址'
}
const artist=(s:Song)=>{const entry=s.entries?.[0];return entry&&isLxCatalogEntry(entry)?lxSources.value.find(row=>entry.source==='lx-catalog/'+row.id)?.name||'LX':entry&&!isLegadoAudioEntry(entry)?'旧收藏':''}
function play(index:number){const song=rows.value[index];if(!song)return;const reason=unavailable(song);if(reason){toast(reason,'info');return}if(same(song))return toggle();const ready=rows.value.filter(s=>!unavailable(s)),i=ready.findIndex(s=>identity(s)===identity(song));if(i>=0)enqueue(ready,i)}
function playAll(){const ready=rows.value.filter(s=>!unavailable(s));if(ready.length)enqueue(ready,0);else toast('没有可播放的曲目','info')}
function saveLists(){try{localStorage.setItem('music.playlists',JSON.stringify(ownLists.value))}catch{toast('存储空间不足，歌单未保存','err')}}
function pick(song:Song){editing.value=song;newName.value='';picker.value?.showModal()}
function updateList(i:number){const song=editing.value;if(!song)return;if(i<0){const name=newName.value.trim();if(!name)return;i=ownLists.value.findIndex(p=>p.name===name);if(i<0)i=ownLists.value.push({name,songs:[]})-1}const list=ownLists.value[i].songs,j=list.findIndex(s=>identity(s)===identity(song));if(j>=0&&newName.value.trim()){toast('歌单中已有这首歌','info');return}if(j>=0)list.splice(j,1);else list.unshift(song);saveLists();picker.value?.close();toast(j>=0?'已从歌单移除':'已加入歌单','ok')}
function removeEmpty(){if(chosen.value<0||ownLists.value[chosen.value]?.songs.length)return;ownLists.value.splice(chosen.value,1);chosen.value=-1;saveLists()}
function search(){if(tab.value==='收藏')return;applied.value=query.value.trim().slice(0,200)}
async function selectSource(value:string|number){
  const next=String(value),signal=scope.next();selected.value=next;playlist.value='';lxBundle.value=undefined;error.value='';pending.value=false
  if(next===DIRECT||!next)return
  const row=lxSources.value.find(s=>'lx/'+s.id===next);if(!row)return
  pending.value=true
  try{const bundle=await loadLxBundle(row,false,signal);if(!signal.aborted)lxBundle.value=bundle}catch(e){if(!signal.aborted)error.value=e instanceof Error?e.message:'音乐清单加载失败'}finally{if(!signal.aborted)pending.value=false}
}
async function boot(){
  const signal=scope.next();pending.value=true;error.value=''
  try{const [config,manifest]=await Promise.allSettled([loadSiteConfig(),loadLxSources(false,signal)]);if(signal.aborted)return;if(config.status==='fulfilled'){applyMusicSettings(config.value);directTracks.value=parseTracks(config.value.music_tracks)}if(manifest.status==='fulfilled')lxSources.value=manifest.value;await selectSource(options.value.find(o=>o.value===selected.value)?.value||options.value[0]?.value||'');if(!options.value.length&&(config.status==='rejected'||manifest.status==='rejected'))error.value='音乐清单加载失败'}
  catch(e){if(!signal.aborted)error.value=e instanceof Error?e.message:'音乐清单加载失败'}finally{if(!signal.aborted)pending.value=false}
}
function setTab(next:'音乐'|'收藏'){tab.value=next;if(next==='收藏')chosen.value=-1}
function oldPosition(book:SavedBook){const progress=readAlbumProgress(String(book.albumId),undefined,book.source);return progress?` · 已听 ${fmt(progress.position)}`:''}
onMounted(()=>void boot())
onUnmounted(()=>{scope.abort();flushMusicProgress()})
</script>

<template>
  <div class="music flex flex-col gap-6 pb-20">
    <BrowseHero title="音乐" description="浏览已启用的授权 LX 音乐清单及已有直连歌单。听书请到小说页；收藏与个人歌单保存在本机。">
      <template #form>
        <SearchBar v-if="tab==='音乐'" v-model="query" :busy="pending" placeholder="搜索歌曲、歌手…" @submit="search">
          <SelectMenu v-if="options.length" :model-value="selected" :options="options" sr-label="音源" @update:model-value="selectSource" />
        </SearchBar>
      </template>
      <template #meta><nav class="flex flex-wrap gap-2" aria-label="音乐功能"><button v-for="t in (['音乐','收藏'] as const)" :key="t" class="btn btn-sm" :class="tab===t?'btn-soft':'btn-ghost'" :aria-pressed="tab===t" @click="setTab(t)">{{t}}</button></nav></template>
    </BrowseHero>
    <div v-if="tab==='音乐'&&lxBundle" class="flex flex-wrap items-center gap-2 text-sm">
      <label>歌单 <select v-model="playlist" class="inp"><option value="">全部曲目</option><option v-for="item in lxBundle.catalog.playlists" :key="item.id" :value="item.id">{{item.name}}</option></select></label>
    </div>
    <template v-if="tab==='收藏'">
      <div class="flex flex-wrap gap-2"><button class="btn btn-sm" :class="chosen!==-1&&'btn-ghost'" @click="chosen=-1">我喜欢</button><button v-for="(p,i) in ownLists" :key="i" class="btn btn-sm" :class="chosen!==i&&'btn-ghost'" @click="chosen=i">{{p.name}} · {{p.songs.length}}</button><button v-if="chosen>=0&&!rows.length" class="btn btn-ghost btn-sm" @click="removeEmpty">删除空歌单</button></div>
      <section v-if="savedBooks.length&&chosen===-1" class="card space-y-3 p-5"><h2 class="h-sec">旧听书收藏 · {{savedBooks.length}}</h2><p class="text-sm text-dim">旧音源已停用，原收藏及进度保留。请通过小说页的听书源打开有声书。</p><p v-for="b in savedBooks.slice((bookPage-1)*PAGE_SIZE,bookPage*PAGE_SIZE)" :key="b.source+':'+b.albumId" class="text-sm">{{b.title}} · {{b.artist||b.source}}{{oldPosition(b)}}</p><PageNav :page="bookPage" :pages="Math.ceil(savedBooks.length/PAGE_SIZE)" @change="bookPage=$event" /></section>
    </template>
    <p v-if="tab==='音乐'&&pending" class="flex items-center gap-2 text-dim"><Loader2 class="size-4 animate-spin" />正在加载音乐清单…</p>
    <div v-if="tab==='音乐'&&error" class="card p-5 text-dim">{{error}} <button class="btn btn-sm" @click="boot">重试</button></div>
    <section v-if="rows.length" class="card p-5">
      <header class="mb-4 flex items-center justify-between"><h2 class="h-sec">{{tab==='收藏'?'收藏':applied||'曲目'}} · {{rows.length}}</h2><button class="btn btn-sm" @click="playAll"><Play class="size-4" />播放全部</button></header>
      <div class="grid gap-2 sm:grid-cols-2">
        <div v-for="(song,i) in rows.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE)" :key="identity(song)+i" class="flex min-w-0 items-center gap-2 rounded-[var(--radius-image)] border border-line p-2">
          <button class="flex min-w-0 flex-1 items-center gap-3 text-left" @click="play((page-1)*PAGE_SIZE+i)">
            <span class="relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-surface-2"><Music class="size-5" /><img v-if="song.pic&&directMediaUrl(song.pic)" :src="directMediaUrl(song.pic)" loading="lazy" decoding="async" alt="" referrerpolicy="no-referrer" class="absolute inset-0 size-full object-cover" @error="($event.target as HTMLElement).hidden=true" /></span>
            <span class="min-w-0 flex-1"><b class="block truncate" :class="same(song)&&'text-primary'">{{same(song)&&playing?'♫ ':''}}{{song.name}}</b><small class="block truncate text-dim">{{unavailable(song)||[song.artist,artist(song)].filter(Boolean).join(' · ')}}</small></span>
            <small v-if="song.duration" class="text-faint">{{fmt(song.duration)}}</small>
          </button>
          <button class="ico shrink-0" aria-label="管理歌单" @click="pick(song)"><ListPlus /></button><button class="ico shrink-0" :aria-label="likes.has(identity(song))?'取消收藏':'收藏'" @click="favorite(song)"><Heart :class="likes.has(identity(song))?'text-primary fill-current':''" /></button>
        </div>
      </div>
      <PageNav :page="page" :pages="pages" @change="page=$event" />
    </section>
    <div v-else-if="tab==='收藏'||(!pending&&!error)" class="card p-8 text-center text-dim">{{tab==='收藏'?'暂无歌曲收藏':options.length?'没有匹配的曲目':'暂无已启用的授权 LX 音乐清单或直连歌单'}}</div>
    <dialog ref="picker" class="card m-auto w-[min(92vw,440px)] p-5"><div class="flex items-center justify-between"><h2 class="h-sec">我的歌单</h2><button class="btn btn-ghost btn-sm" @click="picker?.close()">关闭</button></div><form class="my-4 flex gap-2" @submit.prevent="updateList(-1)"><input v-model="newName" class="inp min-w-0" placeholder="新歌单名称" maxlength="28" /><button class="btn shrink-0" :disabled="!newName.trim()">新建并加入</button></form><button v-for="(p,i) in ownLists" :key="i" class="btn btn-soft mb-2 w-full" @click="updateList(i)">{{p.name}} · {{p.songs.length}}</button></dialog>
  </div>
</template>
