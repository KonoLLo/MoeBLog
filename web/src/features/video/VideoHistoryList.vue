<script setup lang="ts">
import { Play, Trash2 } from 'lucide-vue-next'
import LazyImage from '@/components/LazyImage.vue'
import type { EmbyItem } from '../emby/catalog'
import type { EmbyClient } from '../emby/client'
import EmbyPoster from '../emby/EmbyPoster.vue'
const props = defineProps<{
  items: { key:string; title:string; cover?:string; sub:string; progress:number; site:string; emby?:EmbyItem }[]
  client?: EmbyClient
  loading: boolean
  busy:boolean
}>()
const emit = defineEmits<{ select: [key: string]; remove: [key?: string] }>()
</script>

<template>
  <section>
    <header>
      <h2 class="h-sec">观看历史</h2>
      <button v-if="items.length" type="button" class="btn btn-ghost btn-sm text-err" :disabled="busy || loading" @click="emit('remove')">
        <Trash2 :size="15" />{{ busy ? '处理中…' : '清空记录' }}
      </button>
    </header>
    <div v-if="!items.length" class="card empty">{{ loading ? '正在读取观看记录…' : '暂无观看记录' }}</div>
    <div v-else class="history-grid">
      <div v-for="item in items" :key="item.key" class="entry">
        <button type="button" class="watch" :disabled="busy" @click="emit('select',item.key)">
          <span class="art">
            <EmbyPoster v-if="client && item.emby" :client="client" :item="item.emby" />
            <LazyImage v-else-if="item.cover" :src="item.cover" alt="" />
            <Play v-else :size="22" />
            <i :style="{width:item.progress+'%'}"></i>
          </span>
          <span class="text"><b>{{ item.title }}</b><small>{{ item.sub }}</small><small>{{ item.site }} · {{ item.progress }}%</small></span>
        </button>
        <button type="button" class="ico" :aria-label="'删除 '+item.title+' '+item.sub+' 的'+(item.emby ? ' Emby ' : '')+'观看记录'"
          :disabled="busy || (!!item.emby && loading)"
          @click="emit('remove',item.key)">
          <Trash2 :size="16" />
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
header,.entry,.watch { display:flex; align-items:center; justify-content:space-between; min-width:0; }
header { gap:8px; margin-bottom:12px; }
header button, .entry .ico { flex:none; }
.entry .ico:hover { color:var(--err); }
.history-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,355px),1fr)); gap:4px 28px; }
.entry { border-bottom:1px solid var(--line); padding:12px 0; gap:10px; }
.watch { flex:1; text-align:left; gap:14px; justify-content:flex-start; }
.art { display:grid; place-items:center; overflow:hidden; flex:none; width:82px; aspect-ratio:1; position:relative; border-radius:10px; background:var(--color-surface-muted); }
.art :deep(img) { width:100%; height:100%; position:absolute; inset:0; object-fit:cover; object-position:50% 25%; }
.art i { position:absolute; bottom:0; left:0; height:4px; background:var(--primary); }
.text { display:grid; min-width:0; gap:3px; }
.text>* { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
small { color:var(--color-text-muted); font-size:13px; }
.watch:hover b { color:var(--primary); }
@media(max-width:480px) {
  header { margin-bottom:4px; }
  .entry { padding:10px 0; gap:6px; }
  .watch { gap:10px; }
  .art { width:64px; }
  .text { font-size:14px; }
  small { font-size:12px; }
}
</style>
