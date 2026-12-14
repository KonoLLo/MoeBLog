<script setup lang="ts">
import { ChevronRight } from 'lucide-vue-next'

withDefaults(
  defineProps<{
    title?: string
    items: { name: string }[]
    limit?: number
    source?: string
  }>(),
  { title: '全部分类', limit: 16, source: '' },
)

defineEmits<{ pick: [index: number]; more: [] }>()
</script>

<template>
  <section v-if="items.length" class="cat-entry card">
    <div class="cat-entry__head">
      <div class="cat-entry__title">
        <h2 class="h-sec">{{ title }}</h2>
        <span v-if="source" class="chip">{{ source }}</span>
      </div>
      <button type="button" class="cat-entry__more" @click="$emit('more')">
        查看全部<ChevronRight class="size-4" />
      </button>
    </div>

    <div class="cat-entry__pills">
      <button
        v-for="(c, i) in items.slice(0, limit)"
        :key="i"
        type="button"
        class="chip"
        @click="$emit('pick', i)"
      >
        {{ c.name }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.cat-entry {
  padding: 18px 20px;
}

.cat-entry__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.cat-entry__title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.cat-entry__more {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 2px;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-muted);
  transition: color var(--dur-fast) var(--ease-out);
}
.cat-entry__more:hover {
  color: var(--color-primary);
}

.cat-entry__pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

@media (min-width: 1024px) {
  .cat-entry {
    padding: 20px 24px;
  }
}
</style>
