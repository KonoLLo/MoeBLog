<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { videoFormat } from './videoPlayback'
import { attachSubtitles, externalPlayback, parseSubtitles, type SubtitleCue } from './videoExtras'

const props = defineProps<{
  video: HTMLVideoElement | null
  direct: string
  episodeKey: string
  embeddedActive: boolean
  externalOnly: boolean
  copyLink: (kind: 'direct' | 'proxy') => Promise<string>
}>()
const emit = defineEmits<{ localChange: [active: boolean] }>()
const picker = ref<HTMLInputElement>()
const local = shallowRef<{ name: string; cues: SubtitleCue[] }>()
const offset = ref(0)
const error = ref('')
let readId = 0

function clearLocal() {
  readId++
  error.value = ''
  offset.value = 0
  if (local.value) {
    local.value = undefined
    emit('localChange', false)
  }
}
watch(() => props.episodeKey, clearLocal)
watch(() => props.embeddedActive, active => { if (active) clearLocal() })
onBeforeUnmount(clearLocal)

async function chooseSubtitle() {
  const input = picker.value
  const file = input?.files?.[0]
  if (!input || !file) return
  input.value = ''
  const id = ++readId
  error.value = ''
  if (file.size > 2 * 1024 * 1024 || !/\.(srt|vtt)$/i.test(file.name)) {
    error.value = '请选择不超过 2 MB 的 SRT 或 VTT 字幕'
    return
  }
  try {
    const text = await file.text()
    if (id !== readId) return
    const cues = parseSubtitles(text)
    offset.value = 0
    local.value = { name: file.name, cues }
    emit('localChange', true)
  } catch (e) {
    if (id === readId) error.value = e instanceof Error ? e.message : '字幕读取失败'
  }
}

// 重建播放器时保留同集的原始时间轴，旧视频只移除我们创建的轨道。
watch([() => props.video, local, offset], ([video, subtitle, delay], _, cleanup) => {
  if (!video || !subtitle) return
  const failed = () => {
    clearLocal()
    error.value = '浏览器无法显示本地字幕'
  }
  try {
    cleanup(attachSubtitles(video, subtitle.cues, delay, failed))
  } catch { failed() }
}, { flush: 'post' })

function updateOffset(event: Event) {
  const input = event.target as HTMLInputElement
  offset.value = Math.max(-600, Math.min(600, input.valueAsNumber || 0))
  input.value = String(offset.value)
}

const external = computed(() => externalPlayback(props.direct, navigator.userAgent, navigator.maxTouchPoints))
const copyStatus = ref('')
watch(() => props.direct, () => { copyStatus.value = '' })
async function copy(kind: 'direct' | 'proxy') {
  const url = props.direct
  const result = await props.copyLink(kind)
  if (url === props.direct) copyStatus.value = result
}
</script>

<template>
  <template v-if="!externalOnly">
    <div class="vs-row">
      <span>本地字幕</span>
      <input ref="picker" hidden type="file" accept=".srt,.vtt" @change="chooseSubtitle">
      <button type="button" :disabled="!video" @click="picker?.click()">{{ local ? '换字幕' : '选择 SRT / VTT' }}</button>
    </div>
    <template v-if="local">
      <div class="vs-row">
        <span class="truncate" :title="local.name">{{ local.name }}</span>
        <button type="button" @click="clearLocal">关闭字幕</button>
      </div>
      <label class="vs-row">字幕偏移（秒）
        <input type="number" min="-600" max="600" step="0.1" :value="offset" @change="updateOffset">
      </label>
    </template>
    <p class="vs-note">{{ !video ? '播放后可加载字幕。' : '只在本机读取，切集后清除。' }}{{ local ? '正值延后，负值提前。' : embeddedActive ? '选择文件会关闭内置字幕。' : '' }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
  </template>
  <template v-else-if="direct">
    <div v-if="external.players.length" class="vs-links">
      <a v-for="player in external.players" :key="player.name" :href="player.href" rel="noreferrer">{{ player.name }}</a>
    </div>
    <div class="vs-links">
      <button type="button" @click="copy('direct')">复制直链</button>
      <button v-if="videoFormat(direct) !== 'dash'" type="button" @click="copy('proxy')">复制代理链接</button>
    </div>
    <p class="vs-note" role="status">{{ copyStatus || '外部播放请优先使用直链。' }}</p>
  </template>
</template>
