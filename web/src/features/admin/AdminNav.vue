<script setup lang="ts">
import { Check, LayoutGrid } from 'lucide-vue-next'
import type { Component } from 'vue'

defineProps<{
  menu: { group: string; icon: Component; items: { id: string }[] }[]
  current: string
  collapsed?: boolean
}>()
const emit = defineEmits<{ select: [id: string] }>()
</script>

<template>
  <nav class="adm-nav" :class="{ collapsed }" aria-label="后台导航">
    <button type="button" class="adm-key" :aria-current="current === '工作台' ? 'page' : undefined"
      aria-label="工作台" title="工作台" @click="emit('select', 'desk')">
      <LayoutGrid /><span v-if="!collapsed">工作台</span>
      <Check v-if="current === '工作台'" class="adm-mark" />
    </button>
    <button v-for="g in menu" :key="g.group" type="button" class="adm-key"
      :aria-current="current === g.group ? 'page' : undefined" :title="g.group" :aria-label="g.group"
      @click="emit('select', g.items[0].id)">
      <component :is="g.icon" /><span v-if="!collapsed">{{ g.group }}</span>
      <Check v-if="current === g.group" class="adm-mark" />
    </button>
  </nav>
</template>

<style scoped>
.adm-nav { display: grid; gap: 4px; padding: 4px 0 }
.adm-key {
  position: relative;
  isolation: isolate;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  min-height: 48px;
  border-radius: 12px;
  font-size: var(--type-callout);
  font-weight: 500;
}
.adm-key svg { width: 20px; height: 20px; stroke-width: 1.8 }
.adm-key[aria-current] { font-weight: 650; color: var(--primary-deep) }
.adm-key[aria-current]::before {
  content: ''; position: absolute; inset: 2px 0; z-index: -1;
  background: var(--mint-wash); border-radius: 12px 9px 13px 10px; transform: rotate(-.6deg);
}
.collapsed .adm-key { justify-content: center; padding-inline: 0 }
.adm-key .adm-mark { margin-left: auto; width: 16px }
@media (min-width: 960px) { .adm-mark { display: none } }
@media (hover:hover) {
  .adm-key:not([aria-current]):hover {
    background: color-mix(in srgb, var(--mint-wash) 52%, transparent);
    color: var(--primary-deep);
  }
}
</style>
