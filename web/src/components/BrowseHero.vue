<script setup lang="ts">
withDefaults(defineProps<{ title: string; description?: string }>(), { description: '' })
</script>

<template>
  <section class="browse-hero card">
    <div>
      <h1 class="browse-hero__title">{{ title }}</h1>
      <p v-if="description" class="browse-hero__desc">{{ description }}</p>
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
  font-size: 19px;
  font-weight: 800;
  letter-spacing: -0.01em;
}

.browse-hero__desc {
  margin-top: 4px;
  font-size: 13.5px;
  color: var(--color-text-muted);
}

@media (min-width: 640px) {
  .browse-hero {
    padding: 20px 24px;
  }
  .browse-hero__title {
    font-size: 21px;
  }
}
</style>
