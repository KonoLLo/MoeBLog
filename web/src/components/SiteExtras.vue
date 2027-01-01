<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { live2dModelDisplayUrls, loadSiteConfig } from '@/lib/siteConfig'
import type { Live2dController } from '@/lib/live2d'
import { whenIdle } from '@/lib/postLoad'
import { useAmbientPolicy } from '@/lib/ambientPolicy'

const route = useRoute()
const router = useRouter()
const { reduced, saveData, visible } = useAmbientPolicy()

let started = false
let pending = false
let initToken = 0
let controller: Live2dController | null = null

function compactLayout() {
  // Article lists and the article reader also need unobstructed content.
  return ['blog', 'post', 'video', 'read', 'comic'].includes(String(route.name))
}

function isSuppressed(): boolean {
  return (
    reduced.value || saveData.value ||
    route.meta.shell === 'workspace' ||
    route.meta.chrome === false ||
    route.path === '/admin' ||
    route.path.startsWith('/admin/')
  )
}

function destroyLive2D() {
  initToken += 1
  pending = false
  const w = window as unknown as Record<string, unknown>
  const inst = w.pio_instance as { destroy?: () => void } | undefined
  if (controller) {
    try {
      controller.destroy()
    } catch {
      // 销毁失败不阻塞页面
    }
    controller = null
  }
  if (inst && inst.destroy) {
    try {
      inst.destroy()
    } catch {
      // 销毁失败不阻塞页面
    }
  }
  w.pio_instance = undefined
  document.getElementById('pio-container')?.remove()
}

async function bootLive2D() {
  if (pending || controller || !visible.value) return
  pending = true
  const token = ++initToken
  try {
    await whenIdle(3000)
    if (token !== initToken || isSuppressed() || !visible.value) return
    const cfg = await loadSiteConfig()
    if (token !== initToken || isSuppressed() || !visible.value) return
    // 读不到配置时 cfg 是空对象，按「默认开」处理；只有显式 false 才不加载
    if (cfg.live2d_enabled === 'false') return
    if (controller) return

    const models = live2dModelDisplayUrls(cfg.live2d_model)
    const w = window as unknown as Record<string, unknown>
    w.__pioModels = models
    try {
      const { mountLive2D } = await import('@/lib/live2d')
      if (token !== initToken || isSuppressed() || !visible.value) return
      controller = mountLive2D(models, compactLayout(), cfg.live2d_position === 'right' ? 'right' : 'left')
      w.pio_instance = controller
    } catch {
      controller = null
    }
  } finally {
    if (token === initToken) pending = false
  }
}

function sync() {
  if (!started) return
  if (isSuppressed()) {
    destroyLive2D()
    return
  }
  controller?.setCompact(compactLayout())
  controller?.setPaused(!visible.value)
  if (!visible.value) {
    // A pending import may finish, but do not mount a new controller in a hidden tab.
    if (pending) { initToken++; pending = false }
    return
  }
  void bootLive2D()
}

watch(
  () => [route.path, route.meta.chrome, route.meta.shell, reduced.value, saveData.value, visible.value] as const,
  () => sync(),
)

onMounted(async () => {
  started = true
  await router.isReady()
  sync()
})

onBeforeUnmount(() => {
  started = false
  destroyLive2D()
})
</script>

<template>
  <span class="hidden" aria-hidden="true"></span>
</template>
