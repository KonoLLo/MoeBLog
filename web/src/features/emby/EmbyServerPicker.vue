<script setup lang="ts">
import type { EmbyServer } from '@shared/media/emby'

defineProps<{ servers: EmbyServer[]; selected: string }>()
defineEmits<{ change: [event: Event] }>()
</script>

<template>
  <select class="inp min-w-0" aria-label="切换影库" value="" @change="$emit('change', $event)">
    <option disabled value="">切换影库</option>
    <option v-for="entry in servers" :key="entry.id" :value="entry.id" :disabled="entry.id === selected">
      {{ entry.name }}
    </option>
  </select>
</template>
