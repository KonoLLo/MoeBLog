// The configured Moro endpoints share one upstream gateway/rate limit.
// Other music services remain independently scoped.
export const MORO_GATEWAY = 'https://moro.cn.mt'
export function retryDeadline(value: string | null, now = Date.now()) {
  if (value && /^\d+$/.test(value)) {
    const seconds = Number(value)
    if (Number.isSafeInteger(seconds) && seconds > 0)
      return Math.min(Number.MAX_SAFE_INTEGER, now + seconds * 1000)
  }
  if (value && !/^\d+$/.test(value)) {
    const date = Date.parse(value)
    if (Number.isFinite(date) && date > now) return date
  }
  return now + 60_000
}
export function mergeCooldown(current:number, incoming:unknown) {
  return typeof incoming === 'number' && Number.isSafeInteger(incoming) && incoming > 0
    ? Math.max(current,incoming)
    : current
}
