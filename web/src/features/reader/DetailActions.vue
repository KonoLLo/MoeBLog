<script setup lang="ts">
import { ArrowLeft, Bookmark, Check } from 'lucide-vue-next'

defineProps<{ origin: string; unit: '书架' | '收藏'; saved: boolean; ready: boolean }>()
defineEmits<{ back: []; toggle: [] }>()
const origins: Record<string,string> = { home:'首页', results:'搜索结果', browse:'分类', section:'列表', detail:'上一部', history:'阅读历史', shelf:'书架', listened:'收听历史' }
</script>

<template>
  <div class="detail-actions">
    <button type="button" class="back" @click="$emit('back')">
      <ArrowLeft class="size-4" />返回{{ origins[origin] || '' }}
    </button>
    <button v-if="ready" type="button" class="save" :aria-pressed="saved"
      :aria-label="saved ? (unit === '书架' ? '移出书架' : '取消收藏') : '加入' + unit" @click="$emit('toggle')">
      <Check v-if="saved" class="size-4" /><Bookmark v-else class="size-4" />
      {{ saved ? (unit === '书架' ? '已加入书架' : '已收藏') : '加入' + unit }}
    </button>
  </div>
</template>

<style scoped>
.detail-actions, button { display: flex; align-items: center; }
.detail-actions { justify-content: space-between; gap: 6px; }
button {
  min-height: 44px;
  padding: 0 12px;
  gap: 6px;
  border-radius: 14px;
  font-size: 14px;
  font-weight: 600;
  background: var(--surface);
  border: 1px solid var(--line);
  color: var(--dim);
}
.save { color: var(--primary-deep); }
.save[aria-pressed=true] { border-color: var(--primary-line); background: var(--primary-soft); }
button:active { transform: scale(.97); }
@media (max-width: 359px) {
  button { font-size: 13px; padding-inline: 8px; gap: 4px; }
}
</style>
