<script setup lang="ts">
import { useSlots } from 'vue'

/**
 * 「分类 / 筛选」面板：分类页签 + 筛选下拉的公共外壳。
 * 视频、小说、漫画的浏览页共用，内容各自通过插槽填，避免三处样式走样。
 */
withDefaults(defineProps<{ title?: string; filterLabel?: string }>(), {
  title: '分类',
  filterLabel: '筛选',
})

const slots = useSlots()
</script>

<template>
  <section class="browse card">
    <h2 class="browse-title">{{ title }}</h2>

    <div v-if="slots.pills" class="browse-pills">
      <slot name="pills" />
    </div>

    <div v-if="slots.filters" class="browse-filter">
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
</style>
