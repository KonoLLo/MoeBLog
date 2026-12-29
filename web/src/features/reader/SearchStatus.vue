<script setup lang="ts">
import { ChevronDown } from 'lucide-vue-next'
import { ref, watch } from 'vue'
import type { SearchProgress } from './useSearchPages'

const props = defineProps<{
  searching: boolean
  progress: SearchProgress | null
  issues: string[]
  notice: string
  count: number
  unit: string
}>()
defineEmits<{ retry: [] }>()
const expanded = ref(false)
watch(() => props.issues.length, count => { if (!count) expanded.value = false })
watch(() => props.searching, busy => {
  if (!busy && !props.count && props.issues.length) expanded.value = true
})
</script>

<template>
  <div class="search-status">
    <span class="counts" role="status" aria-atomic="true">
      <template v-if="searching">
        {{ progress?.retry ? '重试中' : '搜索中' }}
        <template v-if="progress">
          <template v-if="progress.round > 1">第 {{ progress.round }} 批</template>
          {{ progress.completed }}/{{ progress.total }} 源
        </template>
        ·
      </template>
      <span>本页 {{ count }} {{ unit }}</span>
      <span v-if="issues.length" class="sr-only"> · {{ issues.length }} 源失败</span>
    </span>
    <template v-if="issues.length">
      <button type="button" class="failure-toggle" :aria-expanded="expanded" @click="expanded = !expanded">
        {{ issues.length }} 源失败 <ChevronDown :size="14" :class="{ 'rotate-180': expanded }" />
      </button>
      <button type="button" class="btn btn-soft btn-sm" :disabled="searching" @click="$emit('retry')">仅重试失败源</button>
    </template>
  </div>
  <ul v-if="issues.length && expanded">
    <li v-for="(issue, i) in issues" :key="i">{{ issue }}</li>
  </ul>
  <p v-if="notice" role="status" class="text-sm text-dim">{{ notice }}</p>
</template>

<style scoped>
.search-status {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: var(--touch-target);
  font-size: 13px;
  color: var(--dim);
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}
.counts { min-width: 0; line-height: 1.4 }
.counts > span { white-space: nowrap }
.search-status button { flex: none; min-height: var(--touch-target) }
.failure-toggle { display: inline-flex; align-items: center; color: var(--link); gap: 3px }
ul { display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 13px; overflow-wrap: anywhere; color: var(--dim) }
@media (max-width: 420px) {
  .search-status { gap: 5px; font-size: 12px }
  .search-status .btn { padding-inline: 7px; font-size: 12px }
}
</style>
