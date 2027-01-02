<script setup lang="ts">
import MediaCover from '@/components/MediaCover.vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowUpRight, ChevronLeft, ChevronRight, Pause, Play, TrendingUp } from 'lucide-vue-next'
import type { SpotlightItem } from './videoSpotlight'

const props = defineProps<{ items: SpotlightItem[] }>()
const emit = defineEmits<{ select: [item: SpotlightItem] }>()
const area = ref<HTMLElement>()
const index = ref(0)
const item = computed(() => props.items[index.value] || props.items[0])
const failed = ref(new Set<string>())
const art = computed(() => {
  const slide = item.value
  return [slide?.art, slide?.poster].find(url => url && !failed.value.has(url)) || ''
})
const portrait = computed(() => !item.value?.href && (!art.value || !!item.value.anime || art.value === item.value.poster))
const hover = ref(false)
const focus = ref(false)
const visible = ref(false)
const paused = ref(false)
const inView = ref(true)
let timer: number | undefined
let observer: IntersectionObserver | undefined
let touch: { x: number; y: number } | undefined
const cycling = computed(() => props.items.length > 1 && visible.value && inView.value &&
  !hover.value && !focus.value && !paused.value)
function go(delta: number) {
  const count = props.items.length
  if (count) index.value = (index.value + count + delta) % count
}
function slide(event: TouchEvent) {
  const end = event.changedTouches[0]
  if (!touch || !end) return
  const dx = end.clientX - touch.x
  if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(end.clientY - touch.y) * 1.5) {
    if (event.cancelable) event.preventDefault()
    go(dx > 0 ? -1 : 1)
  }
  touch = undefined
}
function visibility() { visible.value = !document.hidden }
watch(() => props.items[0]?.key, () => { index.value = 0 })
watch([cycling, () => item.value?.key], () => {
  window.clearTimeout(timer)
  if (cycling.value) timer = window.setTimeout(() => go(1), 8500)
})
onMounted(() => {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  paused.value = matchMedia('(prefers-reduced-motion: reduce)').matches || !!connection?.saveData
  if (area.value && 'IntersectionObserver' in window) {
    observer = new IntersectionObserver(entries => { inView.value = entries[0]?.isIntersecting ?? false })
    observer.observe(area.value)
  }
  document.addEventListener('visibilitychange', visibility)
  visibility()
})
onBeforeUnmount(() => {
  window.clearTimeout(timer)
  observer?.disconnect()
  document.removeEventListener('visibilitychange', visibility)
})
</script>

<template>
  <section ref="area" class="spotlight" aria-label="影视推荐" aria-roledescription="轮播"
    @mouseenter="hover=true" @mouseleave="hover=false" @focusin="focus=true"
    @focusout="focus=!!area?.contains($event.relatedTarget as Node | null)"
    @keydown.left.prevent="go(-1)" @keydown.right.prevent="go(1)"
    @touchstart.passive="touch={ x:$event.touches[0].clientX, y:$event.touches[0].clientY }"
    @touchcancel="touch=undefined" @touchend="slide">
    <template v-if="item">
      <img v-if="portrait && art" :src="art" alt="" class="scene haze" referrerpolicy="no-referrer" />
      <MediaCover kind="video" direct eager class="scene" :class="{ portrait }"
        :src="art" :fetchpriority="index === 0 ? 'high' : 'auto'"
        @error="failed.add($event)" />
      <button type="button" class="scene-hit" :aria-label="'查找《' + item.name + '》的片源'" @click="emit('select',item)" />
      <div class="copy" :aria-live="cycling ? 'off' : 'polite'">
        <div class="source"><TrendingUp :size="15" />{{ item.source }}</div>
        <h2 :title="item.name">{{ item.name }}</h2>
        <p v-if="item.meta" class="meta">{{ item.meta }}</p>
        <p v-if="item.overview" class="summary">{{ item.overview }}</p>
        <a v-if="item.href" :href="item.href" target="_blank" rel="noopener noreferrer" class="more">
          TMDB 详情 <ArrowUpRight :size="14" />
        </a>
      </div>
      <div v-if="items.length>1" class="controls">
        <div class="dots">
          <button v-for="(entry,n) in items" :key="entry.key" type="button" :aria-label="'切换到 ' + entry.name"
            :aria-current="n===index ? 'true' : undefined" @click="index=n"><i /></button>
        </div>
        <button type="button" :aria-label="paused ? '开启轮播' : '暂停轮播'" @click="paused=!paused">
          <Play v-if="paused" :size="15" /><Pause v-else :size="15" />
        </button>
        <button type="button" aria-label="上一张海报" @click="go(-1)"><ChevronLeft :size="19" /></button>
        <button type="button" aria-label="下一张海报" @click="go(1)"><ChevronRight :size="19" /></button>
      </div>
    </template>
    <slot v-else />
  </section>
</template>

<style scoped>
.spotlight {
  position: relative; isolation: isolate; overflow: hidden; min-width: 0;
  display: flex; flex-direction: column; justify-content: flex-end;
  min-height: clamp(308px,27vw,390px); color: white; border-radius: var(--radius-panel-lg);
  background: radial-gradient(ellipse at 90% 15%,#327392,transparent 72%),linear-gradient(145deg,#34496f,#28354d);
}
.scene,.spotlight::before {
  position:absolute; inset:0; height:100%; width:100%; object-fit:cover; z-index:-2;
}
.scene.haze { filter: blur(22px); transform: scale(1.12); opacity:.72; }
.scene.portrait :deep(img) { object-fit:contain; object-position: 94% center; }
.spotlight:has(.portrait) .copy { width:65%; }
@media (max-width:540px) {
  .scene.portrait :deep(img) { object-position:right center; }
  .spotlight:has(.portrait) .copy { width:60%; }
}
.spotlight::before {
  content:""; z-index:-1; background:linear-gradient(0deg,rgba(5,11,24,.82),rgba(5,11,24,.24) 43%,transparent 83%),
    linear-gradient(85deg,rgba(7,16,29,.63),transparent 82%);
}
.scene-hit { position:absolute; inset:0; width:100%; height:100%; cursor:pointer; border-radius:inherit; }
.scene-hit:focus-visible { outline:3px solid white; outline-offset:-5px; }
.copy,.controls { position:relative; pointer-events:none; }
.controls button,.more { pointer-events:auto; }
.copy { padding:24px clamp(20px,2.1vw,36px) 12px; }
.copy h2 {
  font-size:clamp(25px,2.65vw,40px); font-weight:800; letter-spacing:-.02em; line-height:1.22;
  display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; overflow-wrap:anywhere;
  margin:8px 0; text-shadow:0 2px 12px #00102760;
}
.source,.meta,.summary { font-size:13px; line-height:1.6; color:#fff; }
.source,.controls,.controls button,.dots { display:flex; align-items:center; gap:7px; }
.source { font-weight:650; }
.summary {
  margin-top:7px; max-width:38em; opacity:.92; overflow:hidden; display:-webkit-box;
  -webkit-box-orient:vertical; -webkit-line-clamp:2;
}
.more { display:inline-flex; align-items:center; gap:4px; font-size:13px; min-height:34px; color:white; }
.more:hover { text-decoration:underline; }
.controls { padding:5px 14px 6px clamp(13px,1.65vw,29px); gap:0; }
.controls button { min-width:36px; height:38px; justify-content:center; color:white; border-radius:50%; }
.controls button:hover { background:#ffffff24; }
.dots { margin-right:auto; gap:0; }
.dots button { min-width:22px; }
.dots i { width:6px; height:6px; background:#ffffff83; border-radius:6px; }
.dots button[aria-current] i { width:20px; background:white; }
@media (max-width:760px) {
  .spotlight { min-height:255px; }
  .copy { padding:18px 16px 8px; }
  .copy h2 { font-size:24px; }
  .summary { font-size:12px; -webkit-line-clamp:1; }
  .controls { padding:1px 7px 2px; }
  .controls button { height:42px; }
}
@media (max-width:380px) { .dots button { min-width:19px; } .controls button:not(.dots button){ min-width:32px; } }
</style>
