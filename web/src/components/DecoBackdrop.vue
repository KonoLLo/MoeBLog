<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { assetDisplayUrl, decorationPath, useSiteConfig } from '@/lib/siteConfig'
import { whenIdle } from '@/lib/postLoad'
import { useAmbientPolicy } from '@/lib/ambientPolicy'
const { saveData, visible } = useAmbientPolicy()
let disposed = false

// 空闲时加载一张透明图平铺，省流模式不请求。
const cfg = useSiteConfig()
const ready = ref(false)
const src = ref('')
function syncSrc() {
  if (saveData.value) { src.value = ''; return }
  if (!ready.value || !visible.value || disposed) return
  src.value = assetDisplayUrl(decorationPath(cfg.value, 'deco_bg_url'))
}
watch([() => cfg.value.deco_bg_url, saveData, visible], syncSrc)
onMounted(() => {
  void whenIdle(2500).then(() => {
    if (disposed) return
    ready.value = true
    syncSrc()
  })
})
onBeforeUnmount(() => { disposed = true })
</script>

<template>
  <div v-if="src" class="deco-bg" aria-hidden="true"
    :style="{ backgroundImage: 'url(' + JSON.stringify(src) + ')' }" />
</template>

<style scoped>
.deco-bg {
  position: fixed;
  inset: 0;
  z-index: 0;
  background-position: center top;
  background-repeat: repeat;
  background-size: clamp(310px, 36vw, 480px) auto;
  pointer-events: none;
  user-select: none;
  opacity: .085;
}
html[data-theme='dark'] .deco-bg { opacity: .065; }
@media (max-width: 640px) {
  .deco-bg { opacity: .07; }
}
</style>
