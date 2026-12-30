<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowLeft, ChevronDown, ChevronUp, EyeOff, ListVideo, Pin, PinOff, SkipForward, Tv, X } from 'lucide-vue-next'
import { useVideoCinema } from './useVideoCinema'
import VideoEpisodes from './VideoEpisodes.vue'
import VideoSettings from './VideoSettings.vue'

const props = defineProps<{
  player: InstanceType<typeof VideoSettings>['$props']['player']
  privateLibrary?: boolean
  title: string
  episodes?: { name: string; title?: string }[]
  epIndex: number
  content?: string | null
  sourceCount: number
  sourceLabel?: string
  mode?: string
  modeLabel?: string
  empty?: boolean
  hasMore?: boolean
}>()
const emit = defineEmits<{ back: []; select: [index: number] }>()
const { settingsOpen, webFull } = props.player
const sideTab = defineModel<'eps' | 'src'>('sideTab', { default: 'eps' })
const introOpen = ref(false)
const introLong = computed(() => (props.content?.length || 0) > 180)
const epsMenu = ref(false)
const controls = useVideoCinema(sideTab, epsMenu, settingsOpen, webFull)
const {
  cinema, drawerOpen, canPin, pinned, toolbar, clean,
  attachControls, enter, leave, closePanel, dismissFloating, toggleTab, openSources, togglePin, hideControls, wake, onPlayerClick,
} = controls
const settings = ref<InstanceType<typeof VideoSettings>>()
function showEpisodes() {
  sideTab.value = 'eps'
  if (settingsOpen.value) settings.value?.showEpisodes()
}
defineExpose({ closePanel, dismissFloating, openSources, showEpisodes })
const epsDesc = ref(false)
const curEp = computed(() => props.episodes?.[props.epIndex])
const episodeProps = computed(() => ({
  episodes: props.episodes, epIndex: props.epIndex, mode: props.mode,
  modeLabel: props.modeLabel, hasMore: props.hasMore,
}))

watch(() => props.empty, empty => { if (empty && cinema.value) leave() })
watch(sideTab, () => { epsMenu.value = false })
watch(() => props.content, () => { introOpen.value = false })

function choose(index: number) {
  settingsOpen.value = false
  dismissFloating()
  emit('select', index)
}
</script>

<template>
  <div class="v-work" :class="{ cinema, 'is-pinned': pinned, 'is-clean': clean }" @cinema-controls="attachControls">
    <div v-if="!cinema" class="v-topbar">
      <button class="btn btn-ghost btn-sm" @click="emit('back')"><ArrowLeft class="size-4" />返回</button>
      <h1 class="v-title">{{ title }}</h1>
      <slot name="metadata" />
      <button v-if="!empty" :ref="controls.entry" class="btn btn-ghost btn-sm ml-auto v-enter-cinema" @click="enter">
        <Tv class="size-4" />影院模式
      </button>
    </div>

    <slot v-if="!cinema" name="notice" />
    <div v-if="!empty" class="v-grid">
      <!-- 播放器列 -->
      <div :ref="controls.main" class="v-main" :tabindex="cinema ? -1 : undefined" @click.capture="onPlayerClick">
        <div class="player" :class="{ 'v-web-full': webFull }">
          <slot name="player" />
          <button v-if="webFull" class="v-exit" @click="webFull = false">退出网页全屏</button>
          <VideoSettings v-if="episodes" ref="settings" :player="player" :private-library="privateLibrary">
            <template #episodes>
              <VideoEpisodes v-bind="episodeProps" active v-model:descending="epsDesc" @select="choose">
                <slot name="after-episodes" />
              </VideoEpisodes>
            </template>
            <template #sources><slot name="sources" /></template>
          </VideoSettings>
        </div>
        <div v-if="cinema && !settingsOpen && !webFull" class="v-cinema-top">
          <button type="button" class="v-cinema-exit" aria-label="退出影院" title="退出影院 (Esc)" @click="leave">
            <ArrowLeft :size="21" />
          </button>
          <h1 class="v-cinema-title">
            <strong>{{ title }}</strong>
            <span v-if="curEp">{{ curEp.name }}<template v-if="curEp.title && curEp.title !== curEp.name"> · {{ curEp.title }}</template></span>
          </h1>
          <span v-if="sourceLabel" class="v-cinema-signal">{{ sourceLabel }}</span>
          <Teleport :to="toolbar || 'body'" :disabled="!toolbar">
            <div class="v-cinema-actions" @click.stop @dblclick.stop>
              <button v-if="toolbar && epIndex >= 0 && episodes?.[epIndex + 1]" class="v-cinema-next" type="button"
                aria-label="下一集" title="下一集" @click="choose(epIndex + 1)"><SkipForward :size="18" /></button>
              <button type="button" class="v-cinema-eps" :aria-expanded="drawerOpen && sideTab === 'eps'"
                aria-controls="v-playlist" @click="toggleTab('eps')"><ListVideo :size="18" />选集</button>
              <button type="button" class="v-cinema-src" :aria-expanded="drawerOpen && sideTab === 'src'"
                aria-controls="v-playlist" @click="toggleTab('src')">换源</button>
            </div>
          </Teleport>
          <button class="v-cinema-hide" type="button" aria-label="隐藏控件" title="隐藏控件" @click="hideControls">
            <EyeOff :size="18" />
          </button>
        </div>
        <button v-if="clean" type="button" class="v-cinema-wake" aria-label="显示控件" @click="wake"
          @pointermove="($event.pointerType === 'mouse' && ($event.movementX || $event.movementY)) && wake()" />
        <div v-else-if="cinema && drawerOpen && !pinned" class="v-cinema-outside" @click="closePanel" />
        <section v-if="!cinema && content" class="card v-intro">
          <h2 class="h-sec mb-3">简介</h2>
          <p :class="{ 'line-clamp-3': introLong && !introOpen }">{{ content }}</p>
          <button v-if="introLong" class="v-more" @click="introOpen = !introOpen">
            {{ introOpen ? '收起' : '展开' }}
            <ChevronUp v-if="introOpen" class="size-3.5" />
            <ChevronDown v-else class="size-3.5" />
          </button>
        </section>
      </div>

      <aside id="v-playlist" :ref="controls.side" class="v-side" :class="{ open: drawerOpen }" :inert="cinema && !drawerOpen" aria-label="选集与换源">
        <!-- 选集和换源合成一张卡：等宽页签 + 子行操作 + 按钮网格 -->
        <section class="card v-panel">
          <div class="v-panel-bar">
            <div class="v-tabs" role="tablist" aria-label="选集与换源">
              <button type="button" role="tab" :aria-selected="sideTab === 'eps'"
                :class="{ on: sideTab === 'eps' }" @click="sideTab = 'eps'">
                选集 <span class="v-tab-count">{{ episodes?.length || 0 }}</span>
              </button>
              <button type="button" role="tab" :aria-selected="sideTab === 'src'"
                :class="{ on: sideTab === 'src' }" @click="sideTab = 'src'">
                换源 <span class="v-tab-count">{{ sourceCount }}</span>
              </button>
            </div>
            <template v-if="cinema">
              <button v-if="canPin" type="button" class="v-ico v-cinema-pin" :aria-pressed="pinned" @click="togglePin"
                :aria-label="pinned ? '取消固定' : '固定到右侧'" :title="pinned ? '取消固定' : '固定到右侧'">
                <PinOff v-if="pinned" :size="17" /><Pin v-else :size="17" />
              </button>
              <button type="button" class="v-ico v-cinema-close" aria-label="收起面板" title="收起面板" @click="closePanel"><X :size="19" /></button>
            </template>
          </div>

          <VideoEpisodes v-show="sideTab === 'eps'" v-bind="episodeProps" v-model:descending="epsDesc"
            v-model:menu="epsMenu" :active="sideTab === 'eps' && (!cinema || drawerOpen) && !settingsOpen" @select="choose">
            <slot name="after-episodes" />
          </VideoEpisodes>

          <div v-show="sideTab === 'src'">
            <slot name="sources" />
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>

<style src="./video.css"></style>
<style src="./videoCinema.css"></style>
<style>
body:has(.v-web-full) { overflow: hidden; }
/* 苹果触屏设备沿用内联播放，避免出现两套控件。 */
video[data-inline-player="true"]:not([controls])::-webkit-media-controls {
  display: none !important;
}
video[data-inline-player="true"]:not([controls])::-webkit-media-controls-start-playback-button {
  display: none !important;
}
</style>
