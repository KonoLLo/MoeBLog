<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    values: number[]
    /** 纵轴上限。不给就按数据最大值 */
    max?: number
    height?: number
  }>(),
  { max: undefined, height: 140 },
)

const W = 600

const range = computed(() => {
  const vals = props.values
  if (!vals.length) return { min: 0, span: 1 }
  const top = props.max ?? Math.max(...vals, 1)
  const bottom = Math.min(...vals, 0)
  return { min: bottom, span: top - bottom || 1 }
})

const line = computed(() => {
  const vals = props.values
  if (!vals.length) return ''
  const { min, span } = range.value
  return vals
    .map((v, i) => {
      const x = (i / Math.max(1, vals.length - 1)) * W
      const y = props.height - ((v - min) / span) * (props.height - 10) - 5
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
})

const area = computed(() => (line.value ? `0,${props.height} ${line.value} ${W},${props.height}` : ''))
</script>

<template>
  <svg
    v-if="line"
    :viewBox="`0 0 ${W} ${props.height}`"
    class="block w-full"
    preserveAspectRatio="none"
    :style="{ height: props.height + 'px' }"
    aria-hidden="true"
  >
    <polygon :points="area" class="fill-primary/15" />
    <polyline
      :points="line"
      fill="none"
      class="stroke-primary"
      stroke-width="2"
      stroke-linejoin="round"
      vector-effect="non-scaling-stroke"
    />
  </svg>
  <div v-else class="grid place-items-center text-[13px] text-faint" :style="{ height: props.height + 'px' }">
    还没有数据
  </div>
</template>
