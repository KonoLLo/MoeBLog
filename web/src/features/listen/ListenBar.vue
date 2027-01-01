<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Captions, Headphones, ListMusic, Loader2, Pause, Play, SkipBack, SkipForward, Square, Volume2, VolumeX, X } from 'lucide-vue-next'
import { CHAPTER_PAGE_SIZE } from '@/lib/mediaPages'
import { bookRoute, listeningNow, listenMinimized } from './now'
import ListenLyrics from './ListenLyrics.vue'
import {
  cover, coverShown, cur, curText, durText, endListening, errText, list, loading,
  muted, narration, next, pickSong, playing, prev, progress, setProgress, setVol,
  songArtist, songName, toggle, vol, volPct,
} from '@/features/music/player'

const route = useRoute()
const bar = useTemplateRef<HTMLElement>('bar')
const menuButton = useTemplateRef<HTMLButtonElement>('menuButton')
const lyricsButton = useTemplateRef<HTMLButtonElement>('lyricsButton')
const restoreButton = useTemplateRef<HTMLButtonElement>('restoreButton')
const panel = ref<'chapters' | 'lyrics' | ''>('')
const menuOpen = computed(() => panel.value === 'chapters')
function setMinimized(value: boolean) {
  panel.value = ''
  listenMinimized.value = value
  nextTick(() => (value ? restoreButton : menuButton).value?.focus({ preventScroll: true }))
}
const selection = useTemplateRef<HTMLElement>('selection')
const ready = computed(() => durText.value !== '--:--')

// 浮层只展示当前章节附近的队列，完整目录沿用详情页，不额外请求书源。
const start = computed(() => Math.max(0, Math.min(cur.value - CHAPTER_PAGE_SIZE / 2, list.value.length - CHAPTER_PAGE_SIZE)))
const chapters = computed(() => menuOpen.value ? list.value.slice(start.value, start.value + CHAPTER_PAGE_SIZE) : [])
function choose(index: number) {
  if (index !== cur.value || !playing.value) pickSong(index)
  panel.value = ''
  menuButton.value?.focus({ preventScroll: true })
}
function outside(e: Event) {
  if (!bar.value?.contains(e.target as Node)) panel.value = ''
}
function escape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !panel.value) return
  const trigger = menuOpen.value ? menuButton : lyricsButton
  panel.value = ''
  trigger.value?.focus({ preventScroll: true })
}
watch(() => route.fullPath, () => { panel.value = '' })
watch(panel, (open, _, cleanup) => {
  if (!open) return
  document.addEventListener('pointerdown', outside)
  document.addEventListener('focusin', outside)
  document.addEventListener('keydown', escape)
  cleanup(() => {
    document.removeEventListener('pointerdown', outside)
    document.removeEventListener('focusin', outside)
    document.removeEventListener('keydown', escape)
  })
})
watch([menuOpen, cur], () => {
  const box = selection.value
  const selected = box?.querySelector<HTMLElement>('[aria-current="true"]')
  if (box && selected) box.scrollTop = selected.offsetTop - (box.clientHeight - selected.offsetHeight) / 2
}, { flush: 'post' })
</script>

<template>
  <button v-if="listenMinimized" ref="restoreButton" type="button" class="listen-mini float"
    aria-label="展开听书播放器" :title="songArtist + ' · ' + songName" @click="setMinimized(false)">
    <Headphones :size="21" />
    <span v-if="playing" class="playing-dot" aria-hidden="true"></span>
  </button>
  <aside v-else-if="listeningNow && narration" ref="bar" class="listen-bar float" aria-label="听书播放器">
    <RouterLink class="book" :to="bookRoute" :title="songArtist + ' · ' + songName" @click="panel = ''">
      <span class="art">
        <Headphones v-if="!coverShown" :size="18" />
        <img v-if="cover" :src="cover" alt="" referrerpolicy="no-referrer" :class="{ invisible: !coverShown }"
          @load="coverShown = true" @error="coverShown = false" />
      </span>
      <span class="min-w-0">
        <strong class="block truncate text-sm">{{ songArtist }}</strong>
        <span class="block truncate text-xs text-dim">{{ songName }}</span>
      </span>
    </RouterLink>

    <div class="transport">
      <button aria-label="上一章" title="上一章" :disabled="loading || (!cur && !narration.hasPrev)" @click="prev">
        <SkipBack :size="18" />
      </button>
      <button class="play" :aria-label="playing ? '暂停' : '播放'" :disabled="loading" @click="toggle">
        <Loader2 v-if="loading" class="animate-spin" :size="19" />
        <Pause v-else-if="playing" :size="18" fill="currentColor" />
        <Play v-else :size="18" fill="currentColor" />
      </button>
      <button aria-label="下一章" title="下一章" :disabled="loading || (cur === list.length - 1 && !narration.hasNext)" @click="next(false)">
        <SkipForward :size="18" />
      </button>
    </div>

    <div class="timeline">
      <span>{{ curText }}</span>
      <input type="range" min="0" max="1" step="0.001" :disabled="!ready" aria-label="播放进度"
        :value="progress" :style="{ '--fill': progress * 100 + '%' }" :aria-valuetext="curText + ' / ' + durText"
        @input="setProgress(($event.target as HTMLInputElement).valueAsNumber)" />
      <span>{{ durText }}</span>
    </div>

    <button ref="lyricsButton" class="lyrics-toggle" aria-label="歌词" title="歌词"
      :aria-expanded="panel === 'lyrics'" @click="panel = panel === 'lyrics' ? '' : 'lyrics'">
      <Captions :size="20" />
    </button>
    <div class="tools">
      <button ref="menuButton" aria-label="章节目录" title="章节目录与音量" :aria-expanded="menuOpen" @click="panel = menuOpen ? '' : 'chapters'">
        <ListMusic :size="20" />
      </button>
      <button aria-label="收起听书播放器" title="收起到右下角" @click="setMinimized(true)"><X :size="18" /></button>
    </div>

    <div v-if="menuOpen" class="queue float">
      <div class="flex items-center gap-2">
        <button :aria-label="muted ? '取消静音' : '静音'" @click="muted = !muted">
          <VolumeX v-if="muted || !vol" :size="18" /><Volume2 v-else :size="18" />
        </button>
        <input type="range" min="0" max="100" aria-label="音量" :value="volPct" :style="{ '--fill': volPct + '%' }"
          @input="setVol(($event.target as HTMLInputElement).valueAsNumber / 100)" />
        <RouterLink class="shrink-0 px-2 text-xs text-primary" :to="bookRoute" @click="panel = ''">全部章节</RouterLink>
      </div>
      <div ref="selection" class="chapters">
        <button v-for="(chapter, i) in chapters" :key="chapter.url" :title="chapter.name"
          :aria-current="start + i === cur" @click="choose(start + i)">
          <Headphones v-if="start + i === cur" :size="15" class="shrink-0" />
          <span class="truncate">{{ chapter.name }}</span>
        </button>
      </div>
      <button class="stop" @click="endListening"><Square :size="14" />结束收听</button>
    </div>
    <ListenLyrics v-else-if="panel === 'lyrics'" class="queue float" />
    <p v-else-if="errText" role="status" class="notice float">{{ errText }}</p>
  </aside>
</template>

<style scoped>
.listen-mini {
  position: fixed;
  right: calc(16px + env(safe-area-inset-right, 0px));
  bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  z-index: 38;
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  color: var(--primary);
  border: 1px solid var(--primary-line);
  box-shadow: var(--sh-2);
}
.listen-mini:hover { color: var(--primary-deep); border-color: var(--primary) }
.playing-dot {
  position: absolute;
  width: 11px;
  height: 11px;
  right: 1px;
  bottom: 2px;
  border-radius: 50%;
  border: 2px solid var(--surface);
  background: var(--primary);
}
.listen-bar .stop {
  border-top: 1px solid var(--line);
  border-radius: 0;
  margin-top: 4px;
  width: 100%;
  gap: 6px;
  color: var(--dim);
  font-size: 13px;
}
.listen-bar {
  position: fixed;
  z-index: 38;
  inset-inline: 0;
  margin-inline: auto;
  bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  width: min(560px, 100% - 24px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px));
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1.1fr) auto auto;
  align-items: center;
  column-gap: 6px;
  padding: 10px 12px;
  border-radius: 19px;
  box-shadow: var(--sh-3);
}
.book, .transport, .tools, .timeline { display: flex; align-items: center; min-width: 0 }
.book { gap: 10px; line-height: 1.6 }
.art {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 46px;
  border-radius: 7px;
  overflow: hidden;
  color: var(--primary);
  background: var(--primary-soft);
}
.art img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover }
.listen-bar button {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--key-width, 36px);
  height: 40px;
  border-radius: var(--r-s);
}
.listen-bar button:disabled { opacity: .36; cursor: default }
.listen-bar button:not(.play):is(:enabled:hover, [aria-current=true], [aria-expanded=true]) {
  color: var(--primary);
  background: var(--primary-soft);
}
.listen-bar .play { width: 40px; border-radius: 50%; background: var(--primary); color: var(--on-primary) }
.play:active { transform: scale(.96) }
.timeline { margin-inline: 5px; color: var(--dim); font-size: 11px; font-variant-numeric: tabular-nums }

.listen-bar input {
  flex: 1;
  min-width: 0;
  width: 0;
  height: 32px;
  appearance: none;
  background: linear-gradient(to right, var(--primary) var(--fill), var(--surface-3) var(--fill)) center / 100% 4px no-repeat;
  cursor: pointer;
}
.listen-bar input::-webkit-slider-thumb {
  appearance: none;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--primary);
}
.listen-bar input::-moz-range-thumb {
  width: 12px;
  height: 12px;
  border: 0;
  border-radius: 50%;
  background: var(--primary);
}
.timeline input { margin: 0 7px }
/* 目录展开时盖住回顶和看板娘按钮，保持在搜索及确认弹窗下方。 */
.listen-bar:has(.queue) { z-index: 53 }
.queue, .notice { position: absolute; bottom: calc(100% + 10px); right: 0; padding: 8px }
.queue { width: min(320px, 100%); max-height: calc(100dvh - 142px - env(safe-area-inset-bottom, 0px)); overflow: auto; overscroll-behavior: contain }
.notice { width: fit-content; max-width: 100%; padding: 10px 16px; font-size: 13px }
.chapters { position: relative; max-height: min(38dvh, 300px); overflow-y: auto; overscroll-behavior: contain }
.chapters button { width: 100%; justify-content: flex-start; gap: 8px; padding: 0 10px; font-size: 13px }
@media (max-width: 630px) {
  .listen-bar {
    --key-width: 42px;
    width: min(480px, 100% - 20px);
    grid-template-columns: minmax(0, 1fr) auto auto;
    padding: 7px 8px 2px;
    column-gap: 2px;
    bottom: calc(10px + env(safe-area-inset-bottom, 0px));
  }
  .book { gap: 7px; padding-left: 4px }
  .art { width: 30px; height: 40px }
  .listen-bar .lyrics-toggle { grid-row: 2; grid-column: 1; height: 38px; width: 40px; justify-self: start }
  .timeline { margin: 0 7px 0 44px; height: 38px; grid-row: 2; grid-column: 1 / -1; font-size: 12px }
  .timeline input { margin: 0 10px }
}
@media (max-width: 379px) {
  .art { display: none }
  .listen-bar { --key-width: 36px }
}
</style>

<style>
body:has(.listen-mini) .back-top,
body:has(.listen-mini) .pio-container.right,
body:has(.listen-mini) .pio-container.right .pio-show {
  bottom: calc(76px + env(safe-area-inset-bottom, 0px));
}
body:has(.listen-bar) { --listen-clearance: calc(100px + env(safe-area-inset-bottom, 0px)) }
body:has(.listen-bar) #app > footer { margin-bottom: var(--listen-clearance) }
@media (max-width: 1100px) {
  body:has(.listen-bar) .pio-container, body:has(.listen-bar) .pio-show { bottom: var(--listen-clearance) }
}
@media (max-width: 800px) {
  body:has(.listen-bar) .back-top { bottom: var(--listen-clearance) }
}
@media (max-width: 630px) {
  body:has(.listen-bar) { --listen-clearance: calc(116px + env(safe-area-inset-bottom, 0px)) }
}
</style>
