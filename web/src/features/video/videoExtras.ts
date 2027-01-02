import { isPublicHost } from '@shared/validation/publicHost'

export interface SubtitleCue {
  start: number
  end: number
  text: string
}

function seconds(stamp: string) {
  const match = /^(?:(\d{1,3}):)?([0-5]\d):([0-5]\d)[.,](\d{1,3})$/.exec(stamp)
  if (!match) return NaN
  return Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4].padEnd(3, '0')) / 1000
}

// SRT 与 WebVTT 共用时间轴，只保留文字，不加载样式或其他资源。
export function parseSubtitles(source: string): SubtitleCue[] {
  const cues: SubtitleCue[] = []
  for (const block of source.replace(/\r\n?/g, '\n').trim().split(/\n[ \t]*\n+/)) {
    const lines = block.trim().split('\n')
    if (/^(WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) continue
    const i = lines[0].includes('-->') ? 0 : 1
    const timing = lines[i]?.trim().match(/^(\S+)\s*-->\s*(\S+)(?:\s+.*)?$/)
    if (!timing) continue
    const start = seconds(timing[1])
    const end = seconds(timing[2])
    if (!(end > start)) continue
    const text = lines.slice(i + 1).join('\n').trim()
      .replace(/<[^<>\n]*>/g, '').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    if (!text) continue
    if (cues.length >= 15000) throw new Error('字幕超过 15000 条，请分集导入')
    cues.push({ start, end, text })
  }
  if (!cues.length) throw new Error('没有找到有效字幕，请选择 UTF-8 编码的 SRT 或 VTT 文件')
  return cues
}

export function attachSubtitles(video: HTMLVideoElement, cues: SubtitleCue[], offset: number, onError: () => void) {
  const node = video.ownerDocument.createElement('track')
  node.kind = 'subtitles'
  node.label = '本地字幕'
  node.srclang = 'und'
  // 与 Shaka NativeTextDisplayer 一样提供空的本地 VTT，兼容 WebKit 的轨道切换。
  node.src = 'data:text/vtt,WEBVTT%0A%0A'
  node.dataset.localSubtitle = 'true'
  // Chrome 加载空 VTT 时会清掉提前添加的字幕。等轨道就绪后再写入时间轴。
  const fill = () => {
    if (node.parentNode !== video || node.track.cues?.length) return
    try {
      for (const { start, end, text } of cues) {
        if (end + offset > 0) node.track.addCue(new VTTCue(Math.max(0, start + offset), end + offset, text))
      }
    } catch { onError() }
  }
  node.addEventListener('load', fill, { once: true })
  node.addEventListener('error', fill, { once: true })
  video.appendChild(node)
  try {
    node.track.mode = 'showing'
  } catch (error) {
    node.remove()
    throw error
  }
  // src= 模式离开画中画时，Shaka 会把首条启用的原生轨道切回 hidden，
  // 本地字幕未由其 UI 绘制，因此仅恢复我们自己仍处于 hidden 的轨道。
  const restoreLocal = () => {
    if (node.track.mode === 'hidden') node.track.mode = 'showing'
  }
  video.addEventListener('leavepictureinpicture', restoreLocal)
  return () => {
    node.removeEventListener('load', fill)
    node.removeEventListener('error', fill)
    video.removeEventListener('leavepictureinpicture', restoreLocal)
    node.track.mode = 'disabled'
    node.remove()
  }
}

export function externalPlayback(direct: string, userAgent: string, touchPoints = 0) {
  const players: { name: string; href: string }[] = []
  const unavailable = { url: '', players }
  if (!/^https?:\/\/[^/]/i.test(direct) || /[\s\u0000-\u001f\u007f"<>\\]|%(?:0[0ad]|22|5c)/i.test(direct)) return unavailable
  let media: URL
  try { media = new URL(direct) } catch { return unavailable }
  if (media.username || media.password || !isPublicHost(media.hostname) || /^\/proxy\/stream(?:\/|$)/i.test(media.pathname)) return unavailable
  const url = media.href
  if (/iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && touchPoints > 1)) {
    players.push({ name: 'VLC', href: 'vlc-x-callback://x-callback-url/stream?url=' + encodeURIComponent(url) })
  } else if (/Android/i.test(userAgent)) {
    players.push({ name: 'VLC', href: 'intent://' + url.slice(media.protocol.length + 2).split('#')[0] +
      '#Intent;scheme=' + media.protocol.slice(0, -1) + ';package=org.videolan.vlc;end' })
  } else {
    if (/Windows/i.test(userAgent)) players.push({ name: 'PotPlayer', href: 'potplayer://' + url })
    if (/Macintosh/i.test(userAgent)) players.push({ name: 'IINA', href: 'iina://weblink?url=' + encodeURIComponent(url) })
    if (/Windows|Macintosh|Linux/i.test(userAgent)) players.push({ name: 'VLC', href: 'vlc://' + url })
  }
  return { url, players }
}
