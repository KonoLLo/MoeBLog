<script setup lang="ts">
import { computed } from 'vue'
import MediaCover from '@/components/MediaCover.vue'
import type { EmbyItem } from './catalog'
import type { EmbyClient } from './client'

const props = defineProps<{ client: EmbyClient; item: EmbyItem; thumbnail?: boolean; eager?: boolean }>()
// 私人封面不经过站点的图片代理。加载失败时显示视频默认封面。
const src = computed(() => {
  const tag = props.item.ImageTags?.Primary
  return typeof tag === 'string' && tag ? props.client.image(props.item.Id, tag, props.thumbnail ? 180 : 360) : ''
})
</script>

<template>
  <span class="absolute inset-0 grid place-items-center bg-surface-strong" aria-hidden="true">
    <MediaCover kind="video" direct :src="src" :eager="eager" class="absolute inset-0" />
  </span>
</template>
