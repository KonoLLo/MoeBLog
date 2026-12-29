<script setup lang="ts">
import { ArrowUpDown, ChevronDown, ChevronLeft, SlidersHorizontal } from 'lucide-vue-next'
import { usePanelFocus } from '@/composables/usePanelFocus'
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
const sheet = ref<HTMLElement | null>(null)
usePanelFocus(sheet)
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
    <div class="browse-tools" :class="{ 'with-search': slots.search }">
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
        <slot v-if="backLabel && !narrow" name="filters" :compact="false" />
      </header>
      <slot name="search" />
    </div>

    <div v-if="slots.pills && !backLabel" class="browse-pills" :class="{ 'category-closed': category }" :inert="!!(category && expanded)">
      <slot name="pills" :close="close" :in-sheet="false" />
    </div>
    <div v-if="category && expanded" ref="sheet" class="category-open catalog-sheet" role="dialog" aria-modal="true" aria-label="分类筛选">
      <div class="sheet-heading">
        <h3>分类筛选</h3>
        <button type="button" @click="close">完成</button>
      </div>
      <div class="sheet-content">
        <slot v-if="backLabel && narrow" name="filters" :compact="true" />
        <slot name="pills" :close="close" :in-sheet="true" />
      </div>
    </div>

    <div v-if="slots.filters && !backLabel" class="browse-filter">
      <span class="browse-filter-label">{{ filterLabel }}</span>
      <div class="browse-filter-row">
        <slot name="filters" :compact="false" />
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

.browse-tools { display: contents }
.browse-tools.with-search {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 20px;
}
.with-search .catalog-bar { flex: 1 1 510px; min-width: 0 }
.with-search :deep(.catalog-search) { flex: 1 1 360px }
@media (min-width: 1024px) {
  .with-search :deep(.catalog-search) { max-width: 490px }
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

.browse-filter-row :deep(.sel-btn) {
  height: 32px;
  padding-block: 5px;
  padding-inline: 12px 8px;
  border-color: transparent;
  border-radius: var(--radius-control);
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
  border-radius: var(--radius-control);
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
.browse .category-open.catalog-sheet {
  display: flex; flex-direction: column; gap: 0; overflow: hidden;
  padding: env(safe-area-inset-top) 0 0; box-shadow: var(--sh-3);
}
.sheet-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 7px 18px;
  border-bottom: 1px solid var(--line);
  font-size: 17px;
  font-weight: 700;
}
.sheet-content {
  padding: 16px 18px max(22px, env(safe-area-inset-bottom));
  display: flex; gap: 8px; flex-wrap: wrap; align-content: flex-start;
  overflow-y: auto; overscroll-behavior: contain;
}
.sheet-content :deep(.category-group) {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(94px, 1fr));
  gap: 8px; width: 100%; min-width: 0;
}
.sheet-content :deep(.category-group > span) {
  grid-column: 1 / -1; color: var(--dim); font-weight: 600; font-size: 13px;
}
.sheet-content :deep(.category-group:first-child > span) { padding-top: 0 }
.sheet-content :deep(.category-group:has(> span + button:last-child)) {
  grid-template-columns: minmax(68px, auto) 1fr;
}
.sheet-content :deep(.category-group:has(> span + button:last-child) > span) {
  grid-column: 1; width: auto; overflow-wrap: anywhere;
}
.sheet-content :deep(.source-filter) {
  width: 100%; justify-content: space-between; font-size: 14px; font-weight: 550;
}
.sheet-content :deep(.source-filter .inline-block) { flex: 1 }
.sheet-content :deep(.source-filter .sel-btn) { justify-content: space-between; width: 100%; border-radius: 12px }
.sheet-content :deep(.filter-options) {
  display: flex; flex: 1; gap: 3px; min-width: 0;
  border-radius: 13px; padding: 3px; background: var(--surface-2);
}
.sheet-content :deep(.filter-options button) {
  flex: 1; min-width: 0; height: var(--touch-target); color: var(--dim); border-radius: 10px;
  padding: 4px;
}
.sheet-content :deep(.filter-options button), .sheet-content :deep(.chip > span) {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.sheet-content :deep(.filter-options button[aria-pressed="true"]) {
  color: var(--primary-deep); font-weight: 650; background: var(--surface);
  box-shadow: var(--sh-1);
}
.sheet-heading button {
  min-width: var(--touch-target);
  min-height: var(--touch-target);
  color: var(--link);
  font-size: 15px;
  font-weight: 600;
}
.browse .catalog-sheet :deep(.chip) {
  height: var(--touch-target);
  min-width: 0;
  max-width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: var(--radius-control);
  justify-content: center;
  line-height: 1.35;
  font-size: 14px;
  white-space: nowrap;
}
.browse .catalog-sheet :deep(.chip.on) {
  color: var(--primary-deep); background: var(--primary-soft); font-weight: 650;
  box-shadow: inset 0 0 0 1px var(--primary-line);
}
.browse .catalog-sheet :deep(.chip.on)::before {
  content: ''; flex: none; width: 6px; height: 11px; margin: -2px 3px 0 0;
  border: solid currentColor; border-width: 0 2px 2px 0; transform: rotate(45deg);
}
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
  .sheet-content :deep(.category-group) { grid-template-columns: repeat(auto-fill, minmax(90px, 1fr)) }
  .browse .catalog-sheet :deep(.chip) { padding-inline: 6px }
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
  .browse .category-open.catalog-sheet { padding: 0; max-height: 80dvh; border-radius: 24px 24px 0 0 }
  .sheet-content { padding-inline: 16px }
  .browse-filter { padding-top: 8px; }
  .browse-filter-row { gap: 6px; min-width: 0; }
  .browse :deep(.inline-block), .browse :deep(.chip) { max-width: 100%; }
  .browse :deep(.sel-btn) { max-width: 100%; min-height: 38px; }
}
</style>
