<script setup lang="ts">
import { ref } from 'vue'
import { ChevronRight,BookOpen } from 'lucide-vue-next'
import LazyImage from '@/components/LazyImage.vue'
defineProps<{displayed:{row:any;rail:boolean;items:any[]}[];more:boolean;loading:boolean}>()
const emit=defineEmits(['more','pick'])
const broken=ref(new Set<string>())
</script>
<template>
 <div class="bookcase" :class="{split: displayed.length === 2}">
  <section v-for="{row, rail, items} in displayed" :key="row.key" :class="{rail, paired:items.length>=5}">
   <div class="ed-heading">
    <h2><span>{{row.title}}</span><small>{{row.sourceName}}</small></h2>
    <button v-if="more" @click="emit('more',row)">查看全部<ChevronRight :size="15"/></button>
   </div>
   <div class="volumes">
    <button v-for="(b,i) in items" :key="b.id" @click="emit('pick',b)">
     <span class="jacket">
      <slot v-if="b.cover && (more || !loading) && !broken.has(b.cover)" name="cover" :item="b">
        <LazyImage :src="b.cover" alt="" class="h-full w-full object-cover" @error="broken.add(b.cover)"/>
      </slot>
      <span v-else class="paper"><BookOpen :size="20"/><b>{{b.title}}</b></span>
     </span>
     <em v-if="row.ranked">{{String(Number(i)+1).padStart(2,'0')}}</em>
     <span class="caption"><b>{{b.title}}</b><small>{{b.subTitle||b.author}}</small></span>
    </button>
   </div>
  </section>
 </div>
</template>
<style scoped>
.bookcase{display:grid;gap:36px;margin-top:32px}
.bookcase.split{grid-template-columns:1.83fr 1fr;gap:4%}
.bookcase section,.caption,.volumes button,.ed-heading h2{min-width:0}
.ed-heading h2{flex-wrap:wrap;overflow-wrap:anywhere}
.ed-heading button{flex:none;white-space:nowrap}
.bookcase small{display:block;color:var(--soft-type);font-size:13px;font-weight:400;line-height:1.6}
.ed-heading small{font-family:var(--font-ui);padding-left:10px;border-left:1px solid var(--line);margin-left:4px}
.volumes{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:clamp(14px,1.6vw,26px)}
.split .volumes{grid-template-columns:repeat(3,minmax(0,1fr))}
.volumes button{text-align:left;position:relative;display:flex;flex-direction:column;gap:13px}
.jacket{width:100%;aspect-ratio:2/3;border-radius:10px;overflow:hidden;background:var(--tint);box-shadow:0 5px 13px #16293714,0 1px 3px #16293714;transition:transform .2s}
.jacket img{width:100%;height:100%;object-fit:cover;object-position:center}
.paper{display:flex;height:100%;align-items:center;justify-content:center;text-align:center;flex-direction:column;gap:16px;padding:12%;background:linear-gradient(150deg,#e6eee9,#bfd5cd);color:#365748;font-family:serif}
.volumes b{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;font-size:17px;line-height:1.5;overflow-wrap:anywhere}
.caption small{margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.caption{max-width:100%}
em{font-style:normal;font-weight:750;font-size:18px;font-variant-numeric:tabular-nums;color:var(--soft-type)}
.volumes em{position:absolute;top:0;left:0;border-radius:9px 0;background:#142633db;color:white;padding:3px 10px}
.rail .volumes em{grid-area:1/1;font-size:11px;border-radius:6px 0;padding:1px 5px}
.rail .volumes{display:flex;flex-direction:column;gap:14px}
.rail .volumes button{display:grid;grid-template-columns:clamp(48px,5.1vw,76px) 1fr;align-items:center}
.rail .jacket{grid-area:1/1;border-radius:6px}
.rail .paper b{display:none}
@media(hover:hover){.volumes button:hover .jacket{transform:translateY(-3px)}}
@media(max-width:900px){
 .bookcase.split,.bookcase{grid-template-columns:100%;gap:26px;margin-top:0}
 .bookcase .volumes{grid-template-columns:repeat(3,minmax(0,1fr));gap:16px 10px}
 .volumes button{gap:8px}
 .volumes b{font-size:14px}
 .bookcase small{font-size:12px}
 .rail .volumes{gap:12px}
 .rail .volumes button{grid-template-columns:52px 1fr;gap:12px}
 .rail b{font-size:16px}
 .jacket{border-radius:7px}
 .paper{padding:5px}
}
@media(min-width:1100px){
 .bookcase.split:has(.rail.paired){grid-template-columns:1.56fr 1fr;gap:3%}
 .rail.paired .volumes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
 .rail.paired .volumes button{grid-template-columns:clamp(58px,5.2vw,74px) minmax(0,1fr);gap:10px}
 .rail.paired b{font-size:15px}
}
@media(min-width:901px) and (max-width:1099px){
 .rail .volumes button:nth-child(n+5){display:none}
 .rail .volumes button{grid-template-columns:44px minmax(0,1fr)}
}
</style>
