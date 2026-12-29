<script setup lang="ts">
import { nextTick, ref } from 'vue'
import SearchBar from './SearchBar.vue'
import ComicTagSearchBar from './ComicTagSearchBar.vue'
import SelectMenu, { type SelectOption } from './SelectMenu.vue'

defineProps<{
  kind: '小说' | '漫画'
  options: SelectOption[]
  suggestions?: readonly { value: string; label: string; detail: string }[]
}>()
const query = defineModel<string>('query', { required: true })
const source = defineModel<string | number>('source', { required: true })
const emit = defineEmits<{ search: [] }>()
// 切换全局来源会清空当前分类并取消搜索。提交时再切换，等来源监听器处理完再搜索。
const selected = ref(source.value)
async function submit() {
  if (source.value !== selected.value) {
    source.value = selected.value
    await nextTick()
  }
  emit('search')
}
</script>

<template>
  <div class="catalog-search browse-hero card">
    <component :is="kind === '漫画' ? ComicTagSearchBar : SearchBar" v-model="query"
      :placeholder="'搜索' + kind" :suggestions="selected === source ? suggestions : undefined" @submit="submit">
      <SelectMenu v-if="options.length" v-model="selected" :options="options" sr-label="搜索来源" />
    </component>
  </div>
</template>
