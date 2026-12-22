<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronDown, Music, Play, Pause, SkipBack, SkipForward, X, Loader2, Timer } from 'lucide-vue-next'
import {
  active,
  current,
  cover,
  songName,
  songArtist,
  playing,
  resolving,
  toggle,
  next,
  prev,
  stop,
  curText,
  durText,
  setProgress,
  progress,
  lrc,
  lrcIdx,
  audio,
  mode,
  MODE_LABEL,
  cycleMode,
  quality,
  sourceIndex,
  switchSource,
  list,
  cur,
  pickSong,
  errText,
  setTimer,
  sleepMinutes,
} from '@/music/player'
import { musicCatalog } from '../../../src/modules/musicCatalog'
import { useSiteConfig } from '@/lib/siteConfig'
const site=useSiteConfig()
const catalog=computed(()=>musicCatalog(site.value.music_plugins))

const dialog = ref<HTMLDialogElement>()
const tab = ref('歌词')
const lyrics = ref<HTMLElement>()
watch(
  lrcIdx,
  () => {
    if (!dialog.value?.open || tab.value !== '歌词') return
    lyrics.value?.children[lrcIdx.value]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  },
  { flush: 'post' },
)
watch(active, (on) => {
  if (!on) dialog.value?.close()
})
</script>

<template>
  <div v-if="active && current" class="dock-space">
    <div class="dock card">
      <button class="info" aria-label="展开播放器" @click="dialog?.showModal()">
        <img v-if="cover" :src="cover" alt="" referrerpolicy="no-referrer" />
        <Music v-else class="size-6 text-primary" />
        <span class="min-w-0"
          ><b class="block truncate">{{ songName }}</b>
          <small class="block truncate text-dim">{{
            resolving ? '正在连接音源…' : errText || songArtist
          }}</small>
        </span>
      </button>
      <button class="ico hidden sm:flex" aria-label="上一首" @click="prev"><SkipBack /></button>
      <button class="ico text-primary" :aria-label="playing ? '暂停' : '播放'" @click="toggle">
        <Loader2 v-if="resolving" class="animate-spin" /><Pause v-else-if="playing" /><Play v-else />
      </button>
      <button class="ico" aria-label="下一首" @click="next(false)"><SkipForward /></button>
      <button class="ico" aria-label="关闭播放器" @click="stop"><X /></button>
      <i :style="{ width: progress * 100 + '%' }" />
    </div>
    <dialog ref="dialog" class="card sheet" @click.self="dialog?.close()">
      <div class="flex flex-col gap-4 h-full">
        <header class="flex items-center justify-between">
          <button class="ico" aria-label="收起" @click="dialog?.close()"><ChevronDown /></button>
          <span class="text-sm text-dim">{{ sleepMinutes ? sleepMinutes + ' 分钟后停止' : '正在播放' }}</span>
          <button class="ico" title="定时关闭" @click="setTimer"><Timer /></button>
        </header>
        <div class="info">
          <img v-if="cover" :src="cover" alt="" referrerpolicy="no-referrer" />
          <div class="min-w-0">
            <h2 class="font-bold text-lg truncate">{{ songName }}</h2>
            <p class="text-sm text-dim truncate">{{ songArtist }}</p>
          </div>
        </div>
        <div class="flex gap-2 justify-center">
          <button
            v-for="t in ['歌词', '队列', '设置']"
            :key="t"
            class="btn btn-sm"
            :class="tab !== t && 'btn-ghost'"
            @click="tab = t"
          >
            {{ t }}
          </button>
        </div>
        <div v-if="tab === '歌词'" ref="lyrics" class="pane text-center">
          <button
            v-for="(line, i) in lrc"
            :key="i"
            :class="i === lrcIdx ? 'text-primary font-bold' : 'text-dim'"
            @click="audio.currentTime = line.time"
          >
            {{ line.text }}
          </button>
          <p v-if="!lrc.length" class="text-dim py-10">
            {{ resolving ? '正在连接音源…' : errText || '暂无歌词' }}
          </p>
        </div>
        <div v-else-if="tab === '队列'" class="pane text-left">
          <button
            v-for="(s, i) in list"
            :key="i"
            class="text-left truncate"
            :class="i === cur && 'text-primary'"
            @click="pickSong(i)"
          >
            {{ i + 1 }}　{{ s.name }} · {{ s.artist }}
          </button>
        </div>
        <div v-else class="pane">
          <button class="btn btn-ghost" @click="cycleMode">{{ MODE_LABEL[mode] }}</button>
          <label
            >播放速度
            <select
              class="inp"
              :value="audio.playbackRate"
              @change="
                audio.defaultPlaybackRate = audio.playbackRate =
                  Number(($event.target as HTMLSelectElement).value)
              "
            >
              <option v-for="speed in [0.75, 1, 1.25, 1.5, 2]" :key="speed" :value="speed">
                {{ speed }}×
              </option>
            </select></label
          >
          <template v-if="current.entries && !current.entries[0]?.source.startsWith('legado-book:')">
            <label
              >优先音质
              <select class="inp" v-model="quality" @change="switchSource(sourceIndex)">
                <option value="low">流畅</option>
                <option value="standard">标准</option>
                <option value="high">高品质</option>
                <option value="super">超高品质</option>
              </select></label
            >
            <button
              v-for="(e, i) in current.entries"
              :key="i"
              :class="i === sourceIndex && 'text-primary'"
              @click="switchSource(i)"
            >
              {{ catalog.find((p) => p.id === e.source)?.name || e.source }}
            </button>
          </template>
        </div>
        <div class="flex items-center gap-3 text-sm text-dim">
          {{ curText
          }}<input
            type="range"
            min="0"
            max="1000"
            class="min-w-0 flex-1"
            aria-label="播放进度"
            :value="progress * 1000"
            @input="setProgress(Number(($event.target as HTMLInputElement).value) / 1000)"
          />{{ durText }}
        </div>
        <div class="flex items-center justify-evenly">
          <button class="ico" aria-label="上一首" @click="prev"><SkipBack /></button>
          <button class="btn rounded-full" aria-label="播放或暂停" @click="toggle">
            <Pause v-if="playing" /><Play v-else />
          </button>
          <button class="ico" aria-label="下一首" @click="next(false)"><SkipForward /></button>
        </div>
      </div>
    </dialog>
  </div>
</template>
<style scoped>
.dock-space {
  height: 88px;
}
.dock {
  position: fixed;
  bottom: calc(12px + env(safe-area-inset-bottom));
  left: 50%;
  transform: translateX(-50%);
  z-index: 45;
  width: min(540px, 94vw);
  padding: 9px 12px;
  display: flex;
  align-items: center;
  overflow: hidden;
  box-shadow: 0 6px 35px #17243a24;
}
.info {
  display: flex;
  align-items: center;
  gap: 12px;
  text-align: left;
  flex: 1;
  min-width: 0;
}
.info img {
  width: 44px;
  aspect-ratio: 1;
  border-radius: 12px;
  object-fit: cover;
}
.dock i {
  position: absolute;
  bottom: 0;
  left: 0;
  height: 3px;
  background: var(--color-primary);
}
.ico {
  min-width: 40px;
  min-height: 42px;
}
.sheet {
  margin: auto;
  padding: 20px;
  width: min(480px, 94vw);
  height: min(690px, 90dvh);
  color: var(--color-text);
  background: var(--color-surface);
}
.sheet::backdrop {
  background: #0e182e88;
  backdrop-filter: blur(6px);
}
.sheet .info {
  flex: none;
}
.sheet img {
  width: 64px;
}
.pane {
  min-height: 0;
  flex: 1;
  overflow: auto;
  overscroll-behavior: contain;
}
.pane button,
.pane label {
  display: block;
  width: 100%;
  padding: 12px;
}
.pane label {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.pane select {
  width: 55%;
}
input {
  accent-color: var(--color-primary);
}
</style>
