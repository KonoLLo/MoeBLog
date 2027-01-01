<script lang="ts">
export type CoverKind = 'novel' | 'comic' | 'listen' | 'video' | 'music'
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { publicAssetUrl } from '@/lib/assets'
import LazyImage from './LazyImage.vue'

const props = defineProps<{
  kind: CoverKind
  src?: string | null
  alt?: string
  direct?: boolean
  eager?: boolean
  fetchpriority?: 'high' | 'auto' | 'low'
  priority?: number
}>()
const emit = defineEmits<{ error: [src: string] }>()
const loaded = ref(false)
const broken = ref(false)
const local = ref(false)
const path = computed(() => '/covers/' + props.kind + '.webp')
const fallback = computed(() => local.value ? path.value : publicAssetUrl(path.value))
watch(() => props.src, () => {
  loaded.value = false
  broken.value = false
})
watch(path, () => { local.value = false })
function onError() {
  broken.value = true
  if (props.src) emit('error', props.src)
}
</script>

<template>
  <span class="cover-frame block size-full">
    <!-- 占位图不占原图的下载队列，原图或备用图就绪后移除。 -->
    <img v-if="!loaded || broken" :key="fallback" :src="fallback" :alt="src && !broken ? '' : alt || ''"
      class="absolute inset-0 size-full object-cover" :loading="eager ? 'eager' : 'lazy'"
      :fetchpriority="src && !broken ? 'low' : 'auto'" decoding="async" referrerpolicy="no-referrer" @error="local = true" />
    <template v-if="src && !broken">
      <img v-if="direct" :key="src" :src="src" :alt="alt || ''" class="absolute inset-0 size-full object-cover"
        :class="{ 'opacity-0': !loaded }" :fetchpriority="fetchpriority" :loading="eager ? 'eager' : 'lazy'"
        decoding="async" referrerpolicy="no-referrer" @load="loaded = true" @error="onError" />
      <LazyImage v-else :key="src" :src="src" :alt="alt || ''" :priority="priority"
        class="absolute inset-0 size-full object-cover" @load="loaded = true" @error="onError" />
    </template>
  </span>
</template>

<style scoped>
@layer components {
  .cover-frame { position: relative; }
}
</style>
