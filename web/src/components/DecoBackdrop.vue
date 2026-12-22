<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { assetDisplayUrl, useSiteConfig } from '@/lib/siteConfig'
import { whenIdle } from '@/lib/postLoad'
import { useAmbientPolicy } from '@/lib/ambientPolicy'
const { saveData, visible } = useAmbientPolicy()
let disposed = false

/**
 * 背景插画：贴在视口右下角，是页面背景的一部分，不是一张卡片。
 * 三条硬要求——不可点击、不动、不占布局：
 *   pointer-events:none 不吃事件；没有任何 animation／transition；
 *   position:fixed 脱离文档流，且压在内容层（main 是 z-10）下面。
 * 后台留空就整个不渲染。
 */
const cfg = useSiteConfig()
const ready = ref(false)
const src = ref('')
function syncSrc() {
  if (saveData.value) { src.value = ''; return }
  if (!ready.value || !visible.value || disposed) return
  src.value = assetDisplayUrl(cfg.value.deco_bg_url)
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
  <img
    v-if="src"
    :src="src"
    alt=""
    aria-hidden="true"
    loading="lazy"
    decoding="async"
    fetchpriority="low"
    referrerpolicy="no-referrer"
    class="deco-bg"
  />
</template>

<style scoped>
.deco-bg {
  position: fixed;
  right: 0;
  bottom: 0;
  /* 内容层是 z-10、页脚更靠后，这里必须留在 0 才叫「在背景里」 */
  z-index: 0;
  width: auto;
  max-width: min(28vw, 280px);
  pointer-events: none;
  user-select: none;
  /* 融入而不是贴在角上：整体压到半透，再用遮罩把外缘渐隐掉，
     让它收不出一条可见的轮廓；顺手降一点饱和，免得比页面其他元素跳。
     0.42 是亮色下的读数，深色底上同样实，所以再压一档 */
  opacity: 0.42;
  filter: saturate(0.82);
  mask-image: radial-gradient(125% 125% at 76% 74%, #000 38%, transparent 76%);
  -webkit-mask-image: radial-gradient(125% 125% at 76% 74%, #000 38%, transparent 76%);
}
html[data-theme='dark'] .deco-bg {
  opacity: 0.26;
}
@media (max-width: 820px) {
  /* 窄屏没有右侧留白，图会整张被卡片盖住，不如不请求 */
  .deco-bg {
    display: none;
  }
}
</style>
