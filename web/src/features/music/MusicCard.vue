<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import {
  Captions,
  CaptionsOff,
  ListMusic,
  Loader2,
  Music,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-vue-next'
import { whenPageLoaded } from '@/lib/postLoad'
import { prefs } from '@/lib/prefs'
import { loadSiteConfig } from '@/lib/siteConfig'
import {
  MODE_LABEL,
  narration,
  endListening,
  configured,
  loading,
  errText,
  songName,
  songArtist,
  cover,
  coverShown,
  cur,
  playing,
  NOTES,
  NOTE_PATH,
  mode,
  vol,
  muted,
  list,
  lrc,
  lrcIdx,
  drawer,
  audio,
  progress,
  volPct,
  curText,
  durText,
  thumbStyle,
  next,
  prev,
  toggle,
  pickSong,
  cycleMode,
  setVol,
  setProgress,
  onBarClick,
  onVolKey,
  onProgKey,
  toggleDrawer,
  start,
  detachCard,
} from './player'

const props = defineProps<{ listenOnly?: boolean }>()
function closeBook() {
  endListening()
}

const box = useTemplateRef<HTMLElement>('box')
const lrcBox = useTemplateRef<HTMLElement>('lrcBox')
let scrollTimer = 0

// 手动翻歌词后暂停自动跟随 3 秒。滚动只作用于当前挂载的卡片。
function holdScroll() {
  window.clearTimeout(scrollTimer)
  scrollTimer = window.setTimeout(() => { scrollTimer = 0 }, 3000)
}

watch(lrcIdx, hit => {
  const container = lrcBox.value
  if (hit < 0 || scrollTimer || !container) return
  const line = container.querySelector<HTMLElement>(`[data-i="${hit}"]`)
  if (line) {
    container.scrollTo({
      top: line.offsetTop - container.clientHeight / 2 + line.offsetHeight / 2,
      behavior: 'smooth',
    })
  }
}, { flush: 'post' })

let unmounted = false
let io: IntersectionObserver | undefined
let requested = false
function kick() {
  if (props.listenOnly || unmounted || requested || list.value.length) return
  requested = true
  io?.disconnect()
  io = undefined
  void whenPageLoaded().then(() => {
    if (!unmounted) void start()
  })
}
// 从底部浮条或卡片结束收听时，首页侧栏恢复原来的歌单。
watch(narration, (current, previous) => {
  if (!props.listenOnly && previous && !current && !unmounted) {
    requested = false
    kick()
  }
})
onMounted(() => {
  if (props.listenOnly) return
  // 显式开启自动播放时不等卡片进入视口，保持原有站长设置。
  void loadSiteConfig().then(cfg => { if (cfg.music_autoplay === 'true') kick() })
  const el = box.value
  if (!el || typeof IntersectionObserver === 'undefined') {
    kick()
    return
  }
  io = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) kick()
  }, { rootMargin: '120px' })
  io.observe(el)
})

onBeforeUnmount(() => {
  unmounted = true
  window.clearTimeout(scrollTimer)
  io?.disconnect()
  io = undefined
  detachCard()
})
</script>

<template>
  <section ref="box" @pointerdown="kick" @focusin="kick" class="card card-soft pb-4">
    <div v-if="narration" class="flex items-center justify-between pr-4">
      <h2 class="h-side">正在收听</h2>
      <button type="button" class="btn btn-ghost btn-sm" @click="closeBook">{{ listenOnly ? '结束收听' : '返回音乐' }}</button>
    </div>
    <h2 v-else class="h-side">音乐</h2>

    <div v-if="!configured" class="px-2.5">
      <p class="px-3 text-[13px] leading-relaxed text-faint">
        {{ errText || '暂无音乐。在后台「扩展服务 → 音乐播放器」配置歌单。' }}
      </p>
    </div>

    <div v-else class="relative px-2.5">
      <template v-if="prefs.decor && playing && !narration">
        <svg
          v-for="(n, i) in NOTES"
          :key="'note' + i"
          class="note"
          viewBox="0 0 24 24"
          :style="n.style"
          aria-hidden="true"
        >
          <path :d="NOTE_PATH" fill="currentColor" />
        </svg>
      </template>

      <p v-if="errText" role="status" class="mb-2 px-3 text-xs leading-relaxed text-dim">{{ errText }}</p>
      <div class="mb-2 flex items-center gap-2 px-3">
        <!-- 封面：播放时整圈转，没图时留一枚主色音符打底 -->
        <div
          class="relative z-10 flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-white bg-primary-soft shadow-2"
          :class="{ spinning: playing }"
        >
          <Music v-if="!coverShown" class="absolute size-6 text-primary opacity-40" aria-hidden="true" />
          <img
            v-if="cover"
            :src="cover"
            alt=""
            referrerpolicy="no-referrer"
            class="relative z-10 h-full w-full object-cover"
            :class="coverShown ? 'opacity-100' : 'opacity-0'"
            @load="coverShown = true"
          />
        </div>

        <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div class="flex items-center justify-between gap-2 overflow-hidden">
            <h3
              class="min-w-0 flex-1 truncate text-[15px] font-bold leading-tight text-text"
              :title="songName"
            >
              {{ songName }}
            </h3>
            <button
              class="shrink-0 p-0.5 pr-2 text-faint transition-colors hover:text-primary active:scale-95"
              type="button"
              v-if="!narration"
              title="歌词"
              aria-label="歌词"
              @click="toggleDrawer('lrc')"
            >
              <Captions v-if="drawer === 'lrc'" class="size-5 text-primary" />
              <CaptionsOff v-else class="size-5" />
            </button>
          </div>

          <div class="min-w-0 overflow-hidden">
            <p class="truncate text-xs font-medium text-dim" :title="songArtist">{{ songArtist }}</p>
          </div>

          <div class="flex h-5 items-center gap-3 text-faint">
            <div class="flex h-full shrink-0 items-center gap-1 font-mono text-[10px]" aria-live="polite">
              <span>{{ curText }}</span><span class="opacity-50">/</span><span>{{ durText }}</span>
            </div>
            <div class="ml-auto flex h-full items-center gap-1">
              <button
                class="flex items-center rounded-[6px] p-0.5 transition-colors hover:text-primary"
                type="button"
                :title="muted ? '取消静音' : '音量'"
                aria-label="音量"
                @click="muted = !muted"
              >
                <VolumeX v-if="muted || vol === 0" class="size-[18px]" />
                <Volume2 v-else class="size-[18px]" />
              </button>
              <div class="flex w-16 items-center">
                <div
                  class="bar relative ml-1 h-1 w-16 cursor-pointer rounded-full bg-[var(--color-border)]"
                  role="slider"
                  aria-label="音量"
                  :aria-valuenow="Math.round(volPct)"
                  aria-valuemin="0"
                  aria-valuemax="100"
                  tabindex="0"
                  @click="onBarClick($event, $event.currentTarget as HTMLElement, setVol)"
                  @keydown="onVolKey"
                >
                  <div
                    class="absolute left-0 top-0 h-full rounded-full bg-primary"
                    :style="{ width: volPct + '%' }"
                  ></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="px-3">
        <div
          class="bar group relative mb-2 mt-2 h-1 w-full cursor-pointer touch-none rounded-full bg-[var(--color-surface-strong)]"
          role="slider"
          aria-label="播放进度"
          :aria-valuenow="Math.round(progress * 100)"
          aria-valuemin="0"
          aria-valuemax="100"
          tabindex="0"
          @click="onBarClick($event, $event.currentTarget as HTMLElement, setProgress)"
          @keydown="onProgKey"
        >
          <div
            class="absolute left-0 top-0 h-full origin-left rounded-full bg-primary transition-transform duration-100"
            :style="{ transform: 'scaleX(' + progress + ')' }"
          ></div>
          <div
            class="absolute top-1/2 size-3 rounded-full bg-primary opacity-0 shadow-1 ring-2 ring-white transition-opacity duration-200 group-hover:opacity-100"
            :style="thumbStyle"
          ></div>
        </div>
      </div>

      <div class="flex select-none items-center justify-between px-3">
        <button v-if="narration" type="button" class="ico" aria-label="后退 15 秒" @click="audio.currentTime=Math.max(0,audio.currentTime-15)">−15</button>
        <button
          class="ico text-faint transition-colors hover:text-primary active:scale-95"
          type="button"
          v-if="!narration"
          :title="'播放模式：' + MODE_LABEL[mode]"
          aria-label="播放模式"
          @click="cycleMode"
        >
          <Repeat v-if="mode === 'list'" class="size-5" />
          <Repeat1 v-else-if="mode === 'one'" class="size-5 text-primary" />
          <Shuffle v-else class="size-5 text-primary" />
        </button>
        <button
          class="p-2 text-dim transition-colors hover:text-primary active:scale-95"
          type="button"
          :disabled="!!narration && !cur && !narration.hasPrev"
          :title="narration ? '上一章' : '上一首'"
          :aria-label="narration ? '上一章' : '上一首'"
          @click="prev"
        >
          <SkipBack class="size-7" />
        </button>
        <button
          class="flex size-12 items-center justify-center rounded-full transition-all duration-300 active:scale-95"
          :class="playing ? 'bg-primary text-on-primary' : 'bg-[var(--color-surface-muted)] text-primary'"
          type="button"
          :title="playing ? '暂停' : '播放'"
          :aria-label="playing ? '暂停' : '播放'"
          @click="toggle"
        >
          <Pause v-if="playing" class="size-7" />
          <Play v-else class="ml-0.5 size-7" />
        </button>
        <button
          class="p-2 text-dim transition-colors hover:text-primary active:scale-95"
          type="button"
          :disabled="!!narration && cur === list.length-1 && !narration.hasNext"
          :title="narration ? '下一章' : '下一首'"
          :aria-label="narration ? '下一章' : '下一首'"
          @click="next(false)"
        >
          <SkipForward class="size-7" />
        </button>
        <button v-if="narration" type="button" class="ico" aria-label="快进 15 秒" @click="audio.currentTime+=15">+15</button>
        <button
          class="ico text-faint transition-colors hover:text-primary active:scale-95"
          type="button"
          v-if="!narration"
          title="播放列表"
          aria-label="播放列表"
          @click="toggleDrawer('list')"
        >
          <ListMusic class="size-5" />
        </button>
      </div>

      <!-- 抽屉用 grid-rows 0fr→1fr 展开，高度自适应不用写死。
           这里走内联 style：Tailwind 的 grid-rows-[1fr] 在本项目分层下压不住默认值 -->
      <div
        class="grid transition-all duration-300 ease-out"
        :style="{ gridTemplateRows: drawer === 'lrc' ? '1fr' : '0fr', opacity: drawer === 'lrc' ? 1 : 0 }"
      >
        <div class="min-h-0 overflow-hidden">
          <div class="mx-3 mt-2 border-t border-line pt-2">
            <div
              ref="lrcBox"
              v-oscroll
              class="lrc-box relative flex h-48 flex-col items-center gap-2 overflow-y-auto scroll-smooth p-4 py-10 text-center"
              role="listbox"
              aria-label="歌词"
              @wheel="holdScroll"
              @touchstart="holdScroll"
            >
              <div v-if="!lrc.length" class="py-10 text-sm text-faint">暂无歌词</div>
              <div
                v-for="(l, i) in lrc"
                :key="i"
                :data-i="i"
                role="option"
                class="cursor-pointer py-1 text-sm transition-all duration-300 hover:text-primary"
                :class="i === lrcIdx ? 'text-[15px] font-bold text-primary' : 'text-faint'"
                @click="audio && (audio.currentTime = l.time)"
              >
                {{ l.text }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div
        class="grid transition-all duration-300 ease-out"
        :style="{ gridTemplateRows: drawer === 'list' ? '1fr' : '0fr', opacity: drawer === 'list' ? 1 : 0 }"
      >
        <div class="min-h-0 overflow-hidden">
          <div class="mx-3 mt-2 border-t border-line pt-2">
            <div
              v-oscroll
              class="lrc-box flex max-h-48 flex-col gap-1 overflow-y-auto pb-1 pr-1"
              role="listbox"
              aria-label="播放列表"
            >
              <div v-if="!list.length" class="py-6 text-center text-sm text-faint">暂无歌曲</div>
              <!-- 抽屉没打开就不渲染：列表里每首歌一张封面，187 条就是 187 个外部请求，
                   收起状态下也照样会把它们全下下来 -->
              <template v-if="drawer === 'list'">
                <button
                  v-for="(s, i) in list"
                  :key="i"
                  type="button"
                  class="group flex w-full cursor-pointer items-center gap-3 rounded-[10px] p-2 text-left transition-colors hover:bg-[var(--color-surface-muted)]"
                  :class="{ 'bg-[var(--color-surface-muted)]': i === cur }"
                  @click="pickSong(i)"
                >
                  <span
                    class="relative size-8 shrink-0 overflow-hidden rounded-[8px] bg-[var(--color-surface-strong)]"
                  >
                    <img
                      v-if="s.pic"
                      :src="s.pic"
                      :alt="s.name"
                      loading="lazy"
                      referrerpolicy="no-referrer"
                      class="h-full w-full object-cover"
                    />
                    <Music v-else class="absolute inset-0 m-auto size-4 text-primary opacity-40" />
                  </span>
                  <span class="min-w-0 flex-1">
                    <span
                      class="block truncate text-xs font-bold transition-colors"
                      :class="i === cur ? 'text-primary' : 'text-dim group-hover:text-primary'"
                      >{{ s.name }}</span
                    >
                    <span class="block truncate text-[10px] text-faint">{{ s.artist }}</span>
                  </span>
                </button>
              </template>
            </div>
          </div>
        </div>
      </div>

      <div
        v-if="loading"
        class="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-[14px] bg-[color-mix(in_oklch,var(--color-surface)_70%,transparent)] backdrop-blur-[2px]"
        aria-busy="true"
      >
        <Loader2 class="size-8 animate-spin text-primary" />
      </div>
    </div>
  </section>
</template>

<style scoped>
/* 封面旋转：Web Animations 太绕，直接 CSS 挂播放态 */
.spinning img {
  animation: disc 10s linear infinite;
}
@keyframes disc {
  to {
    transform: rotate(360deg);
  }
}

.bar:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 3px;
}

/* 播放时从封面附近升起的小音符 */
.note {
  position: absolute;
  z-index: 2;
  color: color-mix(in oklch, var(--color-primary) 72%, white);
  pointer-events: none;
  opacity: 0;
  animation-name: note-rise;
  animation-timing-function: ease-out;
  animation-iteration-count: infinite;
}
@keyframes note-rise {
  0% {
    transform: translate(0, 0) rotate(-6deg) scale(0.7);
    opacity: 0;
  }
  22% {
    opacity: 0.9;
  }
  100% {
    transform: translate(12px, -48px) rotate(11deg) scale(1);
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .note {
    animation: none;
    opacity: 0.75;
  }
}
</style>
