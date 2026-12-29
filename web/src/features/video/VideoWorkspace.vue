<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowLeft, ArrowUpDown, ChevronDown, ChevronUp, EyeOff, ListVideo, MoreHorizontal, Pin, PinOff, SkipForward, Tv, X } from 'lucide-vue-next'
import { useVideoCinema } from './useVideoCinema'
import { episodeLabel } from './videoQuality'

const props = defineProps<{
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
const settingsOpen = defineModel<boolean>('settingsOpen', { required: true })
const webFull = defineModel<boolean>('webFull', { required: true })
const sideTab = defineModel<'eps' | 'src'>('sideTab', { default: 'eps' })
const introOpen = ref(false)
const introLong = computed(() => (props.content?.length || 0) > 180)
const epsMenu = ref(false)
const {
  cinema, entry, main, side, drawerOpen, canPin, pinned, toolbar, clean,
  attachControls, enter, leave, closePanel, dismissFloating, toggleTab, openSources, togglePin, hideControls, wake, onPlayerClick,
} = useVideoCinema(sideTab, epsMenu, settingsOpen, webFull)
defineExpose({ closePanel, dismissFloating, openSources })
const epsDesc = ref(false)
const epList = ref<HTMLElement>()
const curEp = computed(() => props.episodes?.[props.epIndex])
const epEntries = computed(() => {
  const list = (props.episodes || []).map((e, i) => ({ e, i }))
  return epsDesc.value ? list.reverse() : list
})

watch(() => props.empty, empty => { if (empty && cinema.value) leave() })
watch([drawerOpen, sideTab, epsDesc], () => {
  if (drawerOpen.value && sideTab.value === 'eps') void locateCurrent(false)
})
watch(sideTab, () => { epsMenu.value = false })
watch(() => props.content, () => { introOpen.value = false })
watch(() => props.epIndex, () => { void locateCurrent(false) }, { immediate: true })
async function locateCurrent(smooth: boolean) {
  epsMenu.value = false
  await nextTick()
  if (!cinema.value || (drawerOpen.value && sideTab.value === 'eps')) {
    epList.value?.querySelector('.ep.on')?.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'instant' })
  }
}

function choose(index: number) {
  epsMenu.value = false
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
      <button v-if="!empty" ref="entry" class="btn btn-ghost btn-sm ml-auto v-enter-cinema" @click="enter">
        <Tv class="size-4" />影院模式
      </button>
    </div>

    <slot v-if="!cinema" name="notice" />
    <div v-if="!empty" class="v-grid">
      <!-- 播放器列 -->
      <div ref="main" class="v-main" :tabindex="cinema ? -1 : undefined" @click.capture="onPlayerClick">
        <slot name="player" />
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

      <aside id="v-playlist" ref="side" class="v-side" :class="{ open: drawerOpen }" :inert="cinema && !drawerOpen" aria-label="选集与换源">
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

          <div v-show="sideTab === 'eps'">
            <div class="v-subbar">
              <span class="v-subinfo">
                <template v-if="episodes">
                  {{ hasMore ? '已加载' : '共' }} {{ episodes.length }} 集<template v-if="curEp"> · 当前 {{ curEp.name }}</template>
                </template>
                <template v-else>选集</template>
                <span v-if="mode" class="v-mode" :class="mode">{{ modeLabel || (mode === 'direct' ? '直连' : '代理') }}</span>
              </span>
              <div class="v-subactions">
                <button
                  class="v-ico"
                  type="button"
                  :aria-label="epsDesc ? '改为正序' : '改为倒序'"
                  :title="epsDesc ? '当前倒序，点击改正序' : '当前正序，点击改倒序'"
                  @click="epsDesc = !epsDesc"
                >
                  <ArrowUpDown class="size-4" />
                </button>
                <div class="v-menu-wrap">
                  <button
                    class="v-ico"
                    type="button"
                    aria-label="更多选集操作"
                    :aria-expanded="epsMenu"
                    @click="epsMenu = !epsMenu"
                  >
                    <MoreHorizontal class="size-4" />
                  </button>
                  <div v-if="epsMenu" class="v-menu">
                    <button type="button" :disabled="epIndex < 0" @click="locateCurrent(true)">定位当前集</button>
                    <button type="button" :disabled="!episodes?.length" @click="choose(0)">从第一集播放</button>
                  </div>
                </div>
              </div>
            </div>

            <div v-if="!episodes" class="skel h-40"></div>
            <div v-else-if="!episodes.length" class="empty !py-8">没有播放地址</div>
            <div v-else ref="epList" v-oscroll class="v-eps">
              <button
                v-for="{ e, i } in epEntries"
                :key="i"
                class="ep"
                :class="{ on: i === epIndex }"
                :title="e.title || e.name"
                @click="choose(i)"
              >
                {{ episodeLabel(e.name, i) }}
              </button>
              <slot name="after-episodes" />
            </div>
          </div>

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
