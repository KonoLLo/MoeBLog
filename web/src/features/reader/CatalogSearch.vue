<script setup lang="ts">
import type { Component } from 'vue'
import SearchBar from '@/components/SearchBar.vue'
import SelectMenu, { type SelectOption } from '@/components/SelectMenu.vue'

defineProps<{
  kind: string
  searchComponent?: Component
  options: (SelectOption & { browseOnly?: boolean })[]
  suggestions?: readonly { value: string; label: string; detail: string }[]
}>()
const query = defineModel<string>('query', { required: true })
const source = defineModel<string | number>('source', { required: true })
const emit = defineEmits<{ search: [] }>()
</script>

<template>
  <component :is="searchComponent || SearchBar" v-model="query"
    :placeholder="options.find(item => item.value === source)?.browseOnly ? '仅浏览，搜索其他普通源' : '搜索' + kind"
    :suggestions="suggestions" @submit="emit('search')">
    <SelectMenu v-if="options.length" v-model="source" :options="options" sr-label="搜索来源" />
  </component>
</template>
