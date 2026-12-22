<script setup lang="ts">
defineProps<{ modelValue: boolean; aggregateOnly?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()
</script>
<template>
  <label class="flex items-center gap-2 text-[13px] text-dim">
    <input type="checkbox" :checked="modelValue" @change="emit('update:modelValue', ($event.target as HTMLInputElement).checked)" />
    {{ aggregateOnly ? '聚合搜索时包含特殊源' : '包含特殊源（全部源搜索）；也可直接选择特殊源' }}
  </label>
</template>
