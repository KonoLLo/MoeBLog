<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import TavernError from '@/components/tavern/TavernError.vue'
import TavernLoading from '@/components/tavern/TavernLoading.vue'
import type { TavernLoadState } from '@/lib/tavern'

const props = defineProps<{
  src: string
}>()

const emit = defineEmits<{
  (event: 'state', state: TavernLoadState): void
}>()

/** 载入超过这个时间只提示「较慢」，不断言服务器离线 */
const SLOW_AFTER = 10_000

const iframeKey = ref(0)
const state = ref<TavernLoadState>('loading')
let slowTimer: number | undefined

function setState(next: TavernLoadState) {
  state.value = next
  emit('state', next)
}

function clearSlowTimer() {
  clearTimeout(slowTimer)
  slowTimer = undefined
}

function armSlowTimer() {
  clearSlowTimer()
  slowTimer = window.setTimeout(() => {
    if (state.value === 'loading') setState('slow')
  }, SLOW_AFTER)
}

function onLoad() {
  clearSlowTimer()
  setState('loaded')
}

function onError() {
  clearSlowTimer()
  setState('error')
}

/** 只有用户点刷新才换 key；布局切换、主题切换都不碰 iframe */
function reload() {
  setState('loading')
  iframeKey.value += 1
  armSlowTimer()
}

defineExpose({ reload })

onMounted(() => {
  emit('state', state.value)
  armSlowTimer()
})

onBeforeUnmount(clearSlowTimer)
</script>

<template>
  <div class="tavern-frame" data-testid="tavern-frame">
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

    <TavernLoading v-if="state === 'loading'" />
    <TavernError v-else-if="state === 'error'" kind="load" @retry="reload" />

    <div v-else-if="state === 'slow'" class="tavern-frame__slow" role="status" data-testid="tavern-slow">
      <span class="tavern-frame__slow-dot" aria-hidden="true"></span>
      <span>
        载入时间较长，可能还在路上。若一直空白，请检查酒馆服务器与反向代理的嵌入策略。
      </span>
      <button type="button" @click="reload">重新载入</button>
    </div>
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

.tavern-frame__slow {
  position: absolute;
  z-index: 3;
  left: 50%;
  bottom: 16px;
  display: flex;
  max-width: min(580px, calc(100% - 28px));
  align-items: center;
  gap: 9px;
  padding: 9px 11px 9px 13px;
  border: 1px solid color-mix(in oklch, var(--color-warn) 42%, transparent);
  border-radius: 14px;
  color: color-mix(in oklch, var(--color-page) 16%, white);
  background: color-mix(in oklch, var(--color-page) 22%, #080a12);
  box-shadow: 0 14px 38px rgba(0, 0, 0, 0.4);
  font-size: 12px;
  line-height: 1.55;
  transform: translateX(-50%);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}

.tavern-frame__slow-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--warn);
  box-shadow: 0 0 10px color-mix(in oklch, var(--warn) 60%, transparent);
}

.tavern-frame__slow button {
  flex: none;
  min-height: 32px;
  padding-inline: 11px;
  border: 1px solid color-mix(in oklch, var(--color-warn) 38%, transparent);
  border-radius: 999px;
  color: color-mix(in oklch, var(--color-warn) 55%, white);
  background: color-mix(in oklch, var(--color-warn) 12%, transparent);
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-out);
}

.tavern-frame__slow button:hover {
  background: color-mix(in oklch, var(--color-warn) 20%, transparent);
}

@media (max-width: 560px) {
  .tavern-frame__slow {
    bottom: 10px;
    align-items: flex-start;
    flex-wrap: wrap;
    font-size: 11.5px;
  }
  .tavern-frame__slow button {
    margin-left: 16px;
  }
}
</style>
