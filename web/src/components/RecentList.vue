<script setup lang="ts">
import type { Component } from 'vue'
import { BookOpen } from 'lucide-vue-next'

interface RecentEntry {
  title: string
  sub?: string
  meta?: string
  progress?: number
}

withDefaults(defineProps<{ title: string; items: RecentEntry[]; icon?: Component }>(), {
  icon: undefined,
})

const emit = defineEmits<{ select: [index: number] }>()

function pct(value: number) {
  return Math.max(0, Math.min(100, value))
}
</script>

<template>
  <section v-if="items.length" class="recent card">
    <div class="recent__head">
      <h2 class="h-sec">{{ title }}</h2>
      <slot name="action" />
    </div>

    <div class="recent__grid">
      <button
        v-for="(it, i) in items"
        :key="i"
        type="button"
        class="recent__item"
        @click="emit('select', i)"
      >
        <span class="recent__icon">
          <component :is="icon || BookOpen" class="size-4" />
        </span>
        <span class="recent__body">
          <b class="recent__title">{{ it.title }}</b>
          <span v-if="it.sub" class="recent__sub">{{ it.sub }}</span>
          <span v-if="typeof it.progress === 'number'" class="recent__meter">
            <i :style="{ width: pct(it.progress) + '%' }"></i>
          </span>
        </span>
        <span v-if="it.meta" class="recent__meta">{{ it.meta }}</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.recent {
  padding: 18px 20px;
}

.recent__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.recent__grid {
  display: grid;
  grid-template-columns: repeat(1, minmax(0, 1fr));
  gap: 12px;
}

.recent__item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-panel);
  background: var(--color-surface);
  text-align: left;
  transition: border-color var(--dur-fast) var(--ease-out);
}
.recent__item:hover {
  border-color: var(--primary-line);
}

.recent__icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: var(--radius-control);
  background: var(--color-primary-soft);
  color: var(--color-primary);
}

.recent__body {
  min-width: 0;
  flex: 1;
}

.recent__title {
  display: block;
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent__sub {
  display: block;
  margin-top: 2px;
  font-size: 12.5px;
  color: var(--color-text-subtle);
}

.recent__meta {
  flex: none;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--color-text-muted);
}

.recent__meter {
  display: block;
  margin-top: 8px;
  height: 4px;
  overflow: hidden;
  border-radius: 99px;
  background: var(--color-border);
}
.recent__meter i {
  display: block;
  height: 100%;
  border-radius: 99px;
  background: var(--color-primary);
}

@media (min-width: 640px) {
  .recent__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 1024px) {
  .recent {
    padding: 20px 24px;
  }
  .recent__grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
</style>
