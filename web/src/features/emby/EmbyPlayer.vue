<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Loader2, Play, RotateCcw, SlidersHorizontal } from 'lucide-vue-next'
import { RequestScope } from '@/lib/abort'
import { toast } from '@/lib/toast'
import VideoWorkspace from '@/features/video/VideoWorkspace.vue'
import { useEmbySettings } from './useEmbySettings'
import { useEmbyEpisodes } from './useEmbyEpisodes'
import EmbyFollow from './EmbyFollow.vue'
import type { EmbyFollows } from './follows'
import type { ShakaSession } from '@/features/video/shakaSession'
import type { EmbyClient } from './client'
import type { EmbyItem } from './catalog'
import { negotiate, type MediaSource, type MediaStream, type PlaybackChoice, type PlaybackPlan } from './playback'
import { secondsFromTicks, trackPlayback } from './progress'

const props = defineProps<{ client: EmbyClient; follows: EmbyFollows; item: EmbyItem; serverName?: string }>()
const emit = defineEmits<{ back: [] }>()
const box = ref<HTMLDivElement>()
const episodes = useEmbyEpisodes(props.client, props.item)
const { current, items, busy, error, hasMore } = episodes
const followItem = computed(() => current.value.SeriesId ? current.value : { ...current.value, SeriesId: episodes.series.value })
const epIndex = computed(() => items.value.findIndex(e => e.Id === current.value.Id))
const epLabels = computed(() => items.value.map((e,i) => ({
  name: e.Type === 'Episode' ? '第' + (e.IndexNumber ?? (i + 1)) + '集' : '正片', title: e.Name,
})))
const sideTab = ref<'eps' | 'src'>('eps')
const workspace = ref<InstanceType<typeof VideoWorkspace>>()
const scope = new RequestScope()
const phase = ref<'loading' | 'ready' | 'blocked' | 'ended' | 'error'>('loading')
const problem = ref('')
const sources = shallowRef<MediaSource[]>([])
const choice = shallowRef<PlaybackChoice>({})
const method = ref<PlaybackPlan['method']>()
const source = computed(() => sources.value.find(entry => entry.Id === choice.value.sourceId))
const audio = computed(() => source.value?.MediaStreams.filter(track => track.Type === 'Audio') || [])
const subtitles = computed(() => source.value?.MediaStreams.filter(track => track.Type === 'Subtitle') || [])
const title = computed(() => {
  const item = current.value
  return item.SeriesName && item.ParentIndexNumber != null
    ? item.SeriesName + ' · 第 ' + item.ParentIndexNumber + ' 季' : item.Name
})
function trackLabel(track: MediaStream) {
  return track.DisplayTitle || track.Title || [track.DisplayLanguage || track.Language, track.Codec].filter(Boolean).join(' · ')
    || `轨道 ${track.Index}`
}

let offset = secondsFromTicks(current.value.UserData?.PlaybackPositionTicks)
let session: ShakaSession | undefined
let dispose: (() => Promise<unknown>) | undefined
let stopping: Promise<unknown> = Promise.resolve()
let closed = false
const settings = useEmbySettings(() => session, box, problem, () => current.value.SeriesId || current.value.Id, () => current.value.Id)
const { bind, seekStep, player, startAt } = settings
const { settingsOpen } = player
const modeLabel = computed(() => method.value === 'DirectStream' ? '直连' : 'HLS')
const positions = new Map<string, number>()

// 先截取旧视频的进度并停止上报，再交给 Shaka 释放元素。
function release() {
  scope.abort()
  if (dispose) {
    stopping = dispose()
    dispose = undefined
  }
  settings.reset()
  session?.destroy()
  session = undefined
  return stopping
}

function stop() {
  closed = true
  return release()
}
defineExpose({ stop })
onBeforeUnmount(stop)

function fail(message: string) {
  void release()
  problem.value = message
  phase.value = 'error'
}

function playbackFailed(signal: AbortSignal) {
  if (signal.aborted) return
  if (method.value === 'DirectStream') {
    toast('原画播放失败，正在切换兼容模式')
    void play({ ...choice.value, compatible: true })
  } else {
    fail('兼容播放失败，请检查网络和 Emby 转码权限，或选择其他版本。')
  }
}

async function resume() {
  const signal = scope.signal
  if (!session || !signal) return
  try {
    await session.video.play()
  } catch (error) {
    if (signal.aborted) return
    if (error instanceof Error && error.name === 'NotAllowedError') phase.value = 'blocked'
    else if (!(error instanceof Error && error.name === 'AbortError')) playbackFailed(signal)
  }
}

async function play(next: PlaybackChoice, position = offset) {
  if (closed) return
  const previous = release()
  const signal = scope.next()
  offset = position
  phase.value = 'loading'
  problem.value = ''
  choice.value = next
  method.value = undefined
  await previous
  if (signal.aborted) return
  let plan: PlaybackPlan
  try {
    plan = await negotiate(props.client, current.value.Id, next, signal)
  } catch (error) {
    if (signal.aborted) return
    // 仅呈现本地文案。播放器或网络异常可能带有完整媒体地址。
    const reason = error instanceof Error ? error.message : ''
    if (reason.includes('图形字幕')) fail('图形字幕需要 Emby 转码，请关闭字幕或选择文本字幕。')
    else if (reason.includes('转码')) fail('此版本需要 Emby 换封装或转码，请检查权限或更换版本。')
    else if (reason.includes('权限') || reason.includes('限制')) fail('当前账号无播放权限或已达到播放限制。')
    else fail('无法获取播放信息，请检查 Emby 连接或重新选择版本。')
    return
  }
  if (signal.aborted) return
  sources.value = plan.sources
  choice.value = { sourceId: plan.source.Id, audio: plan.audio, subtitle: plan.subtitle, compatible: next.compatible }
  method.value = plan.method
  try {
    const { createShakaSession } = await import('@/features/video/shakaSession')
    if (signal.aborted || !box.value) return
    session = createShakaSession({
      box: box.value, direct: plan.url, url: plan.url, privateLibrary: true,
      buffer: settings.buffer.value, seekStep: seekStep.value, startAt: duration => startAt(duration, position),
      adFilter: () => '', subtitles: active => { if (!signal.aborted) settings.embeddedActive.value = active }, fail: () => queueMicrotask(() => playbackFailed(signal)),
    })
  } catch {
    if (!signal.aborted) {
      box.value?.replaceChildren()
      fail('播放器初始化失败，请刷新页面或更换浏览器。')
    }
    return
  }

  const instance = session
  const video = instance.video
  player.video.value = video
  const unbind = bind(video, instance.host, toast)
  const stopTracking = trackPlayback(props.client, plan, current.value.Id, video, () => {
    if (!signal.aborted) toast('Emby 暂时无法同步播放进度')
  })
  dispose = () => {
    unbind()
    return stopTracking()
  }
  let advancing = false
  const advance = async () => {
    if (advancing || !settings.autoNext.value || current.value.Type !== 'Episode') return false
    advancing = true
    return episodes.next()
  }
  const remember = () => {
    if (Number.isFinite(video.currentTime) && (video.currentTime > 0 || phase.value === 'ready')) {
      offset = video.currentTime
      positions.set(current.value.Id, offset)
    }
    const end = settings.skipEnd.value
    if (end && video.duration > end && video.currentTime >= video.duration - end && !video.seeking) void advance()
  }
  video.addEventListener('timeupdate', remember, { signal })
  video.addEventListener('seeked', remember, { signal })
  video.addEventListener('playing', () => { phase.value = 'ready' }, { signal })
  video.addEventListener('ended', async () => {
    offset = 0
    positions.set(current.value.Id, 0)
    if (await advance() || signal.aborted) return
    phase.value = 'ended'
    void release()
  }, { signal })
  try {
    // 关闭自动选择的内嵌字幕，避免与外部 VTT 或已烧录的字幕重叠。
    await instance.load(() => true)
    if (signal.aborted) return
    const track = subtitles.value.find(entry => entry.Index === plan.subtitle)
    if (track && plan.subtitleUrl && !settings.localActive.value) {
      void instance.addSubtitle(plan.subtitleUrl, track.Language || 'und', trackLabel(track)).catch(() => {
        if (signal.aborted) return
        plan.subtitle = -1
        choice.value = { ...choice.value, subtitle: -1 }
        toast('加载字幕失败，可重新选择字幕')
      })
    }
    phase.value = 'ready'
    await resume()
  } catch {
    playbackFailed(signal)
  }
}

function select(key: 'audio' | 'subtitle', event: Event) {
  if (key === 'subtitle') settings.clearLocal()
  const value = (event.target as HTMLSelectElement).value
  void play({ ...choice.value, [key]: Number(value) })
}
function selectEpisode(index: number) {
  if (!episodes.select(index) && index === epIndex.value) void play(choice.value, 0)
}
function switchVersion(sourceId: string) {
  settingsOpen.value = false
  workspace.value?.dismissFloating()
  void play({ sourceId, compatible: choice.value.compatible })
}
watch(current, item => {
  sources.value = []
  const resumeAt = positions.get(item.Id) ?? secondsFromTicks(item.UserData?.PlaybackPositionTicks)
  void play({ compatible: choice.value.compatible }, resumeAt)
}, { flush: 'sync' })
onMounted(() => { void play({}) })
</script>

<template>
  <VideoWorkspace ref="workspace" class="emby-workspace" v-model:side-tab="sideTab" :player="player" private-library
    :source-label="[serverName || 'Emby', source?.Name].filter(Boolean).join(' · ')"
    :title="title" :episodes="epLabels" :ep-index="epIndex"
    :source-count="sources.length" :content="current.Overview"
    :mode="method ? 'direct' : ''" :mode-label="modeLabel" :has-more="hasMore"
    @back="emit('back')" @select="selectEpisode">
    <template #metadata>
      <EmbyFollow v-if="current.Type === 'Episode'" :follows="follows" :item="followItem" />
      <span class="chip">{{ serverName || 'Emby' }}<template v-if="source?.Name"> · {{ source.Name }}</template></span>
      <span v-if="method" class="text-sm text-dim">{{ method === 'DirectStream' ? '原画直连' : '兼容播放 · HLS' }}</span>
      <span class="chip">{{ epLabels[epIndex]?.name }}<template v-if="current.SeriesName && current.Name"> · {{ current.Name }}</template></span>
    </template>
    <template #player>
      <div ref="box" class="v-player-box aspect-video w-full" :inert="settingsOpen || phase !== 'ready'"
        @open-video-settings="settingsOpen = true" />
      <button v-if="phase !== 'ready' && !settingsOpen" type="button" class="v-settings-trigger"
        aria-label="播放设置与诊断" aria-haspopup="dialog" @click="settingsOpen = true">
        <SlidersHorizontal class="size-5" />
      </button>
      <div v-if="phase === 'loading'" class="v-feedback" role="status">
        <Loader2 class="animate-spin" :size="22" />正在准备播放…
      </div>
      <div v-else-if="phase === 'blocked'" class="v-feedback v-tap">
        <button class="btn btn-primary" @click="resume"><Play :size="16" />点击播放</button>
      </div>
      <div v-else-if="phase === 'ended'" class="v-feedback">
        <button class="btn btn-primary" @click="play(choice, 0)"><RotateCcw :size="16" />重播</button>
      </div>
      <div v-else-if="phase === 'error'" class="v-feedback" role="alert">
        <strong>{{ problem }}</strong>
        <div class="flex flex-wrap justify-center gap-2">
          <button class="btn btn-primary btn-sm" @click="play(choice)">重试本集</button>
          <button class="btn btn-soft btn-sm" @click="workspace?.openSources()">选择线路</button>
          <button class="btn btn-soft btn-sm" @click="emit('back')">返回列表</button>
        </div>
      </div>
    </template>
    <template #after-episodes>
      <span v-if="busy" class="more-episodes v-note" role="status">正在读取选集…</span>
      <button v-else-if="error" class="more-episodes btn btn-soft btn-sm" @click="episodes.load()">{{ error }}</button>
      <button v-else-if="hasMore" class="more-episodes btn btn-soft btn-sm" @click="episodes.more()">加载更多剧集</button>
    </template>
    <template #sources>
      <div class="v-subbar">
        <span class="v-subinfo">共 {{ sources.length }} 个版本</span>
        <button type="button" class="btn btn-ghost btn-sm" :disabled="phase === 'loading'" @click="play(choice, 0)">
          <RotateCcw :size="15" />从头播放
        </button>
      </div>
      <fieldset class="choices" :disabled="phase === 'loading'">
        <label>播放方式
          <select class="inp" :value="choice.compatible ? 'hls' : 'auto'"
            @change="play({ ...choice, compatible: ($event.target as HTMLSelectElement).value === 'hls' })">
            <option value="auto">原画优先</option>
            <option value="hls">兼容模式</option>
          </select>
        </label>
        <label v-if="audio.length">音轨
          <select class="inp" :value="choice.audio" @change="select('audio', $event)">
            <option v-for="entry in audio" :key="entry.Index" :value="entry.Index">{{ trackLabel(entry) }}</option>
          </select>
        </label>
        <label v-if="subtitles.length">字幕
          <select class="inp" :value="choice.subtitle" @change="select('subtitle', $event)">
            <option :value="-1">关闭字幕</option>
            <option v-for="entry in subtitles" :key="entry.Index" :value="entry.Index">{{ trackLabel(entry) }}</option>
          </select>
        </label>
      </fieldset>
      <div class="v-alts" v-oscroll>
        <button v-for="(entry,i) in sources" :key="entry.Id" type="button" class="src"
          :class="{ on: choice.sourceId === entry.Id }" :aria-pressed="choice.sourceId === entry.Id"
          :disabled="phase === 'loading' || entry.Id === choice.sourceId"
          @click="switchVersion(entry.Id)">
          <span class="src-name">{{ entry.Name || '版本 ' + (i+1) }}</span>
          <span class="src-state">{{ entry.Id === choice.sourceId ? '正在使用' : '切换版本' }}</span>
        </button>
      </div>
    </template>
  </VideoWorkspace>
</template>

<style scoped>
.emby-workspace :deep(.v-topbar) { flex-wrap:wrap }
.emby-workspace :deep(.v-topbar .chip) { max-width:100%; overflow:hidden; text-overflow:ellipsis }
.more-episodes { grid-column:1 / -1 }
.choices { display:grid; gap:10px; margin:0 0 16px; min-width:0 }
.choices label { display:grid; grid-template-columns:62px minmax(0,1fr); gap:8px; align-items:center; font-size:13px }
.choices select { width:100%; font-size:13px; min-height:40px; text-overflow:ellipsis }
</style>
