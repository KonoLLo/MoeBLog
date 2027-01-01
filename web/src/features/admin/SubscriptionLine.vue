<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{ text: string; prefix?: string }>()
const line = ref<HTMLElement>()
let visibility: IntersectionObserver
let resize: ResizeObserver
let timer: number | undefined
let visible = false
let pausedUntil = 0
let direction = 1
const motion = window.matchMedia('(prefers-reduced-motion: reduce)')

function pause() {
  pausedUntil = performance.now() + 3000
}

function jump(toEnd: boolean) {
  const el = line.value
  if (el) el.scrollLeft = toEnd ? el.scrollWidth : 0
}

function refresh() {
  window.clearInterval(timer)
  const el = line.value
  if (!el) return
  el.scrollLeft = 0
  direction = 1
  const end = el.scrollWidth - el.clientWidth
  el.tabIndex = end > 0 ? 0 : -1
  if (!visible || end <= 0 || motion.matches) return
  pausedUntil = performance.now() + 1500
  timer = window.setInterval(() => {
    if (document.hidden || performance.now() < pausedUntil || el.matches(':focus, :active')) return
    el.scrollLeft += direction
    if ((direction > 0 && el.scrollLeft >= end - 0.5) || (direction < 0 && el.scrollLeft <= 0.5)) {
      direction *= -1
      pausedUntil = performance.now() + 1500
    }
  }, 32)
}

watch(() => props.text, refresh, { flush: 'post' })
onMounted(() => {
  const el = line.value!
  // 只让弹窗可见区域内的长地址滚动。
  visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    refresh()
  })
  visibility.observe(el)
  resize = new ResizeObserver(refresh)
  resize.observe(el)
  motion.addEventListener('change', refresh)
})
onBeforeUnmount(() => {
  window.clearInterval(timer)
  visibility.disconnect()
  resize.disconnect()
  motion.removeEventListener('change', refresh)
})
</script>

<template>
  <span class="subscription-line">
    <span v-if="prefix">{{ prefix }} ·</span>
    <span ref="line" class="line-text" :title="props.text" @pointerdown="pause" @touchmove.passive="pause"
      @keydown.home.prevent="jump(false)" @keydown.end.prevent="jump(true)"
      @wheel.passive="pause">{{ props.text }}</span>
  </span>
</template>

<style scoped>
.subscription-line { display: flex; gap: 4px; min-width: 0; white-space: nowrap }
.line-text {
  min-width: 0;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  text-overflow: ellipsis;
  scrollbar-width: none;
}
.line-text::-webkit-scrollbar { display: none }
</style>
