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

/* APlayer 自带皮肤是灰底 + 投影 + 浅蓝进度条，整套换成站点的卡片语言：
   卡片自己提供底色和圆角，播放器内部只留文字、进度条和列表。
   它默认样式的选择器很深（进度条到 .aplayer .aplayer-info .aplayer-controller .aplayer-bar-wrap .aplayer-bar），
   同等写法压不住，所以这里一律用 !important。 */
.music-card :deep(.aplayer) {
  margin: 0 !important;
  min-width: 0;
  width: 100% !important;
  background: transparent !important;
  box-shadow: none !important;
  border-radius: 0 !important;
  font-family: inherit;
  color: var(--color-text);
}
.music-card :deep(.aplayer-body) {
  padding: 0 !important;
  align-items: flex-start;
}

/* 封面：圆角方块，播放键换成主色圆钮 */
.music-card :deep(.aplayer-pic) {
  width: 72px !important;
  height: 72px !important;
  flex: none;
  border-radius: var(--r-s) !important;
  overflow: hidden;
  background-color: var(--color-surface-strong) !important;
}
.music-card :deep(.aplayer-pic .aplayer-button) {
  width: 34px !important;
  height: 34px !important;
  margin: -17px 0 0 -17px;
  border-radius: 999px !important;
  background: color-mix(in oklch, var(--color-primary) 92%, transparent) !important;
  box-shadow: var(--sh-2) !important;
  opacity: 1;
  transition: transform var(--dur-fast) var(--ease-out);
}
.music-card :deep(.aplayer-pic .aplayer-button:hover) {
  transform: scale(1.08);
}
.music-card :deep(.aplayer-pic .aplayer-button svg) {
  width: 16px;
  height: 16px;
}
.music-card :deep(.aplayer-pic .aplayer-button path) {
  fill: #fff !important;
}

.music-card :deep(.aplayer-info) {
  margin-left: 14px;
  padding: 2px 0 0;
  min-width: 0;
}
.music-card :deep(.aplayer-music) {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.music-card :deep(.aplayer-title) {
  font-size: 14.5px !important;
  font-weight: 700;
  color: var(--color-text) !important;
}
.music-card :deep(.aplayer-author) {
  font-size: 12.5px !important;
  color: var(--color-text-muted) !important;
}
.music-card :deep(.aplayer-lrc) {
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--color-text-subtle);
}

/* 进度条：细轨道 + 主色已播 + 白边圆滑块 */
.music-card :deep(.aplayer-bar-wrap) {
  padding: 10px 0 4px !important;
  margin: 0 !important;
}
.music-card :deep(.aplayer-bar) {
  height: 4px !important;
  border-radius: 999px;
  background: var(--color-border) !important;
}
.music-card :deep(.aplayer-loaded) {
  height: 4px !important;
  background: var(--color-border-strong) !important;
}
.music-card :deep(.aplayer-played) {
  height: 4px !important;
  background: var(--color-primary) !important;
}
.music-card :deep(.aplayer-thumb) {
  width: 12px !important;
  height: 12px !important;
  margin-top: -4px !important;
  margin-right: -6px !important;
  border: 2px solid var(--color-surface);
  border-radius: 999px;
  background: var(--color-primary) !important;
  box-shadow: var(--sh-1);
}

.music-card :deep(.aplayer-time) {
  display: flex;
  align-items: center;
  gap: 8px;
  height: auto !important;
  padding-left: 0 !important;
  font-size: 12px !important;
  color: var(--color-text-subtle) !important;
  font-variant-numeric: tabular-nums;
}
.music-card :deep(.aplayer-time-inner) {
  display: flex;
  gap: 6px;
}
.music-card :deep(.aplayer-icon) {
  width: 16px;
  height: 16px;
  color: var(--color-text-muted);
  transition: color var(--dur-fast) var(--ease-out);
}
.music-card :deep(.aplayer-icon:hover) {
  color: var(--color-primary);
}
.music-card :deep(.aplayer-icon svg),
.music-card :deep(.aplayer-icon path) {
  fill: currentColor !important;
}
.music-card :deep(.aplayer-volume-bar-wrap) {
  margin: 0 2px;
}
.music-card :deep(.aplayer-volume-bar) {
  height: 4px !important;
  border-radius: 999px;
  background: var(--color-border) !important;
}
.music-card :deep(.aplayer-volume) {
  background: var(--color-primary) !important;
  border-radius: 999px;
}

/* 歌曲列表：去掉灰底和分隔线，当前项用主色淡底 */
.music-card :deep(.aplayer-list) {
  margin-top: 12px;
  max-height: 232px !important;
  border-top: 1px solid var(--color-border);
  background: transparent !important;
}
.music-card :deep(.aplayer-list::-webkit-scrollbar) {
  width: 6px;
}
.music-card :deep(.aplayer-list::-webkit-scrollbar-thumb) {
  border-radius: 999px;
  background: var(--color-border-strong);
}
.music-card :deep(.aplayer-list ol) {
  padding: 6px 0 0;
}
.music-card :deep(.aplayer-list li) {
  height: 34px !important;
  padding: 0 8px !important;
  border: 0 !important;
  border-radius: var(--r-s);
  font-size: 13.5px;
  line-height: 34px;
  color: var(--color-text-muted) !important;
  transition: background var(--dur-fast) var(--ease-out);
}
.music-card :deep(.aplayer-list li:hover) {
  background: color-mix(in oklch, var(--color-primary-soft) 60%, transparent);
}
.music-card :deep(.aplayer-list li.aplayer-list-light) {
  background: color-mix(in oklch, var(--color-primary-soft) 60%, transparent);
  color: var(--color-primary) !important;
}
.music-card :deep(.aplayer-list-cur) {
  width: 3px !important;
  height: 18px !important;
  margin-top: 8px;
  border-radius: 999px;
  background: var(--color-primary) !important;
}
.music-card :deep(.aplayer-list-index) {
  width: 22px;
  color: var(--color-text-subtle);
}
.music-card :deep(.aplayer-list-title) {
  color: inherit !important;
}
.music-card :deep(.aplayer-list-author) {
  color: var(--color-text-subtle) !important;
}
</style>
