<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import TavernError from '@/components/tavern/TavernError.vue'
import TavernLoading from '@/components/tavern/TavernLoading.vue'
import type { TavernAnimationState, TavernLoadState } from '@/lib/tavern'

const props = defineProps<{
  src: string
}>()

const emit = defineEmits<{
  (event: 'state', state: TavernLoadState): void
}>()

/** 载入超过这个时间只提示「较慢」，不断言服务器离线 */
const SLOW_AFTER = 10_000
const REVEAL_MS = 1600

const iframeKey = ref(0)
const state = ref<TavernLoadState>('loading')
const animation = ref<TavernAnimationState>('waiting')
const revealing = ref(false)
let slowTimer: number | undefined
let revealTimer: number | undefined

function setState(next: TavernLoadState) {
  state.value = next
  emit('state', next)
}

function setAnimation(next: TavernAnimationState) {
  animation.value = next
}

function clearSlowTimer() {
  clearTimeout(slowTimer)
  slowTimer = undefined
}

function clearRevealTimer() {
  clearTimeout(revealTimer)
  revealTimer = undefined
}

function armSlowTimer() {
  clearSlowTimer()
  slowTimer = window.setTimeout(() => {
    if (state.value === 'loading') setState('slow')
  }, SLOW_AFTER)
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function finishReveal() {
  clearRevealTimer()
  revealing.value = false
  setAnimation('ready')
}

function onLoad() {
  clearSlowTimer()
  setState('loaded')
  if (prefersReducedMotion()) {
    clearRevealTimer()
    revealing.value = false
    setAnimation('ready')
    return
  }
  clearRevealTimer()
  revealing.value = true
  setAnimation('revealing')
  revealTimer = window.setTimeout(finishReveal, REVEAL_MS)
}

function onError() {
  clearSlowTimer()
  clearRevealTimer()
  revealing.value = false
  setAnimation('idle')
  setState('error')
}

/** 只有用户点刷新才换 key；布局切换、主题切换都不碰 iframe */
function reload() {
  clearSlowTimer()
  clearRevealTimer()
  revealing.value = false
  setAnimation('waiting')
  setState('loading')
  iframeKey.value += 1
  armSlowTimer()
}

defineExpose({ reload })

onMounted(() => {
  emit('state', state.value)
  armSlowTimer()
})

onBeforeUnmount(() => {
  clearSlowTimer()
  clearRevealTimer()
})
</script>

<template>
  <div class="tavern-frame" data-testid="tavern-frame" :data-animation="animation" :data-state="state">
    <iframe
      :key="iframeKey"
      :src="props.src"
      class="tavern-frame__iframe"
      title="酒馆 · SillyTavern"
      referrerpolicy="strict-origin-when-cross-origin"
      allow="clipboard-read; clipboard-write; fullscreen"
      data-testid="tavern-iframe"
      @load="onLoad"
      @error="onError"
    ></iframe>

    <TavernLoading
      v-if="state === 'loading' || state === 'slow' || revealing"
      :slow="state === 'slow'"
      :revealing="revealing"
      @retry="reload"
    />
    <TavernError v-else-if="state === 'error'" kind="load" @retry="reload" />
  </div>
</template>

<style scoped>
.tavern-frame {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: #080a12;
}

.tavern-frame__iframe {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  background: #0a0c14;
}
</style>
