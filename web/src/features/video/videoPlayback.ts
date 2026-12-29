export type VideoFormat = 'hls' | 'dash' | 'file' | 'unknown'

export interface TrackInfo {
  codec?: string
  audioCodec?: string
  range?: string
  fps?: number
  bitrate?: number
  bandwidth?: number
}

export function videoFormat(url: string): VideoFormat {
  const path = url.split(/[?#]/, 1)[0]
  if (/\.mpd$/i.test(path)) return 'dash'
  if (/\.m3u8$/i.test(path)) return 'hls'
  if (/\.(mp4|webm|m4v|mov|ogg)$/i.test(path)) return 'file'
  return 'unknown'
}

// 代理路径没有扩展名，格式按直链传给 Shaka，避免探测类型的 HEAD 请求。
export function mediaType(direct: string): string {
  switch (direct.split(/[?#]/, 1)[0].split('.').pop()?.toLowerCase()) {
    case 'mpd': return 'application/dash+xml'
    case 'm3u8': return 'application/x-mpegurl'
    case 'ogg': return 'video/ogg'
    case 'webm': return 'video/webm'
    case 'mov': return 'video/quicktime'
    default: return 'video/mp4'
  }
}

export function startPosition(duration: number, resume: number, skip: number) {
  if (!Number.isFinite(duration) || duration <= 0) return 0
  if (resume > 0 && resume < duration) return resume
  return skip > 0 && skip < duration ? skip : 0
}

export function bitrateText(value?: number | null) {
  if (!value || !Number.isFinite(value) || value <= 0) return ''
  return value >= 1e6 ? (value / 1e6).toFixed(2) + ' Mbps' : Math.round(value / 1000) + ' kbps'
}

// 动态范围来自清单，不能据此推断显示器已经输出 HDR 或 Dolby Vision。
export function rangeLabel(codec?: string | null, hdr?: string | null) {
  if (/(?:^|[,\s])(?:dvh1|dvhe|dav1|dva1|dvav)(?:\.|$)/i.test(codec || '')) return 'Dolby Vision'
  if (hdr === 'PQ' || hdr === 'HLG') return 'HDR · ' + hdr
  return hdr === 'SDR' ? 'SDR' : ''
}

export function playbackMetrics(video: HTMLVideoElement, info: TrackInfo) {
  const { videoWidth, videoHeight, currentTime, buffered } = video
  const value = video.getVideoPlaybackQuality?.()
  let seconds = 0
  for (let i = 0; i < buffered.length; i++) {
    if (buffered.start(i) <= currentTime && buffered.end(i) >= currentTime) {
      seconds = buffered.end(i) - currentTime
      break
    }
  }
  return {
    当前画面: videoWidth && videoHeight ? videoWidth + ' × ' + videoHeight : '',
    视频编码: info.codec, 片源标注: info.range, 音频编码: info.audioCodec,
    帧率: info.fps ? info.fps + ' fps' : '',
    标称码率: bitrateText(info.bitrate), 估算带宽: bitrateText(info.bandwidth),
    丢帧: value?.totalVideoFrames ? value.droppedVideoFrames + ' / ' + value.totalVideoFrames : '',
    可播缓冲: seconds.toFixed(1) + ' 秒',
  }
}

export function canRetryViaProxy(format: VideoFormat, state: 'direct' | 'proxy', online: boolean) {
  // 签名代理当前只改写 HLS 的子资源。MPD 的相对分片并不在该路径上。
  return online && state === 'direct' && (format === 'file' || format === 'hls')
}
