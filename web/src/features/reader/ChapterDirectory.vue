<script setup lang="ts">
import { ArrowUpDown, Search } from 'lucide-vue-next'

defineProps<{ shownChapterCount: number }>()
const tocQuery = defineModel<string>('query', { required: true })
const tocDesc = defineModel<boolean>('descending', { required: true })
</script>

<template>
  <div class="chapter-directory">
    <div class="toc-tools">
      <div class="toc-heading">
        <h2 class="h-sec">目录</h2>
        <button class="btn btn-ghost btn-sm" :aria-pressed="tocDesc" @click="tocDesc = !tocDesc">
          <ArrowUpDown class="size-3.5" />{{ tocDesc ? '倒序' : '正序' }}
        </button>
      </div>
      <div class="toc-search relative">
        <Search class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
        <input v-model="tocQuery" type="search" class="inp !pl-9" placeholder="搜索章名或章号"
          aria-label="搜索章名或章号" enterkeyhint="search" @keydown.enter="($event.target as HTMLInputElement).blur()" />
      </div>
      <div v-if="tocQuery.trim()" class="toc-range">
        <span role="status" class="text-[12.5px] text-faint">
          找到 {{ shownChapterCount }} 章
        </span>
        <button class="text-sm text-primary-deep" @click="tocQuery = ''">清空</button>
      </div>
    </div>
    <slot />
  </div>
</template>

<style scoped>
.toc-tools, .toc-range, .toc-heading { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.toc-tools { margin-bottom: 14px; }
.toc-search { min-width: 0; flex: 1 1 220px; }
.toc-search input { width: 100%; height: 44px; font-size: 16px; }
.toc-range > button, .toc-heading button { min-height: 44px; }
:deep(.toc-list) {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px;
}
:deep(.toc-list button) {
  padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--r-s);
  font-size: 13.5px; font-weight: 500; text-align: left;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  transition: color .15s, background-color .15s, border-color .15s;
}
:deep(.toc-list button[aria-current]), :deep(.toc-list button:enabled:hover) {
  color: var(--primary-deep); background: var(--primary-soft);
}
:deep(.toc-list button:enabled:hover) { border-color: var(--primary-line) }
@media (max-width: 1023px) {
  :deep(.toc-list) { grid-template-columns: repeat(2, minmax(0, 1fr)) }
}
@media (max-width: 639px) {
  .toc-tools { display: grid; grid-template-columns: minmax(0,1fr); margin-bottom: 6px; }
  .toc-heading { gap: 6px; flex-wrap: nowrap; }
  .toc-heading h2 { flex-shrink: 0; margin-right: auto; }
  .toc-heading > button { flex-shrink: 0; padding-inline: 9px; }
  .toc-range { justify-content: space-between; gap: 6px; }
  :deep(.toc-list) { grid-template-columns: minmax(0, 1fr); gap: 0; }
  :deep(.toc-list button) {
    min-height: 48px; padding-inline: 4px; white-space: normal; overflow-wrap: anywhere;
    border: 0; border-bottom: 1px solid var(--line); border-radius: 0; font-size: 14px;
  }
  :deep(.toc-list button[aria-current]) { padding-inline: 10px; border-radius: 10px; }
}
</style>
