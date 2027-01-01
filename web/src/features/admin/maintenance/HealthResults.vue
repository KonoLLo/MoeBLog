<script setup lang="ts">
import { computed, ref } from 'vue'
import type { HealthItem } from '@shared/maintenance/health'

const props = defineProps<{ items: HealthItem[] }>()
const status = { ok: '正常', warn: '注意', error: '异常', skip: '跳过' }
const colors = { ok: 'text-ok', warn: 'text-warn', error: 'text-err', skip: 'text-dim' }
const issuesOnly = ref(true)
const issues = computed(() => props.items.filter(item => item.status === 'warn' || item.status === 'error'))
const skipped = computed(() => props.items.filter(item => item.status === 'skip').length)
</script>

<template>
  <div v-if="items.length" class="mt-3 text-sm">
    <div class="flex flex-wrap items-center justify-between gap-2 pb-2 text-dim">
      <span role="status">{{ items.length - issues.length - skipped }} 项正常 · {{ issues.length }} 项需关注 · {{ skipped }} 项跳过</span>
      <label v-if="issues.length" class="inline-flex items-center gap-1">
        <input v-model="issuesOnly" type="checkbox" /> 只看需关注项
      </label>
    </div>
    <ul class="max-h-[60vh] overflow-auto">
      <li v-for="item in issuesOnly && issues.length ? issues : items" :key="item.name"
        class="health-row">
        <div class="flex flex-wrap items-baseline gap-2">
          <strong>{{ item.name }}</strong>
          <span class="font-bold" :class="colors[item.status]">{{ status[item.status] }}</span>
          <span class="ml-auto text-xs text-dim tabular-nums">{{ item.ms }} ms</span>
        </div>
        <div>
          {{ item.reason }}
          <p v-if="item.advice" class="mt-1 text-dim">{{ item.advice }}</p>
        </div>
      </li>
    </ul>
  </div>
</template>
<style scoped>
.health-row { display: grid; grid-template-columns: minmax(180px, 26%) minmax(0, 1fr); gap: 16px; border-top: 1px solid var(--line); padding-block: 12px; overflow-wrap: anywhere }
@container (max-width: 620px) { .health-row { grid-template-columns: minmax(0, 1fr); gap: 4px } }
</style>
