<script setup lang="ts">
import {mediaUrl} from '@/music/tracks'
import { ChevronRight,ArrowUpRight } from 'lucide-vue-next'
defineProps<{albums:any[],label:string}>()
defineEmits(['choose','more'])
</script>
<template>
 <section class="albums">
  <div class="ed-heading"><h2>{{label}}</h2><button @click="$emit('more')">查看全部 <ChevronRight :size="15"/></button></div>
  <div class="features">
   <button v-for="a in albums.slice(0,3)" :key="a.id" @click="$emit('choose',a)">
    <span class="art"><img v-if="mediaUrl(a.artwork || a.coverImg)" :src="mediaUrl(a.artwork || a.coverImg)" alt="" referrerpolicy="no-referrer" loading="lazy" @error="($event.target as HTMLElement).hidden=true"><span class="circle"><ArrowUpRight :size="20"/></span></span>
    <b>{{a.title}}</b>
   </button>
  </div>
  <div v-if="albums.length>3" class="ed-heading"><h2>更多发现</h2></div>
  <div class="album-rows">
    <button v-for="a in albums.slice(3,6)" :key="a.id" @click="$emit('choose',a)">
       <span class="record"><img v-if="mediaUrl(a.artwork || a.coverImg)" :src="mediaUrl(a.artwork || a.coverImg)" alt="" referrerpolicy="no-referrer" loading="lazy" @error="($event.target as HTMLElement).hidden=true"></span>
       <span><b>{{a.title}}</b><small>{{label.split(' · ')[0]}}</small></span><ChevronRight :size="18"/>
    </button>
  </div>
 </section>
</template>
