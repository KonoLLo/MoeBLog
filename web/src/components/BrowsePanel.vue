<script setup lang="ts">
import { ArrowUpDown, ChevronDown, ChevronLeft, SlidersHorizontal, X } from 'lucide-vue-next'
import { ref, useSlots, watch, onMounted, onUnmounted } from 'vue'
import SelectMenu, { type SelectOption } from './SelectMenu.vue'

/**
 * 「分类 / 筛选」面板：分类页签 + 筛选下拉的公共外壳。
 * 视频、小说、漫画的浏览页共用，内容各自通过插槽填，避免三处样式走样。
 */
const props = withDefaults(defineProps<{
  title?: string
  filterLabel?: string
  category?: string
  categoryKey?: unknown
  backLabel?: string
  count?: string
  sortOptions?: SelectOption[]
}>(), {
  title: '分类',
  filterLabel: '筛选',
})

defineEmits<{ back: [] }>()
const sort = defineModel<'default' | 'name'>('sort')
const slots = useSlots()
const expanded = ref(false)
const compact = window.matchMedia('(max-width: 767px)')
const narrow = ref(compact.matches)
function syncWidth() { narrow.value = compact.matches }
function close() { expanded.value = false }
function dismiss(e: KeyboardEvent) {
  // 先判断下拉是否展开，避免把正在退场的选项列表当成打开的菜单。
  if (expanded.value && e.key === 'Escape' && !document.querySelector('.sel-btn[aria-expanded="true"]')) close()
}
onMounted(() => {
  window.addEventListener('keydown', dismiss, true)
  compact.addEventListener('change', syncWidth)
})
onUnmounted(() => {
  window.removeEventListener('keydown', dismiss, true)
  compact.removeEventListener('change', syncWidth)
})
watch(() => props.categoryKey ?? props.category, close)
</script>

<template>
  <section class="browse card" :class="{compactFilters:category}">
    <button v-if="category && expanded" type="button" class="shade" aria-label="关闭筛选" @click="expanded=false"></button>
    <header class="browse-heading" :class="{ 'catalog-bar': backLabel }">
      <button v-if="backLabel" type="button" class="catalog-back" :aria-label="backLabel" :title="backLabel" @click="$emit('back')">
        <ChevronLeft :size="22" />
      </button>
      <div v-if="backLabel" class="catalog-source">
        <h2 class="browse-title" :title="title">{{ title }}</h2>
        <span class="catalog-count">{{ count }}</span>
      </div>
      <h2 v-else class="browse-title" :title="title">{{ title }}</h2>
      <button v-if="category" type="button" class="category-toggle" :aria-expanded="expanded"
        :aria-label="'筛选 · '+category" :title="category" @click="expanded = !expanded">
        <SlidersHorizontal v-if="backLabel" :size="16" class="shrink-0" />
        <span>{{ backLabel ? category : '筛选 · '+category }}</span>
        <ChevronDown class="size-4 shrink-0" :class="{ 'rotate-180': expanded }" />
      </button>
      <div v-if="sortOptions && sort" class="catalog-sort" :class="{ active: sort !== 'default' }">
        <SelectMenu :model-value="sort" :options="sortOptions" sr-label="排序"
          @update:model-value="sort = $event === 'name' ? 'name' : 'default'">
          <template #trigger="{ label }">
            <ArrowUpDown :size="18" />
            <span :class="{ 'sr-only': narrow }">{{ label }}</span>
          </template>
        </SelectMenu>
      </div>
      <slot v-if="backLabel && !narrow" name="filters" />
    </header>

    <div v-if="slots.pills && !backLabel" class="browse-pills" :class="{ 'category-closed': category }" :inert="!!(category && expanded)">
      <slot name="pills" :close="close" />
    </div>
    <div v-if="category && expanded" class="browse-pills category-open" :class="{ 'catalog-sheet': backLabel }" role="dialog" aria-label="分类筛选">
      <div v-if="backLabel" class="sheet-heading">
        <h3>分类筛选</h3>
        <button type="button" @click="close">完成</button>
      </div>
      <button v-else type="button" class="done" @click="close">收起筛选 <X :size="16"/></button>
      <slot v-if="backLabel && narrow" name="filters" />
      <slot name="pills" :close="close" />
    </div>

    <div v-if="slots.filters && !backLabel" class="browse-filter">
      <span class="browse-filter-label">{{ filterLabel }}</span>
      <div class="browse-filter-row">
        <slot name="filters" />
      </div>
    </div>

    <slot />
  </section>
</template>

<style scoped>
.browse {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px 20px;
}

.browse-title {
  font-size: 14px;
  font-weight: 800;
  color: var(--color-text);
  min-width: 0;
  overflow-wrap: anywhere;
}

.browse-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.browse-filter {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding-top: 14px;
  border-top: 1px solid var(--color-border);
}

.browse-filter-label {
  flex: none;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--color-text-subtle);
}

.browse-filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

/* 筛选行里的下拉收成胶囊高度，和页签按钮同一视觉重量 */
.browse-filter-row :deep(.sel-btn) {
  height: 32px;
  padding-block: 5px;
  padding-inline: 12px 8px;
  border-color: transparent;
  border-radius: 999px;
  background: var(--color-surface-muted);
  font-size: 13px;
}
.category-toggle { display: none; }
.browse .browse-heading.catalog-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.catalog-source {
  flex: 1 1 6rem;
  min-width: 0;
  line-height: 1.3;
}
.catalog-source .browse-title, .catalog-bar .category-toggle span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.catalog-source .browse-title { font-size: 16px; font-weight: 700; max-width: none }
.catalog-count { display: block; font-size: 12px; color: var(--color-text-subtle); margin-top: 2px }
.catalog-back, .browse .catalog-bar .category-toggle, .browse .catalog-bar :deep(.sel-btn),
.browse .catalog-sheet :deep(.sel-btn) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--touch-target);
  border: 0;
  border-radius: var(--r-full);
  background: var(--color-surface-muted);
  color: var(--color-text-muted);
  gap: 6px;
  padding: 0 14px;
  font-size: 14px;
  font-weight: 600;
}
.catalog-back { flex: none; width: var(--touch-target); padding: 0 }
.browse .catalog-bar .category-toggle, .browse .catalog-sort.active :deep(.sel-btn) {
  background: var(--color-primary-soft);
  color: var(--color-primary-hover);
}
.browse .catalog-bar .category-toggle { min-width: 0; max-width: 45% }
.catalog-sort { flex: none; display: flex }
.browse .category-open.catalog-sheet { gap: 8px }
.sheet-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  font-size: 17px;
  font-weight: 700;
}
.sheet-heading button {
  min-width: var(--touch-target);
  min-height: var(--touch-target);
  color: var(--link);
  font-size: 15px;
  font-weight: 600;
}
.browse .catalog-sheet :deep(.chip) {
  min-height: var(--touch-target);
  height: auto;
  max-width: 100%;
  padding: 6px 14px;
  border: 0;
  border-radius: var(--r-full);
  font-size: 14px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.browse .catalog-sheet :deep(.category-group > span) { font-size: 13px; padding: 8px 0 0 }
.browse :deep(.source-filter), .browse :deep(.source-filter .inline-block) {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}
.browse :deep(.source-filter .sel-btn) { max-width: 100% }
@media (hover: hover) {
  .catalog-back:hover, .catalog-bar :deep(.sel-btn:hover), .browse .catalog-bar .category-toggle:hover {
    background: var(--primary-line);
    color: var(--color-primary-hover);
  }
}
@media (min-width: 768px) {
  .browse .browse-heading.catalog-bar { flex-wrap: wrap; justify-content: flex-start }
}
@media (max-width: 767px) {
  .browse .browse-heading.catalog-bar { gap: 8px }
  .browse .catalog-sort :deep(.sel-btn) { width: var(--touch-target); padding: 0 }
  .browse .catalog-bar .category-toggle { flex: none; max-width: 43%; padding-inline: 12px; gap: 5px }
}
@media (max-width: 359px) {
  .browse .browse-heading.catalog-bar { gap: 6px }
  .browse .catalog-bar .category-toggle { padding-inline: 6px; gap: 2px; font-size: 13px }
  .catalog-source .browse-title { font-size: 14px }
  .catalog-bar .category-toggle > svg:first-child { display: none }
}
@media (max-width: 639px) {
  .browse { padding: 12px; gap: 10px; }
  .browse-heading { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .browse-title { max-width: 52%; }
  .category-toggle {
    display: flex; align-items: center; gap: 4px; min-width: 0; min-height: 42px;
    padding-inline: 12px; border-radius: 12px; color: var(--primary);
    background: var(--color-surface-muted); font-size: 13px; font-weight: 600;
  }
  .category-toggle span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .category-closed, .browse-filter-label { display: none; }
  .category-open { max-height: 46dvh; overflow-y: auto; overscroll-behavior: contain; padding-bottom: 4px; }
  .category-open, .category-open :deep(.category-group) { gap: 6px; }
  .category-open :deep(.category-group > span) { width: 100%; padding-block: 6px 2px; }
  .category-open :deep(.chip) { min-height: 38px; height: auto; white-space: normal; overflow-wrap: anywhere; }
  .browse-filter { padding-top: 8px; }
  .browse-filter-row { gap: 6px; min-width: 0; }
  .browse :deep(.inline-block), .browse :deep(.chip) { max-width: 100%; }
  .browse :deep(.sel-btn) { max-width: 100%; min-height: 38px; }
}
</style>
