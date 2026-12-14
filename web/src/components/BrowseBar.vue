<script setup lang="ts">
import { ArrowLeft } from 'lucide-vue-next'

withDefaults(defineProps<{ backLabel?: string }>(), { backLabel: '返回' })
defineEmits<{ back: [] }>()
</script>

<template>
  <div class="browse-bar">
    <button type="button" class="btn btn-ghost btn-sm" @click="$emit('back')">
      <ArrowLeft class="size-4" />{{ backLabel }}
    </button>
    <slot />
  </div>
</template>

<style scoped>
.browse-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.browse-bar :deep(.searchbar) {
  flex: 1 1 280px;
}
</style>
