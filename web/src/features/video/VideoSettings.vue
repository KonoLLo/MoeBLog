<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch, watchEffect } from 'vue'
import { Activity, Camera, ChartNoAxesColumn, ChevronLeft, ChevronRight, ExternalLink, X } from 'lucide-vue-next'
import { toast } from '@/lib/toast'
import type { CinemaControls, PlayerAction } from './shakaSession'
import type { useVideoPlayer } from './useVideoPlayer'
import VideoExtras from './VideoExtras.vue'

type Player = ReturnType<typeof useVideoPlayer>
type SettingsPlayer = Pick<Player,
  'autoNext' | 'skipStart' | 'skipEnd' | 'seekStep' | 'bufferMode' | 'webFull' | 'settingsOpen' | 'showDiagnostics' |
  'stats' | 'metrics' | 'video' | 'mode' | 'episodeKey' | 'localChange' | 'embeddedActive' | 'playerBox' | 'failure'
> & Partial<Pick<Player, 'direct' | 'copyLink'>>
const props = defineProps<{ player: SettingsPlayer; privateLibrary?: boolean; controls?: CinemaControls | null }>()
const {
  autoNext, skipStart, skipEnd, seekStep, bufferMode, webFull, settingsOpen, showDiagnostics,
  stats, metrics, video, mode, direct = ref(''), episodeKey, localChange, embeddedActive, copyLink = async () => '', playerBox, failure,
} = props.player
const sections = ['播放', '字幕', '选集', '换源', '更多'] as const
type Section = typeof sections[number] | '外播'
const section = ref<Section>('播放')
const heading = computed(() => ({
  '播放': '播放偏好', '字幕': '字幕', '选集': '选集', '换源': props.privateLibrary ? '版本与音轨' : '换源',
  '更多': '更多功能', '外播': '外部播放与复制链接',
})[section.value])
// 未就绪或加载失败时才通过独立设置按钮进入，保留完整导航。
const fallback = ref(false)
const panel = ref<HTMLElement>()
const pinned = ref<'播放统计信息' | '播放诊断' | null>(null)
const anchor = ref('gear')
const tracks = computed(() => props.controls?.subtitles.value || [])
const activeTrack = computed(() => tracks.value.find(t => t.active)?.id ?? -1)
const info = computed(() => Object.entries(metrics.value ?? {}).filter(([, value]) => !!value))
function open(name: Section, trigger?: Event) {
  if (trigger) {
    props.controls?.closeMenus()
    if (settingsOpen.value && section.value === name) {
      settingsOpen.value = false
      return
    }
  }
  anchor.value = trigger ? name === '字幕' ? 'sub' : name === '选集' ? 'eps' : 'src' : 'gear'
  section.value = name
  settingsOpen.value = true
}
function action(name: PlayerAction) {
  switch (name) {
    case 'moe_sub': return open('字幕')
    case 'moe_play': return open('播放')
    case 'moe_more': return open('更多')
    case 'moe_diagnose':
    case 'moe_stats': {
      const title = name === 'moe_stats' ? '播放统计信息' : '播放诊断'
      pinned.value = pinned.value === title ? null : title
      settingsOpen.value = false
      return
    }
    case 'moe_external': if (!props.privateLibrary) open('外播'); return
    case 'moe_copy':
      if (!props.privateLibrary) void copyLink('direct').then(message => toast(message, 'info'))
  }
}
function saveFrame() {
  try {
    if (props.controls?.saveFrame()) {
      settingsOpen.value = false
      return
    }
  } catch { /* 跨域直连视频可能禁止读取画面 */ }
  toast('当前视频无法保存画面', 'info')
}
defineExpose({ open, action, section, openFallback() { fallback.value = true; open('播放') } })
watchEffect(() => { showDiagnostics.value = !!pinned.value })
onBeforeUnmount(() => { showDiagnostics.value = false })
watch(section, () => { panel.value?.querySelectorAll('.vs-body').forEach(el => { el.scrollTop = 0 }) }, { flush: 'post' })
watch(settingsOpen, async open => {
  const restore = panel.value?.contains(document.activeElement)
  if (!open) {
    section.value = '播放'
    fallback.value = false
  }
  await nextTick()
  if (open) panel.value?.focus({ preventScroll: true })
  else if (restore && !props.controls?.menuOpen()) {
    const target = { sub: '.v-subtitle', eps: '.v-cinema-eps', src: '.v-cinema-src' }[anchor.value] || '.shaka-overflow-menu-button'
    const parent = playerBox.value?.parentElement
    const trigger = parent?.querySelector<HTMLElement>(target)
    const button = trigger?.offsetWidth ? trigger : parent?.querySelector<HTMLElement>('.v-settings-trigger, .shaka-overflow-menu-button')
    button?.focus({ preventScroll: true })
  }
})

function toggleWebFull() {
  webFull.value = !webFull.value
  settingsOpen.value = false
}

</script>

<template>
  <aside v-if="pinned && (video || pinned === '播放诊断')" class="vs-stats" :aria-label="pinned">
    <button type="button" :aria-label="'关闭' + pinned" @click="pinned = null"><X :size="16" /></button>
    <strong>{{ pinned }}</strong>
    <template v-if="pinned === '播放诊断'">
      <p>Shaka Player · {{ failure ? '播放失败' : mode === 'direct' ? '直连播放' : mode === 'proxy' ? '经代理播放' : '等待播放' }}</p>
      <p v-if="failure">{{ failure }}</p>
    </template>
    <p v-if="stats">{{ stats }}</p>
    <dl><div v-for="[key, value] in info" :key="key"><dt>{{ key }}</dt><dd>{{ value }}</dd></div></dl>
  </aside>
  <!-- 与 Shaka 容器同级，切换线路或关闭设置不会卸载本地字幕。 -->
  <div v-show="settingsOpen" class="vs-backdrop" :class="{ 'vs-fallback': fallback }" @click.self="settingsOpen = false">
    <section ref="panel" role="dialog" :aria-label="heading" tabindex="-1" class="vs-panel"
      :style="{ '--anchor-right': 'var(--' + anchor + '-right, 8px)' }"
      @keydown.stop @keydown.esc.prevent="settingsOpen = false">
      <header class="vs-head">
        <template v-if="fallback">
          <button v-for="name in sections" :key="name" type="button" :aria-pressed="section === name" @click="section = name">
            {{ privateLibrary && name === '换源' ? '版本' : name }}
          </button>
        </template>
        <template v-else>
          <button v-if="section === '外播'" type="button" aria-label="返回更多功能" @click="open('更多')"><ChevronLeft :size="18" /></button>
          <strong>{{ heading }}</strong>
        </template>
        <button class="vs-close" type="button" aria-label="关闭播放设置" @click="settingsOpen = false"><X class="size-4" /></button>
      </header>
      <div v-show="section === '播放'" class="vs-body">
        <label class="vs-row">自动连播<input v-model="autoNext" type="checkbox" role="switch"></label>
        <label class="vs-row">跳片头（秒）<input v-model.number.lazy="skipStart" type="number" min="0" max="600"></label>
        <label class="vs-row">跳片尾（秒）<input v-model.number.lazy="skipEnd" type="number" min="0" max="600" :disabled="!autoNext"></label>
        <p class="vs-note">{{ privateLibrary ? '片头片尾仅在本次播放期间按剧记忆。' : '片头片尾按剧记忆，关闭连播后保留片尾。' }}</p>
        <button type="button" class="vs-web" @click="toggleWebFull">{{ webFull ? '退出网页全屏' : '网页全屏' }}</button>
      </div>
      <div v-show="section === '更多'" class="vs-body">
        <label class="vs-row">手机双击跳转（秒）<input v-model.number.lazy="seekStep" type="number" min="1" max="120"></label>
        <label class="vs-row">缓冲目标
          <select v-model.number="bufferMode">
            <option :value="0">自动</option>
            <option v-for="sec in [15,30,60,120]" :key="sec" :value="sec">{{ sec }} 秒</option>
          </select>
        </label>
        <p class="vs-note">适用于 Shaka 加载的 HLS 和 DASH 分片。</p>
        <button v-if="!privateLibrary && direct" class="vs-action" @click="section = '外播'"><ExternalLink :size="16" />外部播放与复制链接<ChevronRight :size="16" /></button>
        <button class="vs-action" :disabled="!video" @click="saveFrame"><Camera :size="16" />保存当前画面</button>
        <button class="vs-action" :disabled="!video" @click="action('moe_stats')"><ChartNoAxesColumn :size="16" />{{ pinned === '播放统计信息' ? '隐藏' : '显示' }}播放统计信息</button>
        <button class="vs-action" @click="action('moe_diagnose')"><Activity :size="16" />{{ pinned === '播放诊断' ? '隐藏' : '显示' }}播放诊断</button>
      </div>
      <div v-show="section === '字幕' || section === '外播'" class="vs-body">
        <label v-if="section === '字幕' && tracks.length" class="vs-row">内置字幕
          <select :value="activeTrack" @change="controls?.selectSubtitle(Number(($event.target as HTMLSelectElement).value))">
            <option :value="-1">关闭</option>
            <option v-for="t in tracks" :key="t.id" :value="t.id">{{ t.label || t.language || '字幕 ' + t.id }}</option>
          </select>
        </label>
        <button v-if="privateLibrary && section === '字幕'" class="vs-action" @click="section = '换源'">Emby 服务端字幕<ChevronRight :size="16" /></button>
        <VideoExtras :video="video" :direct="privateLibrary ? '' : direct" :episode-key="episodeKey" :embedded-active="embeddedActive"
          :copy-link="copyLink" :external-only="section === '外播'" @local-change="localChange" />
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
  inset: 6px 0 var(--menu-bottom, 6px);
  z-index: 10;
}
.vs-backdrop.vs-fallback { bottom: 6px; }
.vs-panel {
  position: absolute;
  bottom: 0;
  right: clamp(6px, var(--anchor-right), 100% - 346px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  width: min(340px, 100% - 12px);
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
.vs-head strong { padding-left: 6px; font-size: 14px; }
@container (max-width: 318px) {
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
.vs-panel .vs-body button.vs-action {
  display: flex; width: 100%; align-items: center; gap: 10px;
  min-height: 40px; background: transparent; padding-inline: 4px;
}
.vs-action svg:last-child { margin-left: auto; }
.vs-stats {
  position: absolute; z-index: 4;
  top: max(8px, env(safe-area-inset-top)); left: max(8px, env(safe-area-inset-left));
  padding: 9px 12px; border-radius: 10px; width: min(310px, 70%);
  max-height: calc(100% - 72px); overflow: auto; overscroll-behavior: contain;
  background: #10141de8; color: white; font: 12px/1.55 var(--font-ui);
  font-variant-numeric: tabular-nums; user-select: text;
}
.vs-stats button { float: right; position: sticky; top: 0; padding: 7px; border-radius: 50%; background: #252c38; }
.vs-stats p { color: #d2dbe7; margin: 4px 0; }
.vs-stats dl div { display:flex; gap: 10px; justify-content:space-between; }
.vs-stats dt { flex:none; color:#bacbdb; }
.vs-stats dd { overflow-wrap:anywhere; text-align:right; }
.cinema .player:not(:fullscreen,.v-web-full) .vs-stats { top: calc(var(--cinema-top) + 48px); max-height: calc(100% - 130px); }
.v-work:is(.is-clean,.has-player-panel) .vs-stats,
.player:has(.video-touch-locked, .shaka-overflow-menu:not(.shaka-hidden), .shaka-settings-menu:not(.shaka-hidden), .shaka-context-menu:not(.shaka-hidden)) .vs-stats { display:none; }
:fullscreen .vs-web { display: none; }
@media (max-width: 640px) {
  .player:not(:fullscreen,.v-web-full) .vs-stats { left: 8px; top: 4px; }
  .v-work:not(.cinema) .player:not(:fullscreen,.v-web-full) .vs-stats {
    width: min(310px, 100% - 16px); max-height: calc(100% - var(--menu-bottom, 56px) - 8px);
    padding: 6px 10px; line-height: 1.35;
  }
  .vs-stats button { padding: 10px; }
  .vs-panel { border-radius: 10px; }
  .vs-body { padding: 4px 10px 8px; }
  .vs-row { min-height: 46px; }
  .vs-panel input[type=number] { font-size: 16px; }
  .vs-panel :is(.vs-head button,.vs-body button.vs-action,.vs-body input[type=number],.vs-body select) { min-height: 44px; }
  .vs-head { justify-content:space-between; }
  .vs-panel .vs-head button { padding-inline:4px; min-width:40px; }
  .vs-close { margin-left:0; }
}
</style>
