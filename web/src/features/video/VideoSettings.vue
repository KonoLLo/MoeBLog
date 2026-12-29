<script setup lang="ts">
import { nextTick, ref, watch, watchEffect } from 'vue'
import { X } from 'lucide-vue-next'
import type { useVideoPlayer } from './useVideoPlayer'
import VideoExtras from './VideoExtras.vue'

type Player = ReturnType<typeof useVideoPlayer>
type SettingsPlayer = Pick<Player,
  'autoNext' | 'skipStart' | 'skipEnd' | 'seekStep' | 'bufferMode' | 'webFull' | 'settingsOpen' | 'showDiagnostics' |
  'stats' | 'metrics' | 'video' | 'mode' | 'episodeKey' | 'localChange' | 'embeddedActive' | 'playerBox' | 'failure'
> & Partial<Pick<Player, 'direct' | 'copyLink'>>
const props = defineProps<{ player: SettingsPlayer; privateLibrary?: boolean }>()
const {
  autoNext, skipStart, skipEnd, seekStep, bufferMode, webFull, settingsOpen, showDiagnostics,
  stats, metrics, video, mode, direct = ref(''), episodeKey, localChange, embeddedActive, copyLink = async () => '', playerBox, failure,
} = props.player
const sections = ['播放', '字幕与外播', '诊断', '选集', '换源'] as const
const section = ref<typeof sections[number]>('播放')
const panel = ref<HTMLElement>()
defineExpose({ showEpisodes() { section.value = '选集' } })
watchEffect(() => { showDiagnostics.value = settingsOpen.value && section.value === '诊断' })
watch(settingsOpen, async open => {
  await nextTick()
  if (open) panel.value?.focus({ preventScroll: true })
  else playerBox.value?.parentElement?.querySelector<HTMLElement>('.shaka-overflow-menu-button, .v-settings-trigger')?.focus({ preventScroll: true })
})

function toggleWebFull() {
  webFull.value = !webFull.value
  settingsOpen.value = false
}

function moveFocus(event: KeyboardEvent) {
  const controls = Array.from(panel.value?.querySelectorAll<HTMLElement>('button:enabled, input:enabled, select:enabled, a[href]') || [])
    .filter(el => el.getClientRects().length)
  const i = controls.indexOf(document.activeElement as HTMLElement)
  if (event.shiftKey && i <= 0) {
    event.preventDefault()
    controls.at(-1)?.focus()
  } else if (!event.shiftKey && i === controls.length - 1) {
    event.preventDefault()
    controls[0]?.focus()
  }
}
</script>

<template>
  <!-- 与 Shaka 容器同级，切换线路或关闭设置不会卸载本地字幕。 -->
  <div v-show="settingsOpen" class="vs-backdrop" @click.self="settingsOpen = false">
    <section ref="panel" role="dialog" aria-modal="true" aria-label="播放设置与诊断" tabindex="-1" class="vs-panel"
      @keydown.stop @keydown.esc.prevent="settingsOpen = false" @keydown.tab="moveFocus">
      <header class="vs-head">
        <button v-for="name in sections" :key="name" type="button" :aria-pressed="section === name" @click="section = name">
          <template v-if="name === '字幕与外播'">字幕<span v-if="!privateLibrary" class="vs-external">与外播</span></template>
          <template v-else>{{ name }}</template>
        </button>
        <button class="vs-close" type="button" aria-label="关闭播放设置" @click="settingsOpen = false"><X class="size-4" /></button>
      </header>
      <div v-show="section === '播放'" class="vs-body">
        <label class="vs-row">自动连播<input v-model="autoNext" type="checkbox" role="switch"></label>
        <label class="vs-row">跳片头（秒）<input v-model.number.lazy="skipStart" type="number" min="0" max="600"></label>
        <label class="vs-row">跳片尾（秒）<input v-model.number.lazy="skipEnd" type="number" min="0" max="600" :disabled="!autoNext"></label>
        <p class="vs-note">{{ privateLibrary ? '片头片尾仅在本次播放期间按剧记忆。' : '片头片尾按剧记忆，关闭连播后保留片尾。' }}</p>
        <label class="vs-row">手机双击跳转（秒）<input v-model.number.lazy="seekStep" type="number" min="1" max="120"></label>
        <label class="vs-row">缓冲目标
          <select v-model.number="bufferMode">
            <option :value="0">自动</option>
            <option v-for="sec in [15,30,60,120]" :key="sec" :value="sec">{{ sec }} 秒</option>
          </select>
        </label>
        <p class="vs-note">适用于 Shaka 加载的 HLS 和 DASH 分片。</p>
        <button type="button" class="vs-web" @click="toggleWebFull">{{ webFull ? '退出网页全屏' : '网页全屏' }}</button>
      </div>
      <div v-show="section === '字幕与外播'" class="vs-body">
        <VideoExtras :video="video" :direct="privateLibrary ? '' : direct" :episode-key="episodeKey" :embedded-active="embeddedActive"
          :copy-link="copyLink" @local-change="localChange" />
      </div>
      <div v-show="section === '诊断'" class="vs-body">
        <div class="vs-row"><b>Shaka Player</b>{{ mode === 'direct' ? '直连播放' : mode === 'proxy' ? '经代理播放' : failure ? '播放失败' : '等待播放' }}</div>
        <p v-if="stats || failure" class="vs-note">{{ failure || stats }}</p>
        <dl>
          <template v-for="(value, label) in metrics" :key="label">
            <div v-if="value" class="vs-row"><dt>{{ label }}</dt><dd>{{ value }}</dd></div>
          </template>
        </dl>
      </div>
      <div v-if="settingsOpen && section === '选集'" class="vs-body vs-tools">
        <slot name="episodes" />
      </div>
      <div v-if="settingsOpen && section === '换源'" class="vs-body vs-tools">
        <slot name="sources" />
      </div>
    </section>
  </div>
</template>

<style>
.vs-backdrop {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  justify-content: flex-end;
  align-items: flex-end;
  padding: 8px;
  background: rgb(0 0 0 / 18%);
}
.vs-panel {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  width: min(340px, 100%);
  max-height: 100%;
  container-type: inline-size;
  border-radius: 14px;
  color-scheme: dark;
  color: #fff;
  background: rgb(22 23 29 / 96%);
  box-shadow: 0 6px 30px rgb(0 0 0 / 24%);
  font-size: 13px;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
  outline: none;
}
.vs-head, .vs-row, .vs-links {
  display: flex;
  gap: 8px;
  align-items: center;
}
.vs-head {
  flex: none;
  padding: 4px 8px;
  gap: 2px;
  border-bottom: 1px solid #ffffff1c;
}
.vs-panel :where(.vs-head,.vs-body:not(.vs-tools)) :is(button, a, input:not([type=checkbox]), select) {
  min-height: 34px;
  padding: 5px 10px;
  background: #ffffff16;
  border-radius: 8px;
  color: inherit;
  font: inherit;
  flex-shrink: 0;
}
.vs-panel :is(button, input):disabled { opacity: .45; }
.vs-panel :where(.vs-head,.vs-body:not(.vs-tools)) :is(button:enabled, a):hover { background: #ffffff24; }
.vs-panel :focus-visible { outline: 2px solid #b4dafe; outline-offset: 1px; }
.vs-panel .vs-head button { padding-inline: 8px; white-space: nowrap; color: #c4c6ce; background: transparent; }
.vs-panel .vs-head [aria-pressed=true] { background: #ffffff20; color: white; font-weight: 650; }
.vs-close { margin-left: auto; }
@container (max-width: 318px) {
  .vs-external { display: none; }
  .vs-panel .vs-head button { padding-inline: 5px; }
}
@container (max-width: 245px) {
  .vs-head { overflow-x: auto; padding-inline: 3px; }
}
.vs-body {
  padding: 6px 16px 14px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.vs-tools { padding: 10px 12px 14px; max-height: min(calc(100dvh - 64px), 420px); }
.vs-row { justify-content: space-between; min-height: 42px; }
.vs-row dd { text-align: right; overflow-wrap: anywhere; }
.vs-row dt { flex-shrink: 0; color: #c4c6ce; }
.vs-row input[type=checkbox] { width: 18px; height: 18px; accent-color: #92d9c0; margin-right: 8px; }
.vs-row input[type=number], .vs-row select { width: 94px; }
.vs-row option { background: #22242a; }
.vs-note { font-size: 12px; color: #bec0cb; margin: 4px 0 8px; }
.vs-links { margin: 12px 0; flex-wrap: wrap; }
.vs-web { width: 100%; }
:fullscreen .vs-web { display: none; }
@media (max-width: 640px) {
  .vs-backdrop { padding: 0; }
  .vs-panel { border-radius: 10px; }
  .vs-row { min-height: 46px; }
  .vs-panel input[type=number] { font-size: 16px; }
}
</style>
