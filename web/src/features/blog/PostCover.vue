<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { observeVisibleOnce } from '@/lib/observeVisibleOnce'

const props = defineProps<{ src: string; alt: string; first?: boolean }>()
const image = ref<HTMLImageElement>()
// 第一张交给浏览器调度，不阻塞 window.load。其余图片在距视口约两行时加载，
// 避免原生懒加载在慢网络下一次请求屏外多张图床原图。
const visible = ref(props.first || typeof IntersectionObserver === 'undefined')
let cancel: (() => void) | undefined
onMounted(() => {
  if (!visible.value && image.value) {
    cancel = observeVisibleOnce(image.value, '360px 0px', () => { visible.value = true })
  }
})
onBeforeUnmount(() => cancel?.())
</script>

<template>
  <img ref="image" :src="visible ? src : undefined" :alt="alt" :class="{ invisible: !visible }"
    loading="lazy" decoding="async" :fetchpriority="first ? 'auto' : 'low'" referrerpolicy="no-referrer" />
</template>
