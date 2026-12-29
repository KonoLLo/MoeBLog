<script setup lang="ts">
import { computed, ref } from 'vue'
import { History, X } from 'lucide-vue-next'
import SearchBar from '@/components/SearchBar.vue'
import { suggestKeywords } from './videoKeywords'

const props = defineProps<{ keywords: string[]; busy: boolean }>()
const emit = defineEmits<{ submit: []; remove: [word: string] }>()
const query = defineModel<string>({ required: true })
const open = ref(false)
const words = computed(() => suggestKeywords(props.keywords, query.value))

function submit(word?: string) {
  if (word) query.value = word
  open.value = false
  emit('submit')
}
function blur(e: FocusEvent) {
  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) open.value = false
}
</script>

<template>
  <SearchBar v-model="query" placeholder="搜索片名…" :busy="busy"
    @focusin="open = true" @focusout="blur" @input="open = true" @keydown.esc="open = false" @submit="submit()">
    <div v-if="open && words.length" class="v-suggestions" role="group" aria-label="最近搜索" @mousedown.prevent>
      <div v-for="word in words" :key="word" class="v-word">
        <button type="button" @click="submit(word)"><History class="size-3.5 shrink-0" /><span class="truncate">{{ word }}</span></button>
        <button type="button" :aria-label="'删除搜索记录 ' + word" @click="emit('remove', word)"><X class="size-3.5" /></button>
      </div>
    </div>
  </SearchBar>
</template>

<style scoped>
.v-suggestions {
  order: 2; flex: 1 0 100%; grid-column: 1/-1; display: flex; gap: 6px;
  overflow-x: auto; min-width: 0; padding-block: 2px;
}
.v-word { display: flex; align-items: center; background: var(--color-surface-muted); border-radius: var(--radius-control); }
.v-word button { display: flex; align-items: center; gap: 6px; padding: 8px; font-size: 13px; color: var(--color-text-muted); }
.v-word span { max-width: 12em; }
.v-word button:hover { color: var(--primary); }
@media(max-width:639px) { .v-word button { min-height: 40px; padding-inline: 11px; } }
</style>
