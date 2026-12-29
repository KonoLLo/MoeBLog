<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import ComicSourceThumbnails from './ComicSourceThumbnails.vue'
import { fetchPublicBookImage } from '@/features/reader/publicBookImage'
import { acquireImageSlot } from '@/lib/imageQueue'
import { ComicPageCache } from './comicPageCache'
import { decodePreview, LOW_PREVIEW_PIXELS, MAX_PREVIEW_PIXELS, PREVIEW_LOW_PAGE_SIZE, PREVIEW_PAGE_SIZE, previewEntries, renderPreview, type PreviewEntry } from './comicPreview'

const props = defineProps<{
  raw: unknown
  canJump: boolean
  sourceKey: string
  comicId: string
  hasThumbnailLoader?: boolean
  thumbWorker: boolean
}>()
const emit = defineEmits<{ jump:[index:number] }>()
const config = navigator as Navigator & {connection?:{saveData?:boolean};deviceMemory?:number}
const lowMemory = !!config.connection?.saveData || (config.deviceMemory??4)<=2
const pageSize = lowMemory ? PREVIEW_LOW_PAGE_SIZE : PREVIEW_PAGE_SIZE
const parsed = computed(() => previewEntries(props.raw))
const opened = ref(false)
const page = ref(1)
const pages = computed(() => Math.max(1,Math.ceil(parsed.value.entries.length/pageSize)))
const displayed = computed(() => parsed.value.entries.slice((page.value-1)*pageSize,page.value*pageSize))
const tiles = ref<Record<number,{url?:string;error?:boolean}>>({})
// Only compressed, anonymously fetched raster sheets within this open preview.
const cache = new ComicPageCache(true)
const urls = new Set<string>()
let controller: AbortController|undefined
let generation=0

function clearPage(){
  generation++
  controller?.abort()
  controller=undefined
  for(const url of urls) URL.revokeObjectURL(url)
  urls.clear()
  tiles.value={}
}
function closePreview(){
  opened.value=false
  clearPage()
  cache.clear()
}
function toggle(){
  if(opened.value)closePreview()
  else { page.value=1;opened.value=true }
}
function move(value:number){
  if(value>=1&&value<=pages.value)page.value=value
}
async function loadPage(){
  clearPage()
  if(!opened.value)return
  const current=++generation
  const ctrl=new AbortController()
  controller=ctrl
  const {signal}=ctrl
  // Group tiles on the same sprite. Decode once per current-page sheet and
  // release the bitmap before starting another group.
  const groups=new Map<string,PreviewEntry[]>()
  for(const entry of displayed.value){
    const group=groups.get(entry.url)??[]
    group.push(entry);groups.set(entry.url,group)
  }
  const tasks=[...groups.entries()]
  let next=0
  const active=()=>!signal.aborted&&current===generation&&opened.value
  function publish(index:number,tile:{url?:string;error?:boolean}){
    if(!active()){if(tile.url)URL.revokeObjectURL(tile.url);return}
    if(tile.url)urls.add(tile.url)
    tiles.value[index]=tile
  }
  async function lane(){
    while(active()&&next<tasks.length){
      const [url,entries]=tasks[next++]
      let release:(()=>void)|undefined
      let bitmap:ImageBitmap|undefined
      try{
        release=await acquireImageSlot(1,signal)
        const blob=cache.get(url)??await fetchPublicBookImage(url,signal)
        bitmap=await decodePreview(blob,signal,lowMemory?LOW_PREVIEW_PIXELS:MAX_PREVIEW_PIXELS)
        if(!active())return
        cache.put(url,blob)
        for(const entry of entries){
          if(!active())return
          try{
            const output=await renderPreview(bitmap,entry,signal)
            if(active())publish(entry.index,{url:URL.createObjectURL(output)})
          }catch{
            if(active())publish(entry.index,{error:true})
          }
        }
      }catch{
        if(active()){
          cache.take(url)
          for(const entry of entries)publish(entry.index,{error:true})
        }
      }finally{
        bitmap?.close()
        release?.()
      }
    }
  }
  await Promise.all(Array.from({length:lowMemory?1:2},()=>lane()))
}
watch([opened,page],()=>{void loadPage()})
watch(()=>props.raw,()=>{closePreview();page.value=1})
onBeforeUnmount(()=>{clearPage();cache.clear()})
</script>

<template>
  <section v-if="Array.isArray(raw)&&raw.length" class="card comic-public-preview">
    <div class="preview-heading">
      <h2 class="h-sec">公开预览</h2>
      <button type="button" class="btn btn-soft btn-sm" :aria-expanded="opened" @click="toggle">
        {{ opened ? '收起预览' : '展开预览' }}
      </button>
    </div>
    <p class="text-sm text-faint">仅加载匿名可读取的公开静态 PNG、JPEG、WebP，不使用书源代理或凭据。</p>
    <template v-if="opened">
      <p v-if="parsed.skipped||parsed.truncated" class="text-xs text-faint" role="status">
        {{ parsed.skipped ? `已跳过 ${parsed.skipped} 项不支持的预览地址。` : '' }}{{ parsed.truncated ? '只展示前 144 项。' : '' }}
      </p>
      <p v-if="!displayed.length" class="empty">没有可安全加载的预览图片</p>
      <div v-else class="preview-grid">
        <div v-for="entry in displayed" :key="entry.index" class="preview-tile" :data-preview-index="entry.index">
          <img v-if="tiles[entry.index]?.url" :src="tiles[entry.index].url"
            :alt="`第 ${entry.index+1} 页预览`" class="preview-image"/>
          <span v-else class="preview-image preview-placeholder" role="status">
            {{ tiles[entry.index]?.error ? '预览不可用' : '正在加载…' }}
          </span>
          <button v-if="canJump&&tiles[entry.index]?.url" type="button" class="preview-jump btn btn-ghost btn-sm" @click="emit('jump',entry.index)">
            第 {{ entry.index+1 }} 页 · 阅读
          </button>
          <span v-else class="text-xs text-faint">第 {{ entry.index+1 }} 页</span>
        </div>
      </div>
      <div v-if="pages>1" class="preview-pagination">
        <button type="button" class="btn btn-soft btn-sm" :disabled="page<=1" @click="move(page-1)">上一批预览</button>
        <span class="text-sm" role="status">{{ page }} / {{ pages }}</span>
        <button type="button" class="btn btn-soft btn-sm" :disabled="page>=pages" @click="move(page+1)">下一批预览</button>
      </div>
    </template>
  </section>
  <ComicSourceThumbnails v-if="hasThumbnailLoader" :source-key="sourceKey" :comic-id="comicId" :worker="thumbWorker" />
</template>

<style scoped>
.comic-public-preview{padding:16px;display:flex;flex-direction:column;gap:12px}
.preview-heading,.preview-pagination{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.preview-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:12px}
.preview-tile{min-width:0;display:flex;flex-direction:column;align-items:center;gap:6px}
.preview-image{display:block;width:100%;aspect-ratio:3/4;object-fit:contain;border-radius:8px;background:var(--surface)}
.preview-placeholder{display:grid;place-items:center;color:var(--text-faint);font-size:12px;text-align:center;padding:4px}
.preview-jump{width:100%;min-height:36px}
</style>
