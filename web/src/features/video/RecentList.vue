<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch, type Component, type Directive } from 'vue'
import { ChevronLeft, ChevronRight, Play, X } from 'lucide-vue-next'
import { observeVisibleOnce } from '@/lib/observeVisibleOnce'
import LazyImage from '@/components/LazyImage.vue'

interface RecentEntry {
  key: string
  title: string
  cover?: string
  sub?: string
  meta?: string
  progress?: number
}
const props = defineProps<{ title: string; items: RecentEntry[]; icon?: Component; busy?: boolean }>()
const emit = defineEmits<{ select: [key: string]; remove: [key: string]; needCover: [key: string] }>()
const broken = ref(new Set<string>())
const cancel = new WeakMap<Element, () => void>()
const vMissingCover: Directive<HTMLElement, string> = {
  mounted(el, {value}) {
    cancel.set(el, observeVisibleOnce(el, '0px 120px', () => emit('needCover', value)))
  },
  unmounted(el) { cancel.get(el)?.() },
}

const rail = ref<HTMLElement>()
const canBack = ref(false)
const canForward = ref(false)
function updateArrows() {
  const el = rail.value
  if (!el) return
  canBack.value = el.scrollLeft > 2
  canForward.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
}
function scroll(direction: number) {
  const el = rail.value
  if (!el) return
  const gap = parseFloat(getComputedStyle(el).columnGap) || 0
  el.scrollBy({left: direction * (el.clientWidth + gap),
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'})
}
let observer: ResizeObserver
onMounted(() => {
  observer = new ResizeObserver(updateArrows)
  if (rail.value) observer.observe(rail.value)
})
onBeforeUnmount(() => observer.disconnect())
watch(() => props.items.length, updateArrows, {flush:'post'})
</script>

<template>
  <section class="recent card">
    <div class="recent__head">
      <h2 class="h-sec">{{ title }}</h2>
      <div v-if="canBack || canForward" class="recent__arrows">
        <button class="btn btn-ghost btn-sm" aria-label="上一屏观看记录" :disabled="!canBack" @click="scroll(-1)">
          <ChevronLeft :size="17" />
        </button>
        <button class="btn btn-ghost btn-sm" aria-label="下一屏观看记录" :disabled="!canForward" @click="scroll(1)">
          <ChevronRight :size="17" />
        </button>
      </div>
      <slot name="action" />
    </div>

    <div ref="rail" class="recent__grid" @scroll.passive="updateArrows">
      <div v-for="it in items" :key="it.key" class="recent__item">
        <button type="button" class="recent__play" :disabled="busy" @click="emit('select', it.key)">
          <span class="recent__poster">
            <LazyImage v-if="it.cover && !broken.has(it.cover)" :src="it.cover" alt=""
              @error="broken.add(it.cover)" />
            <span v-else v-missing-cover="it.key" class="recent__fallback"></span>
            <span class="recent__hint">
              <component :is="icon || Play" :size="14" fill="currentColor" aria-hidden="true" />
            </span>
          </span>
          <span class="recent__body">
            <b class="recent__title" :title="it.title">{{ it.title }}</b>
            <span v-if="it.sub" class="recent__sub" :title="it.sub">{{ it.sub }}</span>
            <span v-if="typeof it.progress === 'number'" class="recent__progress">
              <span class="recent__meter"><i :style="{width: Math.max(0,Math.min(100,it.progress)) + '%'}"></i></span>
              <span>{{ it.meta }}</span>
            </span>
          </span>
        </button>
        <button type="button" class="recent__remove" :disabled="busy" title="删除这条观看记录"
          :aria-label="'删除观看记录 ' + it.title + ' ' + (it.sub || '')" @click="emit('remove', it.key)">
          <X :size="17" />
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.recent { container-type: inline-size; min-width: 0; padding: 20px 24px; }
.recent__head, .recent__arrows, .recent__grid, .recent__play, .recent__progress {
  display: flex;
  align-items: center;
}
.recent__head { gap: 10px; margin-bottom: 14px; }
.recent__head h2 { margin-right: auto; }
.recent__arrows { gap: 6px; }
.recent__arrows button { padding-inline: 9px; }
.recent__grid {
  overflow-x: auto;
  scroll-snap-type: x mandatory;
  gap: 14px;
  scrollbar-width: none;
}
.recent__item {
  position: relative;
  flex: 0 0 100%;
  min-width: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-panel);
  scroll-snap-align: start;
  background: var(--color-surface);
}
@container (min-width: 550px) {
  .recent__item { flex-basis: calc((100% - 14px) / 2); }
}
@container (min-width: 850px) {
  .recent__item { flex-basis: calc((100% - 28px) / 3); }
}
@container (min-width: 1150px) {
  .recent__item { flex-basis: calc((100% - 42px) / 4); }
}
.recent__play {
  gap: 14px;
  width: 100%;
  padding: 10px 14px 10px 10px;
  text-align: left;
  border-radius: inherit;
}
.recent__poster {
  position: relative;
  display: grid;
  place-items: center;
  overflow: hidden;
  flex: none;
  width: 64px;
  aspect-ratio: 8 / 11;
  border-radius: var(--radius-control);
  background: var(--primary-soft);
  color: var(--primary-deep);
}
.recent__poster img, .recent__fallback { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.recent__hint {
  position: relative;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding-left: 2px;
  border-radius: 50%;
}
.recent__poster img + .recent__hint {
  background: #10172366;
  border: 1px solid #ffffff82;
  color: white;
  backdrop-filter: blur(4px);
}
.recent__body { flex: 1; min-width: 0; }
.recent__title, .recent__sub {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.recent__title { padding-right: 30px; font-size: 15px; font-weight: 650; }
.recent__sub { margin-top: 5px; font-size: 13px; color: var(--color-text-muted); }
.recent__progress { gap: 10px; margin-top: 8px; color: var(--color-text-muted); font-size: 12px; }
.recent__meter { flex: 1; height: 4px; overflow: hidden; border-radius: 2px; background: var(--color-border); }
.recent__meter i { display: block; height: 100%; background: var(--color-primary); }
.recent__remove {
  position: absolute;
  top: 0;
  right: 0;
  display: grid;
  place-items: center;
  width: var(--touch-target);
  height: var(--touch-target);
  border-radius: var(--radius-control);
  color: var(--color-text-muted);
}
.recent__item button:focus-visible { outline-offset: -3px; }
@media (hover: hover) {
  .recent__remove:hover { color: var(--err); }
  .recent__play:hover .recent__title { color: var(--primary-deep); }
}
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .recent__poster img { transition: transform .24s ease-out; }
  .recent__play:hover img { transform: scale(1.045); }
}
@media (max-width: 639px) {
  .recent { padding: 14px; }
  .recent__arrows { display: none; }
  .recent__grid { gap: 10px; }
  .recent__item:not(:only-child) { flex-basis: min(92%, 348px); }
  .recent__poster { width: 58px; }
  .recent__play { gap: 10px; padding: 8px 12px 8px 8px; }
  .recent__title { font-size: 14px; }
  .recent__sub { font-size: 12px; }
}
</style>
