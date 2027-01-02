import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import type { VideoDetail } from './useVideoPlayer'
import { sameEdition } from './videoEdition'
import { readVideoSetting, writeVideoSetting } from './videoHistory'
import './videoTouch.css'

function preference<T extends number | boolean>(key: string, parse: (raw: string | null) => T) {
  const value = shallowRef<T>(parse(readVideoSetting(key)))
  return computed({
    get: () => value.value,
    set: (next: T) => {
      value.value = parse(String(next))
      writeVideoSetting(key, String(value.value))
    },
  })
}

function seconds(raw: unknown) {
  const value = Number(raw)
  return Number.isFinite(value) ? Math.min(600, Math.max(0, Math.round(value))) : 0
}

const skipKey = (d: VideoDetail) => 'video.skip.' + JSON.stringify([d.siteId, d.vodId])

export function useVideoControls(detail: Ref<VideoDetail | null>) {
  const autoNext = preference('video.autoNext', raw => raw !== 'false')
  const rate = preference('video.rate', raw => {
    const n = Number(raw)
    return n >= 0.5 && n <= 2 ? n : 1
  })
  const seekStep = preference('video.seekStep', raw => {
    const n = Number(raw)
    return Number.isInteger(n) && n >= 1 && n <= 120 ? n : 10
  })

  const skips = ref([0, 0])
  watch(detail, (next, previous) => {
    if (next && previous && skipKey(next) === skipKey(previous)) return
    const saved = next && readVideoSetting(skipKey(next))
    if (saved) {
      const [start, end] = saved.split(',')
      skips.value = [seconds(start), seconds(end)]
    } else if (next && previous && skips.value.some(Boolean) && sameEdition(next, previous)) {
      // 确认同版本的换源可以沿用原设置，已有独立设置的线路优先。
      writeVideoSetting(skipKey(next), skips.value.join(','))
    } else {
      skips.value = [0, 0]
    }
  }, { immediate: true, flush: 'sync' })

  const skip = (index: number) => computed({
    get: () => skips.value[index],
    set: (value: number) => {
      if (!detail.value) return
      skips.value[index] = seconds(value)
      writeVideoSetting(skipKey(detail.value), skips.value.join(','))
    },
  })

  function bind(video: HTMLVideoElement, host: HTMLElement, notify: (message: string) => void) {
    // Shaka 处理长按和常规双击，手势结束时会恢复原倍速。
    // 缓冲时的 0 倍、长按的 3 倍和加载前的重置均不写入偏好。
    const holding = () => host.querySelector('.shaka-speed-up-indicator')
    const applyRate = () => {
      if (video.readyState && !holding() && video.playbackRate !== rate.value) video.playbackRate = rate.value
    }
    const rememberRate = () => {
      const next = video.playbackRate
      if (video.readyState && !holding() && next >= 0.5 && next <= 2 && next !== rate.value) rate.value = next
    }
    const stop = watch(rate, applyRate, { immediate: true, flush: 'sync' })
    video.addEventListener('loadedmetadata', applyRate)
    video.addEventListener('ratechange', rememberRate)

    // 与 Shaka 控件同级挂载，锁定时隐藏整个交互层，解锁按钮仍可触及。
    let lock: HTMLButtonElement | undefined
    const gestures = new AbortController()
    if (host.classList.contains('shaka-mobile')) {
      // Shaka 会吞掉唤醒控件的第一次轻触。仅补这一种双击，其他点击交还给播放器。
      let hidden = false
      let touch = false
      let wakeSide = 0
      let wakeTime = 0
      const capture = { capture: true, passive: true, signal: gestures.signal }
      host.addEventListener('pointerdown', event => {
        touch = event.pointerType === 'touch' && event.isPrimary
        hidden = !host.querySelector('.shaka-controls-container:is([shown],[casting])')
      }, capture)
      host.addEventListener('click', event => {
        const target = event.target
        let side = 0
        if (touch && target instanceof Element) {
          if (target.closest('.shaka-hidden-rewind-container')) side = -1
          if (target.closest('.shaka-hidden-fast-forward-container')) side = 1
        }
        const previous = wakeSide
        wakeSide = 0
        touch = false
        if (!side || !Number.isFinite(video.duration) || !video.duration) return
        if (hidden) {
          wakeSide = side
          wakeTime = event.timeStamp
        } else if (previous === side && event.timeStamp - wakeTime < 500) {
          event.stopPropagation()
          video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + side * seekStep.value))
          notify((side > 0 ? '快进 ' : '快退 ') + seekStep.value + ' 秒')
        }
      }, capture)
      const button = host.ownerDocument.createElement('button')
      button.type = 'button'
      button.className = 'video-touch-lock'
      button.textContent = '锁定'
      button.setAttribute('aria-pressed', 'false')
      button.onclick = event => {
        event.stopPropagation()
        const locked = host.classList.toggle('video-touch-locked')
        button.textContent = locked ? '解锁' : '锁定'
        button.setAttribute('aria-pressed', String(locked))
        notify(locked ? '已锁定播放控件' : '播放控件已解锁')
      }
      host.append(button)
      lock = button
    }

    return () => {
      stop()
      gestures.abort()
      video.removeEventListener('loadedmetadata', applyRate)
      video.removeEventListener('ratechange', rememberRate)
      lock?.remove()
      host.classList.remove('video-touch-locked')
    }
  }

  return { skipStart: skip(0), skipEnd: skip(1), autoNext, rate, seekStep, bind }
}
