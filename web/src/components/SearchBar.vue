<script setup lang="ts">
import { computed } from 'vue'
import { Loader2, Search } from 'lucide-vue-next'

const props = withDefaults(
  defineProps<{
    modelValue: string
    placeholder?: string
    busy?: boolean
    disabled?: boolean
  }>(),
  { placeholder: '搜索…', busy: false, disabled: false },
)

const emit = defineEmits<{ 'update:modelValue': [value: string]; submit: [] }>()

const blocked = computed(() => props.busy || props.disabled || !props.modelValue.trim())

function onInput(event: Event) {
  emit('update:modelValue', (event.target as HTMLInputElement).value)
}

function onSubmit() {
  if (!blocked.value) emit('submit')
}
</script>

<template>
  <form class="searchbar" @submit.prevent="onSubmit">
    <div class="searchbar__field">
      <Search class="searchbar__icon" />
      <input
        class="inp searchbar__input"
        :value="modelValue"
        :placeholder="placeholder"
        :aria-label="placeholder"
        type="search"
        enterkeyhint="search"
        maxlength="40"
        @input="onInput"
      />
    </div>
    <slot />
    <button class="btn" type="submit" :disabled="blocked">
      <Loader2 v-if="busy" class="size-4 animate-spin" />
      <Search v-else class="size-4" />
      搜索
    </button>
  </form>
</template>

<style scoped>
.searchbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.searchbar__field {
  position: relative;
  flex: 1 1 220px;
  min-width: 0;
}

.searchbar__icon {
  position: absolute;
  left: 12px;
  top: 50%;
  width: 16px;
  height: 16px;
  margin-top: -8px;
  color: var(--color-text-subtle);
  pointer-events: none;
}

.searchbar__input {
  padding-left: 36px;
}
@media (max-width: 639px) {
  .searchbar { display: grid; grid-template-columns: minmax(0,1fr) auto; }
  .searchbar__input { font-size: 16px; height: 44px; }
  .searchbar > button { grid-column: 2; grid-row: 1; min-height: 44px; padding-inline: 14px; }
  .searchbar > button :deep(svg:not(.animate-spin)) { display: none; }
  .searchbar :deep(.inline-block) { grid-column: 1 / -1; min-width: 0; }
  .searchbar :deep(.sel-btn) { width: 100%; min-height: var(--touch-target); }
}
</style>
