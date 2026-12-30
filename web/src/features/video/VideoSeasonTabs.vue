<script setup lang="ts">
defineProps<{ options: { id: string; label: string }[]; active: string; title: string }>()
defineEmits<{ select: [id: string] }>()
</script>

<template>
  <div class="season-tabs" role="group" :aria-label="title + ' 选季'">
    <button v-for="part in options" :key="part.id" type="button" :aria-pressed="part.id === active"
      @click="$emit('select', part.id)">{{ part.label }}</button>
  </div>
</template>

<style scoped>
.season-tabs { display: flex; gap: 5px; overflow-x: auto; min-width: 0; scrollbar-width: thin; overscroll-behavior-x: contain }
button { flex: none; padding: 6px 12px; border-radius: var(--radius-control); font-size: 13px; white-space: nowrap;
  color: var(--dim); background: var(--surface-2); min-height: 34px }
button:hover, button[aria-pressed=true] { color: var(--primary-deep); background: var(--primary-soft) }
button[aria-pressed=true] { font-weight: 650; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary) 30%, transparent) }
</style>
