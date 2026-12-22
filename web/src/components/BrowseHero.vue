<script setup lang="ts">
import {Info} from 'lucide-vue-next'
import {ref} from 'vue'
const explain=ref(false)
withDefaults(defineProps<{ title: string; description?: string }>(), { description: '' })
</script>

<template>
  <section class="browse-hero card">
    <div>
      <h1 class="browse-hero__title">{{ title }}<button v-if="description" class="help" type="button" :aria-expanded="explain" aria-label="查看说明" @click="explain=!explain"><Info :size="16"/></button></h1>
      <p v-if="description && explain" class="browse-hero__desc">{{ description }}</p>
    </div>
    <slot name="form" />
    <slot name="meta" />
  </section>
</template>

<style scoped>
.browse-hero {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px 20px;
}

.browse-hero__title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  font-size: var(--type-large-title);
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: -0.025em;
}

.help {
  display: inline-grid;
  place-items: center;
  min-width: var(--touch-target);
  min-height: var(--touch-target);
  border-radius: var(--r-full);
  color: var(--color-text-muted);
}
.help:hover,
.help[aria-expanded='true'] {
  color: var(--primary);
  background: var(--primary-soft);
}
.browse-hero__desc {
  margin-top: 4px;
  font-size: var(--type-callout);
  overflow-wrap: anywhere;
  color: var(--color-text-muted);
}

@media (min-width: 640px) {
  .browse-hero {
    padding: 20px 24px;
  }

}
@media (max-width: 639px) {
  .browse-hero {
    display: grid;
    grid-template-columns: minmax(0,1fr) auto;
    gap: 10px;
    padding: 14px;
  }
  .browse-hero > :first-child, .browse-hero :deep(.searchbar), .browse-hero :deep(.source-list),
  .browse-hero :deep(.v-discover), .browse-hero > :deep(.mt-3) { grid-column: 1 / -1; min-width: 0; }
  .browse-hero :deep(.v-discover > span:not(.v-hint)) { display: none; }
  .browse-hero.baseline :deep(.source-actions) { display: contents; }
  .browse-hero.baseline:has(.source-actions > button) :deep(.searchbar) { display: contents; }
  .browse-hero.baseline:has(.source-actions > button) :deep(.searchbar__field) { grid-row: 2; grid-column: 1; }
  .browse-hero.baseline:has(.source-actions > button) :deep(.searchbar > button) { grid-row: 2; grid-column: 2; justify-content: center; }
  .browse-hero.baseline:has(.source-actions > button) :deep(.searchbar > .inline-block) { grid-column: 1; grid-row: 3; }
  .browse-hero.baseline:has(.source-actions > button) :deep(.source-actions > button) { grid-column: 2; grid-row: 3; }
  .browse-hero :deep(.source-list > button) { min-height: var(--touch-target); }
  .browse-hero :deep(.source-actions > button), .browse-hero :deep(.v-discover > button) { min-height: var(--touch-target); justify-content: center; }
  .browse-hero :deep(.source-list .chip) { white-space: normal; overflow-wrap: anywhere; }
}
@media (max-width: 359px) {
  .browse-hero { padding: 12px; gap: 8px; }
  .browse-hero :deep(.source-actions > button) { padding-inline: 8px; }
  .browse-hero :deep(.source-actions > button svg) { display: none; }
}
</style>
