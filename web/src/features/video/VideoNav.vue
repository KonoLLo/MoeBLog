<script setup lang="ts">
import { vSegmentSlide } from '@/lib/segmentSlide'
import { Bookmark, CalendarDays, History, LayoutGrid, LibraryBig, LockKeyhole, Sparkles } from 'lucide-vue-next'
import VideoSearchInput from './VideoSearchInput.vue'

export type VideoTab = 'home' | 'browse' | 'schedule' | 'shelf' | 'history'
const query = defineModel<string>({ required: true })
defineProps<{ stage: VideoTab | 'search'; count: number; updates: number; keywords: string[]; busy: boolean; admin: boolean }>()
const emit = defineEmits<{ tab: [tab: VideoTab]; search: []; remove: [word: string] }>()
const tabs = [
  { key:'home', label:'精选', icon:Sparkles },
  { key:'browse', label:'分类', icon:LayoutGrid },
  { key:'schedule', label:'番剧时刻表', icon:CalendarDays },
  { key:'shelf', label:'我的追剧', icon:Bookmark },
  { key:'history', label:'历史记录', icon:History },
] as const
</script>

<template>
  <header class="video-heading">
    <h1>视频</h1>
    <nav v-segment-slide class="media-segments" aria-label="视频栏目">
      <button v-for="tab in tabs" :key="tab.key" type="button"
        :aria-current="stage===tab.key ? 'page' : undefined" @click="emit('tab',tab.key)">
        <component :is="tab.icon" :size="16" /><span class="segment-label">{{ tab.label }}</span>
        <small v-if="tab.key==='shelf' && count" :class="{ fresh:updates }"
          :aria-label="updates ? updates+' 部有更新' : count+' 部收藏'">{{ updates || count }}</small>
      </button>
    </nav>
    <VideoSearchInput v-model="query" :keywords="keywords" :busy="busy" @submit="emit('search')" @remove="emit('remove',$event)" />
    <RouterLink v-if="admin" class="emby" to="/video/emby/" title="打开私人影库">
      <LibraryBig :size="15" />Emby 影库
    </RouterLink>
    <button v-else type="button" class="emby" disabled aria-label="Emby 影库，需登录后台" title="登录后台后解锁">
      <LockKeyhole :size="15" />Emby 影库
    </button>
  </header>
</template>

<style scoped>
.video-heading {
  display:flex; flex-wrap:wrap; gap:12px 18px; align-items:center; margin-bottom:26px;
}
h1 { font-size:23px; font-weight:800; letter-spacing:-.025em; }
nav,nav button,.emby { display:flex; align-items:center; white-space:nowrap; }
nav { min-width:0; overflow-x:auto; overscroll-behavior-x:contain; gap:clamp(16px,2vw,29px); scrollbar-width:none; }
nav::-webkit-scrollbar { display:none; }
nav button {
  position:relative; justify-content:center; gap:5px; font-size:16px; font-weight:600;
  min-height:46px; color:var(--color-text-muted); flex-shrink:0;
}
nav button:hover,nav button[aria-current] { color:var(--primary); }
small { background:var(--color-surface-muted); font-size:12px; padding:0 5px; border-radius:5px; }
.fresh { background:var(--primary-soft); color:var(--primary); }
.emby {
  min-height:44px; gap:7px; padding:9px 14px; border-radius:var(--radius-control);
  color:var(--primary); font-size:14px; font-weight:680; background:var(--primary-soft);
  border:1px solid color-mix(in srgb,var(--primary) 20%,transparent);
}
.emby:not(:disabled):hover { border-color:var(--primary); }
.emby:disabled { opacity:.65; cursor:not-allowed; color:var(--color-text-muted); background:var(--color-surface-muted); border-color:var(--line); }
.video-heading :deep(.searchbar) { min-width:0; flex:1 1 230px; margin-left:auto; max-width:430px; align-self:flex-start; }
.video-heading :deep(.searchbar__field) { flex:1 1 0; }
.video-heading :deep(.searchbar__input) { width:100%; min-height:44px; }
.video-heading :deep(.searchbar>button) { min-height:44px; }
@media(max-width:1020px) {
  .video-heading { display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:10px 16px; margin-bottom:18px; }
  nav { grid-column:1/-1; grid-row:2; gap:25px; }
  .video-heading :deep(.searchbar) { width:100%; }
}
@media(max-width:540px) {
  .video-heading { gap:6px 9px; }
  .video-heading :deep(.searchbar) { gap:0; position:relative; display:flex; }
  .video-heading :deep(.searchbar__icon) { display:none; }
  .video-heading :deep(.searchbar__input) { padding-left:11px; padding-right:42px; }
  .video-heading :deep(.searchbar>button) { position:absolute; top:0; right:0; padding:0 12px; font-size:0; gap:0; color:var(--primary); background:none; box-shadow:none; border:0; }
  .video-heading :deep(.searchbar>button svg) { display:block!important; }
  h1 { font-size:21px; }
  nav { gap:clamp(14px,4.5vw,20px); }
  nav button { font-size:14px; }
  .emby { font-size:13px; gap:5px; padding:9px 10px; }
}
@media(max-width:360px) {
  nav { gap: 7px; }
  nav button { gap: 3px; font-size: 13px; }
}
</style>
