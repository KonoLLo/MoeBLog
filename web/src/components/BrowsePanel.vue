<script setup lang="ts">
import { ChevronDown, SlidersHorizontal, X } from 'lucide-vue-next'
import { ref, useSlots, watch, onMounted, onUnmounted } from 'vue'

/**
 * 「分类 / 筛选」面板：分类页签 + 筛选下拉的公共外壳。
 * 视频、小说、漫画的浏览页共用，内容各自通过插槽填，避免三处样式走样。
 */
const props = withDefaults(defineProps<{ title?: string; filterLabel?: string; category?: string; categoryKey?: unknown }>(), {
  title: '分类',
  filterLabel: '筛选',
})

const slots = useSlots()
const expanded = ref(false)
function dismiss(e:KeyboardEvent) {if(e.key==='Escape' && !document.querySelector('.sel-list'))expanded.value=false}
onMounted(()=>window.addEventListener('keydown',dismiss))
onUnmounted(()=>window.removeEventListener('keydown',dismiss))
watch(() => props.categoryKey ?? props.category, () => { expanded.value = false })
</script>

<template>
  <section class="browse card" :class="{compactFilters:category}">
    <button v-if="category && expanded" type="button" class="shade" aria-label="关闭筛选" @click="expanded=false"></button>
    <header class="browse-heading" :class="{ 'catalog-bar': slots.back }">
      <div class="browse-context">
        <slot name="back" />
        <h2 v-if="!slots.back || title!==category" class="browse-title" :title="title">{{ title }}</h2>
        <button v-if="category" type="button" class="category-toggle" :aria-expanded="expanded"
          :aria-label="'筛选 · '+category" @click="expanded = !expanded">
          <SlidersHorizontal v-if="slots.back" :size="15" class="shrink-0" />
          <span>{{slots.back ? category : '筛选 · '+category}}</span>
          <ChevronDown class="size-4 shrink-0" :class="{ 'rotate-180': expanded }" />
        </button>
        <slot name="count" />
      </div>
      <slot v-if="slots.back" name="filters" />
    </header>

    <div v-if="slots.pills && !slots.back" class="browse-pills" :class="{ 'category-closed': category }" :inert="!!(category && expanded)">
      <slot name="pills" />
    </div>
    <div v-if="category && expanded" class="browse-pills category-open" role="dialog" aria-label="分类筛选">
      <button type="button" class="done" @click="expanded=false">收起筛选 <X :size="16"/></button>
      <slot name="pills" />
    </div>

    <div v-if="slots.filters && !slots.back" class="browse-filter">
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
.browse-context { display:contents }
.browse .browse-heading.catalog-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  font-size: 13px;
}
.catalog-bar .browse-title {
  margin-inline: 4px;
  max-width: min(30%, 18rem);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.browse .catalog-bar .category-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  padding: 6px 12px;
  background: var(--primary-soft);
  color: var(--primary-deep);
  border-radius: 11px;
  font-size: 13px;
  font-weight: 600;
}
.catalog-bar .category-toggle span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.catalog-bar :deep(.sel-btn) { padding: 5px 10px; font-size: 13px; border-radius: 11px }
.browse .catalog-bar :deep(:is(.btn,.sel-btn,.category-toggle)) { min-height:var(--touch-target) }
.catalog-bar > :deep(div) { min-width:0; max-width:100% }
.catalog-bar :deep(.inline-block) { min-width:0; max-width:100% }
.catalog-bar :deep(.catalog-count) { order:1; margin-left:auto; color:var(--dim); white-space:nowrap }
@media (max-width: 639px) {
  .browse .browse-heading.catalog-bar { gap:6px 4px }
  .catalog-bar .browse-context { display:flex; width:100%; align-items:center; gap:5px }
  .catalog-bar .browse-title { margin:0; flex-shrink:2 }
  .catalog-bar :deep(.browse-bar) { flex:none }
  .catalog-bar :deep(.sel-btn) { padding-inline:6px; gap:3px }
  .browse .catalog-bar .category-toggle { padding-inline:6px; gap:4px }
  .catalog-bar :deep(.browse-bar .btn) { padding-inline:8px }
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
@media (max-width: 375px) {
  .catalog-bar :deep(.browse-bar .btn) { width:44px; gap:0; font-size:0 }
  .catalog-bar .category-toggle > svg:first-child { display:none }
}
</style>
