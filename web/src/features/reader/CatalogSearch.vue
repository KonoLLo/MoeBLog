<script setup lang="ts">
import { nextTick, ref, watch, type Component } from 'vue'
import SearchBar from '@/components/SearchBar.vue'
import SelectMenu, { type SelectOption } from '@/components/SelectMenu.vue'

const props = defineProps<{
  kind: string
  deferSource?: boolean
  searchComponent?: Component
  options: (SelectOption & { browseOnly?: boolean })[]
  suggestions?: readonly { value: string; label: string; detail: string }[]
}>()
const query = defineModel<string>('query', { required: true })
const source = defineModel<string | number>('source', { required: true })
const emit = defineEmits<{ search: [] }>()
// 切换全局来源会清空当前分类并取消搜索。提交时再切换，等来源监听器处理完再搜索。
const selected = ref(source.value)
watch([source, () => props.deferSource], () => { selected.value = source.value })
function pick(value: string | number) {
  selected.value = value
  if (!props.deferSource) source.value = value
}
async function submit() {
  if (source.value !== selected.value) {
    source.value = selected.value
    await nextTick()
  }
  emit('search')
}
</script>

<template>
  <component :is="searchComponent || SearchBar" v-model="query"
    :placeholder="options.find(item => item.value === selected)?.browseOnly ? '仅浏览，搜索其他普通源' : '搜索' + kind"
    :suggestions="selected === source ? suggestions : undefined" @submit="submit">
    <SelectMenu v-if="options.length" :model-value="selected" :options="options" sr-label="搜索来源" @update:model-value="pick" />
  </component>
</template>
