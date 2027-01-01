<script setup lang="ts">
import { onMounted, useTemplateRef, watch } from 'vue'
import { audio, lrc, lrcIdx, setChapterLyrics } from '@/features/music/player'
import { toast } from '@/lib/toast'
import { listeningNow } from './now'

const lines = useTemplateRef<HTMLElement>('lines')
const fileInput = useTemplateRef<HTMLInputElement>('fileInput')
let holdUntil = 0

function follow() {
  const box = lines.value
  if (!box || Date.now() < holdUntil) return
  const line = box.children[lrcIdx.value] as HTMLElement | undefined
  box.scrollTop = line ? line.offsetTop - (box.clientHeight - line.offsetHeight) / 2 : 0
}
function hold() {
  holdUntil = Date.now() + 3000
}
function seek(time: number) {
  const player = audio.value
  if (!Number.isFinite(player.duration) || time > player.duration) return
  holdUntil = 0
  player.currentTime = time
}
async function readFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (file.size > 256 * 1024) return toast('请选择 256 KB 以内的歌词文件', 'err')
  const chapter = listeningNow.value
  try {
    const text = await file.text()
    if (chapter !== listeningNow.value) return
    if (!setChapterLyrics(text)) toast('没有找到带时间戳的歌词', 'err')
  } catch {
    toast('无法读取歌词文件', 'err')
  }
}

onMounted(follow)
watch(lrc, () => { holdUntil = 0; follow() }, { flush: 'post' })
watch(lrcIdx, follow, { flush: 'post' })
</script>

<template>
  <section aria-label="歌词面板">
    <div v-if="lrc.length" ref="lines" class="lyrics" @wheel.passive="hold" @touchmove.passive="hold">
      <button v-for="(line, i) in lrc" :key="i" type="button"
        :aria-current="i === lrcIdx" @click="seek(line.time)">{{ line.text }}</button>
    </div>
    <div v-else class="empty-lyrics">
      <p>本章暂无歌词</p>
      <button type="button" class="btn btn-soft" @click="fileInput?.click()">打开本机 LRC / VTT</button>
      <input ref="fileInput" type="file" hidden accept=".lrc,.vtt" @change="readFile" />
      <small>仅本章使用，切换章节后清除。</small>
    </div>
  </section>
</template>

<style scoped>
.empty-lyrics {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 18px 6px;
  font-size: 14px;
}
.empty-lyrics small { color: var(--dim) }
.lyrics {
  position: relative;
  max-height: min(38dvh, 300px);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 12px 4px;
}
.lyrics button {
  display: block;
  width: 100%;
  min-height: 44px;
  padding: 7px 10px;
  overflow-wrap: anywhere;
  font-size: 14px;
  line-height: 1.6;
  color: var(--dim);
  border-radius: var(--r-s);
}
.lyrics button[aria-current="true"] {
  color: var(--primary);
  font-weight: 700;
  background: var(--primary-soft);
}
.lyrics button:hover { color: var(--primary-deep) }
</style>
