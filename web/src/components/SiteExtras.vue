<script setup lang="ts">
import { onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { live2dModelDisplayUrls, loadSiteConfig } from '@/lib/siteConfig'
import { mountLive2D } from '@/lib/live2d'
import { waitForTavernPreload } from '@/lib/postLoad'

/** 单页应用切路由不会重新执行 index.html，这里保证整站只初始化一次 */
let booted = false

const route = useRoute()
const router = useRouter()

onMounted(async () => {
  if (booted) return
  await router.isReady()
  // 酒馆和后台不显示看板娘，别让运行时和 WebGL 抢 iframe/工作区的资源
  if (route.meta.shell === 'workspace' || route.meta.chrome === false) return
  const cfg = await loadSiteConfig()
  // 读不到配置时 cfg 是空对象，按「默认开」处理；只有显式 false 才不加载
  if (cfg.live2d_enabled === 'false') return
  await waitForTavernPreload()
  if (booted) return
  if (route.meta.shell === 'workspace' || route.meta.chrome === false) return
  booted = true

  const models = live2dModelDisplayUrls(cfg.live2d_model)
  const w = window as unknown as Record<string, unknown>
  w.__pioModels = models
  try {
    w.pio_instance = mountLive2D(models)
  } catch {
    booted = false
  }
})
</script>

<template>
  <span class="hidden" aria-hidden="true"></span>
</template>
