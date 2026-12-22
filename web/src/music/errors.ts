export const UPSTREAM_LIMIT_MESSAGE = '上游音源服务暂时限流，请稍后重试或切换音源'
export function isRateLimitedError(error: unknown) {
  return !!error && typeof error === 'object' && (error as {code?:unknown}).code === 'rate_limited'
}
export function limitedSourcesMessage(names: string[], context: string, partial = false) {
  return names.join('、') + '的' + context + '上游服务暂时限流，' +
    (partial ? '已显示其余内容' : '请稍后重试或切换音源')
}
