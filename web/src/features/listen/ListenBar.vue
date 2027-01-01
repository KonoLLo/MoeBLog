<script setup lang="ts">
import { Headphones, Pause, Play, X } from 'lucide-vue-next'
import { useRoute } from 'vue-router'
import { listeningNow } from './now'
import { songName, playing, toggle, endListening } from '@/features/music/player'
const route=useRoute()
</script>
<template>
  <aside v-if="listeningNow && !(route.name==='listen' && route.query.id===listeningNow.id && route.query.source===listeningNow.source)" class="listen-bar card" aria-label="听书播放器">
    <RouterLink :to="{name:'listen',query:{source:listeningNow.source,id:listeningNow.id,batch:listeningNow.batch}}"
      class="flex flex-1 min-w-0 items-center gap-2 pl-3 text-sm" title="打开听书目录">
      <Headphones :size="18" class="shrink-0 text-primary" /><span class="truncate">{{ songName }}</span>
    </RouterLink>
    <button class="ico" :aria-label="playing?'暂停听书':'继续听书'" @click="toggle"><Pause v-if="playing" :size="18"/><Play v-else :size="18"/></button>
    <button class="ico" aria-label="结束收听" @click="endListening"><X :size="17"/></button>
  </aside>
</template>
<style scoped>
.listen-bar { position:fixed; z-index:38; left:50%; transform:translateX(-50%); bottom:calc(14px + env(safe-area-inset-bottom)); display:flex; align-items:center; gap:4px; padding:4px; width:min(410px,calc(100% - 32px)); box-shadow:var(--sh-2) }
.listen-bar button{flex:none}
</style>
