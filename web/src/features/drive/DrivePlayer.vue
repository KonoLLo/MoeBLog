<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { Download, Film, Music, X } from 'lucide-vue-next'

defineProps<{ name: string; url: string; downloadUrl: string; video: boolean }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const media = ref<HTMLMediaElement>()
const failed = ref(false)

onMounted(() => {
  dialog.value?.showModal()
  // 部分浏览器要求再点一次原生播放键，保留控件供手动播放。
  void media.value?.play().catch(() => {})
})

function onPlaying() {
  window.dispatchEvent(new Event('moe:drive-playing'))
}

onBeforeUnmount(() => {
  dialog.value?.close()
  const el = media.value
  if (!el) return
  el.pause()
  el.removeAttribute('src')
  el.load()
})
</script>

<template>
  <dialog ref="dialog" class="drive-player" :class="{ wide: video }" aria-labelledby="drive-title"
    @close="emit('close')" @click.self="dialog?.close()">
    <div>
      <header>
        <span class="badge"><Film v-if="video" :size="20" /><Music v-else :size="20" /></span>
        <h2 id="drive-title" :title="name">{{ name }}</h2>
        <button type="button" aria-label="关闭播放器" @click="dialog?.close()"><X :size="20" /></button>
      </header>
      <div v-if="failed" class="failure" role="alert">
        <p>播放失败，直链可能已失效，或浏览器不支持此格式。</p>
        <a class="btn btn-soft" :href="downloadUrl" :download="name" rel="noreferrer"><Download :size="16" />直链下载</a>
      </div>
      <component :is="video ? 'video' : 'audio'" v-else ref="media" :src="url" controls playsinline
        preload="metadata" :aria-label="name" @playing="onPlaying" @error="failed = true" />
    </div>
  </dialog>
</template>

<style scoped>
:global(html:has(.drive-player[open])) { overflow: hidden; }
.drive-player {
  margin: auto; padding: 0; width: min(460px, 94vw); max-height: 94dvh; overflow: auto;
  background: var(--surface); color: var(--text); border: 1px solid var(--line);
  border-radius: 16px; box-shadow: 0 16px 64px #0003;
}
.drive-player.wide { width: min(900px, 94vw); }
.drive-player::backdrop { background: #10131b85; }
header { display: flex; align-items: center; gap: 12px; padding: 10px 10px 10px 16px; }
.badge, button { flex: none; display: grid; place-items: center; border-radius: 10px; }
.badge { width: 36px; height: 36px; }
.badge, button:hover { background: var(--primary-soft); color: var(--primary-deep); }
button { width: 44px; height: 44px; }
h2 {
  min-width: 0; flex: 1; font-size: 16px; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
audio { display: block; margin: 4px 16px 18px; width: calc(100% - 32px); }
video { display: block; width: 100%; max-height: calc(94dvh - 72px); background: #000; }
.failure { padding: 4px 18px 20px; font-size: 14px; color: var(--dim); }
.failure a { margin-top: 14px; }
</style>
