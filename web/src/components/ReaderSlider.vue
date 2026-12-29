<script setup lang="ts">
import { computed } from 'vue'

const value = defineModel<number>({ required: true })
const props = defineProps<{ min: number; max: number }>()
const fill = computed(() => {
  const span = props.max - props.min
  const fraction = span > 0 ? (value.value - props.min) / span : 0
  return Math.max(0, Math.min(1, fraction)) * 100 + '%'
})
</script>

<template>
  <input type="range" :min="min" :max="max" :value="value" :style="{ '--fill': fill }"
    @input="value = ($event.target as HTMLInputElement).valueAsNumber" />
</template>

<style scoped>
input {
  --track: color-mix(in srgb, var(--rd-text) 18%, var(--rd-panel));
  width: 48%; min-width: 70px; height: 44px;
  cursor: pointer;
  accent-color: var(--rs-accent);
  touch-action: pan-y;
}
@media (forced-colors: none) {
  input { appearance: none; background: transparent }
  input::-webkit-slider-runnable-track {
    height: 5px; border-radius: 6px;
    background: linear-gradient(to right, var(--rs-accent) var(--fill), var(--track) var(--fill));
  }
  input::-webkit-slider-thumb {
    appearance: none; margin-top: -9.5px; width: 24px; height: 24px;
    background: white; border-radius: 50%; box-shadow: 0 1px 5px #0003, 0 0 0 1px #0001;
  }
  input::-moz-range-track { height: 5px; border-radius: 6px; background: var(--track) }
  input::-moz-range-progress { height: 5px; border-radius: 6px; background: var(--rs-accent) }
  input::-moz-range-thumb {
    width: 24px; height: 24px; border: 0; border-radius: 50%; background: white;
    box-shadow: 0 1px 5px #0003, 0 0 0 1px #0001;
  }
}
@media (max-width: 360px) { input { width: 44% } }
</style>
