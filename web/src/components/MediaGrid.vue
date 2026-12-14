<script setup lang="ts">
withDefaults(
  defineProps<{
    loading?: boolean
    skeleton?: number
    empty?: string
    error?: string
    stagger?: boolean
  }>(),
  { loading: false, skeleton: 12, empty: '', error: '', stagger: true },
)
</script>

<template>
  <div v-if="loading" class="media-grid" aria-busy="true">
    <div v-for="i in skeleton" :key="i" class="skel media-skel"></div>
  </div>
  <div v-else-if="error" class="empty">{{ error }}</div>
  <div v-else-if="empty" class="empty">{{ empty }}</div>
  <div v-else class="media-grid" :class="{ stagger }">
    <slot />
  </div>
</template>

<style scoped>
.media-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 16px;
  row-gap: 16px;
}

.media-skel {
  aspect-ratio: 2 / 3;
}

@media (min-width: 640px) {
  .media-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    row-gap: 24px;
  }
}

@media (min-width: 1024px) {
  .media-grid {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}
</style>
