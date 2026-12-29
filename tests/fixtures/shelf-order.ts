// 让阅读库、书架和测试使用同一个 Vue 实例。
export { createRenderer, nextTick, ref } from 'vue'
export { useBookLibrary } from '@/features/book/useBookLibrary'
export { useComicLibrary } from '@/features/comic/useComicLibrary'
export { compareShelfRows, itemKey, useShelfUpdates } from '@/features/reader/shelfUpdates'
