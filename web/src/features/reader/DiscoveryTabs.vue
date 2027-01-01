<script setup lang="ts">
import { Bookmark, History } from 'lucide-vue-next'
defineProps<{kind?:string;count:number;library:boolean;history:boolean;catalog?:boolean;canBrowse:boolean}>()
defineEmits<{home:[];browse:[];shelf:[];history:[]}>()
</script>
<template>
   <div class="d-nav"><h1>{{kind||"漫画"}}</h1>
     <button :class="{active:!library && !catalog && !history}" :aria-pressed="!library && !catalog && !history" @click="$emit('home')">精选</button>
     <button v-if="canBrowse || catalog" :class="{active:catalog}" :aria-pressed="catalog" @click="$emit('browse')">分类</button>
     <button :class="{active:library}" :aria-pressed="library" @click="$emit('shelf')"><Bookmark :size="16"/>我的书架<span v-if="count">{{count}}</span></button>
     <button :class="{active:history}" :aria-pressed="history" :aria-label="kind==='听书'?'收听历史':'阅读历史'" :title="kind==='听书'?'收听历史':'阅读历史'" @click="$emit('history')">
       <History :size="17"/><span class="history-caption">历史</span>
     </button>
   </div>
</template>
<style scoped>
.d-nav { min-width:0; overflow-x:auto; scrollbar-width:none }
.d-nav > * { flex-shrink:0 }
.d-nav button .history-caption { background:none; color:inherit; padding:0; font-size:inherit }
@media(max-width:480px), (min-width:761px) and (max-width:970px) {
  .d-nav .history-caption { display:none }
}
@media(max-width:420px) { .d-nav { gap:clamp(3px,calc(15vw - 45px),14px) } }

</style>
