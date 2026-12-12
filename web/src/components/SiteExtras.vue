<script setup lang="ts">
import { onMounted } from 'vue'

/** 看板娘容器由 pio.js 自己创建，出现得比挂载晚，所以等一会儿再找 */
function hidePio() {
  let tries = 0
  const timer = setInterval(() => {
    const pio = document.getElementById('pio')
    if (pio) {
      pio.style.display = 'none'
      clearInterval(timer)
    } else if (++tries > 20) {
      clearInterval(timer)
    }
  }, 300)
}

onMounted(async () => {
  try {
    const res = await fetch('/api/site-config')
    if (!res.ok) return
    const cfg = (await res.json()) as Record<string, string>
    if (cfg.live2d_enabled === 'false') hidePio()
  } catch {
    // 读不到配置就保持默认，不影响页面
  }
})
</script>

<template>
  <span class="hidden" aria-hidden="true"></span>
</template>
