<script setup lang="ts" generic="T, K extends string | number">
import { computed } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import SelectMenu from '@/components/SelectMenu.vue'

const props = defineProps<{
  title: string
  current: K
  versions: readonly T[]
  source: (item: T) => K
  sourceName: (key: K) => string
}>()
const emit = defineEmits<{ pick: [item: T] }>()
const options = computed(() => props.versions.map(item => {
  const value = props.source(item)
  const label = props.sourceName(value) || (typeof value === 'number' ? '书源 ' + (value + 1) : String(value))
  return { value, label, item }
}))
function pick(value: string | number) {
  const option = options.value.find(o => o.value === value)
  if (option) emit('pick', option.item)
}
</script>

<template>
  <div class="relative min-w-0">
    <slot />
    <div v-if="versions.length > 1" class="result-sources">
      <SelectMenu :model-value="current" :options="options" :sr-label="title + '，选择书源打开'" @update:model-value="pick">
        <template #trigger="{ label }">
          <span class="truncate">{{ label }}</span>
          <span class="shrink-0">{{ versions.length }} 源</span>
          <ChevronDown :size="14" class="shrink-0" aria-hidden="true" />
        </template>
      </SelectMenu>
    </div>
  </div>
</template>

<style scoped>
.result-sources {
  position: absolute;
  top: 6px;
  right: 6px;
  max-width: calc(100% - 12px);
}
.result-sources :deep(.inline-block) { max-width: 100% }
.result-sources :deep(.sel-btn) {
  min-height: 30px;
  padding: 3px 7px;
  gap: 4px;
  font-size: 12px;
  font-weight: 650;
  background: var(--primary);
  color: var(--on-primary);
  border-radius: var(--r-xs);
}
@media (pointer: coarse), (max-width: 639px) {
  .result-sources :deep(.sel-btn) { min-height: var(--touch-target) }
}
</style>
