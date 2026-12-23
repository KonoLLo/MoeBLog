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

export function seekSeconds(duration: number, ratio: number): number | null {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(ratio)) return null
  return Math.max(0, Math.min(1, ratio)) * duration
}

export function sliderRatio(clientX: number, left: number, width: number): number | null {
  if (![clientX, left, width].every(Number.isFinite) || width <= 0) return null
  return Math.max(0, Math.min(1, (clientX - left) / width))
}
