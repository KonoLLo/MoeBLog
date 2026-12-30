<script setup lang="ts">
import { computed } from 'vue'
import { Film } from 'lucide-vue-next'
import type { EmbyItem } from './catalog'
import type { EmbyClient } from './client'

const props = defineProps<{ client: EmbyClient; item: EmbyItem; thumbnail?: boolean; eager?: boolean }>()
// 私人封面不经过站点的图片代理。加载失败时显示下层占位图标。
const src = computed(() => {
  const tag = props.item.ImageTags?.Primary
  return typeof tag === 'string' && tag ? props.client.image(props.item.Id, tag, props.thumbnail ? 180 : 360) : ''
})
</script>

<template>
  <span class="absolute inset-0 grid place-items-center bg-surface-strong" aria-hidden="true">
    <Film class="size-8 text-faint" />
    <img v-if="src" :key="src" :src="src" alt="" class="absolute inset-0 size-full object-cover"
      :loading="eager ? 'eager' : 'lazy'" decoding="async" referrerpolicy="no-referrer" @error="($event.currentTarget as HTMLImageElement).hidden = true" />
  </span>
</template>
