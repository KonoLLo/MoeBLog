import type { EmbyClient } from './client'
import type { PlaybackPlan } from './playback'

const ticks = 10_000_000
export function secondsFromTicks(value?: number) {
  return value && Number.isFinite(value) && value > 0 ? value / ticks : 0
}

// 只使用 Emby 自身的播放会话。播放期间无需通知博客 Worker 或更新 D1。
export function trackPlayback(client: EmbyClient, plan: PlaybackPlan, itemId: string, video: HTMLVideoElement,
  failed: () => void) {
  const listeners = new AbortController()
  let started = false
  let last = 0
  let lastPosition = 0
  let stopping: Promise<unknown> | undefined
  let reporting = false
  let warned = false
  function warn() {
    if (!warned) failed()
    warned = true
  }

  function snapshot(event?: string) {
    const seconds = video.ended && Number.isFinite(video.duration) ? video.duration : video.currentTime
    if (Number.isFinite(seconds) && seconds >= 0) lastPosition = Math.round(seconds * ticks)
    return {
      ItemId: itemId, MediaSourceId: plan.source.Id, PlaySessionId: plan.sessionId, PlayMethod: plan.method,
      AudioStreamIndex: plan.audio, SubtitleStreamIndex: plan.subtitle, CanSeek: true,
      PositionTicks: lastPosition, IsPaused: video.paused, IsMuted: video.muted,
      VolumeLevel: Math.round(video.volume * 100), PlaybackRate: video.playbackRate, EventName: event,
    }
  }
  function update(event: string, force = false) {
    if (!started || stopping || video.ended) return
    const now = Date.now()
    if (!force && event === 'TimeUpdate' && (video.paused || reporting || now - last < 10_000)) return
    last = now
    reporting = true
    void client.report('progress', snapshot(event)).catch(warn).finally(() => { reporting = false })
  }
  function start() {
    if (started) return
    started = true
    last = Date.now()
    void client.report('start', snapshot()).catch(warn)
  }
  function stop() {
    if (stopping) return stopping
    listeners.abort()
    const pending: Promise<unknown>[] = []
    if (started) pending.push(client.report('stop', snapshot()).catch(warn))
    if (plan.method === 'Transcode' && plan.sessionId) {
      pending.push(client.stopEncoding(plan.sessionId).catch(() => undefined))
    }
    return stopping = Promise.all(pending)
  }
  const options = { signal: listeners.signal }
  video.addEventListener('playing', start, options)
  video.addEventListener('play', () => update('Unpause'), options)
  video.addEventListener('timeupdate', () => update('TimeUpdate'), options)
  video.addEventListener('pause', () => update('Pause'), options)
  video.addEventListener('seeked', () => update('TimeUpdate', true), options)
  video.addEventListener('ratechange', () => update('PlaybackRateChange'), options)
  video.addEventListener('ended', stop, options)
  return stop
}
