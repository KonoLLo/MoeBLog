<script setup lang="ts">
import { vSegmentSlide } from '@/lib/segmentSlide'
import { Bookmark, History, LayoutGrid, Sparkles } from 'lucide-vue-next'
defineProps<{kind?:string;count:number;library:boolean;history:boolean;catalog?:boolean;canBrowse:boolean}>()
defineEmits<{home:[];browse:[];shelf:[];history:[]}>()
</script>
<template>
   <div class="d-nav"><h1>{{kind||"漫画"}}</h1>
     <nav v-segment-slide class="media-segments" :aria-label="(kind || '漫画') + '栏目'">
       <button :class="{active:!library && !catalog && !history}" :aria-pressed="!library && !catalog && !history" @click="$emit('home')"><Sparkles :size="16"/><span class="segment-label">精选</span></button>
       <button v-if="canBrowse || catalog" :class="{active:catalog}" :aria-pressed="catalog" @click="$emit('browse')"><LayoutGrid :size="16"/><span class="segment-label">分类</span></button>
       <button :class="{active:library}" :aria-pressed="library" @click="$emit('shelf')"><Bookmark :size="16"/><span class="segment-label">我的书架</span><small v-if="count">{{count}}</small></button>
       <button :class="{active:history}" :aria-pressed="history" :aria-label="kind==='听书'?'收听历史':'阅读历史'" :title="kind==='听书'?'收听历史':'阅读历史'" @click="$emit('history')">
         <History :size="16"/><span class="segment-label">历史记录</span>
       </button>
     </nav>
   </div>
</template>
<style scoped>
.d-nav { min-width:0; overflow-x:auto; scrollbar-width:none }
.d-nav > h1, .media-segments button { flex-shrink:0 }
@media(max-width:420px) { .d-nav { gap:clamp(4px,calc(10vw - 28px),14px) } }
</style>
