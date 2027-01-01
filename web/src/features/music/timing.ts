export interface LrcLine {
  time: number
  text: string
}

/** Accept minute:second timestamps with optional 1–3 fractional digits.
 * A single lyric line may be stamped more than once. */
export function parseLrc(raw: string): LrcLine[] {
  if (!raw) return []
  const result: LrcLine[] = []
  const stamp = /\[(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?\]/g
  for (const line of raw.split(/\r?\n/)) {
    const marks = [...line.matchAll(stamp)]
    if (!marks.length) continue
    const text = line.replace(stamp, '').trim()
    if (!text) continue
    for (const mark of marks) {
      const fraction = mark[3] ? Number('0.' + mark[3]) : 0
      result.push({ time: Number(mark[1]) * 60 + Number(mark[2]) + fraction, text })
    }
  }
  return result.sort((a, b) => a.time - b.time)
}

/** VTT 只取开始时间和可读文本，保留歌词面板的逐行定位和点击跳转。 */
export function parseChapterLyrics(raw: string): LrcLine[] {
  const source = raw.trimStart()
  if (!/^WEBVTT(?:\s|$)/.test(source)) return parseLrc(raw)
  const result: LrcLine[] = []
  const timing = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d\.\d{3})[ \t]+-->[ \t]+(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}(?:\s|$)/
  for (const block of source.replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = block.trim().split('\n')
    if (/^(NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) continue
    const i = lines[0].includes('-->') ? 0 : 1
    const stamp = timing.exec(lines[i] || '')
    if (!stamp) continue
    const time = Number(stamp[1] || 0) * 3600 + Number(stamp[2]) * 60 + Number(stamp[3])
    const text = lines.slice(i + 1).join(' ').replace(/<[^<>\n]*>/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim()
    if (text && Number.isFinite(time)) result.push({ time, text })
  }
  return result.sort((a, b) => a.time - b.time)
}

export function seekSeconds(duration: number, ratio: number): number | null {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(ratio)) return null
  return Math.max(0, Math.min(1, ratio)) * duration
}

export function sliderRatio(clientX: number, left: number, width: number): number | null {
  if (![clientX, left, width].every(Number.isFinite) || width <= 0) return null
  return Math.max(0, Math.min(1, (clientX - left) / width))
}
