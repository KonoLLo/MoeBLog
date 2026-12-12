<script setup lang="ts">
import { onMounted, ref } from 'vue'

const box = ref<HTMLElement>()
const configured = ref(true)

function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = src
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('脚本加载失败'))
    document.body.appendChild(s)
  })
}

onMounted(async () => {
  let cfg: Record<string, string> = {}
  try {
    const res = await fetch('/api/site-config')
    if (res.ok) cfg = await res.json()
  } catch {
    return
  }

  if (!cfg.music_id) {
    configured.value = false
    return
  }

  try {
    const css = document.createElement('link')
    css.rel = 'stylesheet'
    css.href = 'https://cdn.jsdelivr.net/npm/aplayer@1.10.1/dist/APlayer.min.css'
    document.head.appendChild(css)

    await loadScript('https://cdn.jsdelivr.net/npm/aplayer@1.10.1/dist/APlayer.min.js')
    await loadScript('https://cdn.jsdelivr.net/npm/meting@2.0.1/dist/Meting.min.js')

    const el = document.createElement('meting-js')
    el.setAttribute('server', cfg.music_server || 'netease')
    el.setAttribute('type', cfg.music_type || 'playlist')
    el.setAttribute('id', cfg.music_id)
    // 不用 fixed：fixed 会变成贴底的浮动条，这里要嵌在侧栏卡片里
    el.setAttribute('fixed', 'false')
    el.setAttribute('autoplay', cfg.music_autoplay === 'true' ? 'true' : 'false')
    box.value?.appendChild(el)
  } catch {
    // CDN 不通就静默失败，不影响页面
  }
})
</script>

<template>
  <section class="card music-card">
    <h2 class="h-sec mb-3">音乐</h2>
    <div ref="box" class="min-h-[60px]"></div>
    <p v-if="!configured" class="text-[13px] leading-relaxed text-faint">
      还没有配置歌单。在后台「音乐」里填歌单 ID，播放器就会出现在这里。
    </p>
  </section>
</template>

<style scoped>
.music-card {
  padding: 18px 16px;
}
/* APlayer 默认最小宽度 300px，卡片内边距收一点让它刚好放下 */
.music-card :deep(.aplayer) {
  margin: 0;
  min-width: 0;
  width: 100%;
  box-shadow: none;
  border-radius: var(--r);
}
</style>
