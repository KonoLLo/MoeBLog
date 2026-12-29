import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch, type Ref } from 'vue'
import type { ShakaSession } from '@/features/video/shakaSession'
import { useVideoControls } from '@/features/video/videoControls'
import { playbackMetrics, startPosition } from '@/features/video/videoPlayback'
import { targetBuffer } from '@/features/video/videoQuality'

export function useEmbySettings(
  session: () => ShakaSession | undefined,
  box: Ref<HTMLDivElement | undefined>,
  problem: Ref<string>,
  seriesKey: () => string,
  episodeId: () => string = seriesKey,
) {
  // 复用通用偏好和触屏手势。私有影片不进入普通视频的按剧存储。
  const controls = useVideoControls(ref(null))
  const { autoNext, seekStep } = controls
  const skips = reactive(new Map<string, number[]>())
  const skip = (index: number) => computed({
    get: () => skips.get(seriesKey())?.[index] ?? 0,
    set: (value: number) => {
      const key = seriesKey()
      const pair = skips.get(key) || [0, 0]
      pair[index] = Number.isFinite(value) ? Math.min(600, Math.max(0, Math.round(value))) : 0
      skips.set(key, pair)
    },
  })
  const skipStart = skip(0)
  const skipEnd = skip(1)
  const startAt = (duration: number, resume: number) => startPosition(duration, resume, skipStart.value)

  const video = shallowRef<HTMLVideoElement | null>(null)
  const settingsOpen = ref(false)
  const webFull = ref(false)
  const showDiagnostics = ref(false)
  const mode = computed(() => video.value ? 'direct' as const : '' as const)
  const embeddedActive = ref(false)
  const localActive = ref(false)
  const subtitleRevision = ref(0)
  const episodeKey = computed(() => String(subtitleRevision.value))

  function clearLocal() {
    localActive.value = false
    subtitleRevision.value++
  }
  // 换版本或兼容播放时仍是同一集，VideoExtras 会给新视频重新挂载本地字幕。
  watch(episodeId, clearLocal, { flush: 'sync' })
  function localChange(active: boolean) {
    localActive.value = active
    if (active) {
      embeddedActive.value = false
      session()?.clearText()
    }
  }

  const bufferMode = ref(0)
  const firstFrame = ref(0)
  const stalls = ref(0)
  const bandwidth = ref(0)
  const buffer = computed(() => targetBuffer(bufferMode.value, stalls.value, bandwidth.value))
  const stats = computed(() => firstFrame.value
    ? `起播 ${firstFrame.value} ms · 等待 ${stalls.value} 次 · 缓冲目标 ${buffer.value} 秒` : '')
  const metrics = shallowRef<ReturnType<typeof playbackMetrics>>()
  function updateMetrics() {
    if (!showDiagnostics.value || !video.value) return
    const current = session()
    if (current) metrics.value = playbackMetrics(video.value, current.tracks())
  }
  watch([showDiagnostics, video], updateMetrics)
  watch(seekStep, value => session()?.setSeekStep(value))
  watch(buffer, value => session()?.setBuffer(value))

  let unbind: (() => void) | undefined
  const bind: typeof controls.bind = (media, host, notify) => {
    unbind?.()
    const release = controls.bind(media, host, notify)
    const scope = new AbortController()
    const options = { signal: scope.signal }
    const began = performance.now()
    let moving = false
    let second = -1
    media.addEventListener('playing', () => {
      moving = true
      if (!firstFrame.value) firstFrame.value = Math.max(1, Math.round(performance.now() - began))
      bandwidth.value = session()?.tracks().bandwidth || 0
      updateMetrics()
    }, options)
    media.addEventListener('waiting', () => {
      if (!moving || media.paused || media.seeking) return
      moving = false
      stalls.value++
    }, options)
    media.addEventListener('timeupdate', () => {
      if (second === Math.floor(media.currentTime)) return
      second = Math.floor(media.currentTime)
      updateMetrics()
    }, options)
    const cleanup = () => {
      if (scope.signal.aborted) return
      scope.abort()
      release()
      unbind = undefined
    }
    unbind = cleanup
    return cleanup
  }

  function reset() {
    unbind?.()
    video.value = null
    embeddedActive.value = false
    metrics.value = undefined
    firstFrame.value = stalls.value = bandwidth.value = 0
  }
  onBeforeUnmount(reset)

  const player = {
    autoNext, skipStart, skipEnd, seekStep, bufferMode, webFull, settingsOpen, showDiagnostics, stats, metrics,
    video, mode, episodeKey, localChange, embeddedActive, playerBox: box, failure: problem,
  }
  return { player, bind, startAt, buffer, seekStep, localActive, embeddedActive, autoNext, skipEnd, reset, clearLocal }
}
