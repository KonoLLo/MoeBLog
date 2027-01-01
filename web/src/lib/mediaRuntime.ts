export function problem(error: unknown) {
  const s = String(error)
  if (/原生能力缺失/.test(s)) return '原生能力缺失'
  if (/直测受限|需要播放页解析/.test(s)) return '无法直测'
  if (/未能完整载入/.test(s)) return '内容不完整'
  if (/源站服务异常/.test(s)) return '源站服务异常'
  if (/本站转发异常/.test(s)) return '本站转发异常'
  if (/服务异常（来源未确认）/.test(s)) return '服务异常（来源未确认）'
  if (/超时|timeout|timed out/i.test(s)) return '请求超时'
  if (/401|登录|未授权/.test(s)) return '需要登录'
  if (/403|拒绝|拦截/.test(s)) return '访问被拒'
  if (/429|限流|额度/.test(s)) return '请求受限'
  if (/源站返回 [45]\d\d\b/.test(s)) return '源站服务异常'
  if (/网络|fetch|network/i.test(s)) return '网络异常'
  if (/解析|规则|脚本|不支持|没有实现|syntax/i.test(s)) return '规则异常'
  return '加载失败'
}
/** 设定单次等待预算。即使上游忽略取消信号，调用方也可以结束等待。 */
export async function within<T>(parent: AbortSignal, ms: number, run: (signal: AbortSignal) => Promise<T>) {
  parent.throwIfAborted()
  const ctrl = new AbortController()
  const cancel = () => ctrl.abort(parent.reason)
  parent.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(() => ctrl.abort(new DOMException('请求超时', 'TimeoutError')), ms)
  try {
    return await Promise.race([
      new Promise<never>((_, reject) =>
        ctrl.signal.addEventListener('abort', () => reject(ctrl.signal.reason), { once: true }),
      ),
      run(ctrl.signal),
    ])
  } finally {
    clearTimeout(timer)
    parent.removeEventListener('abort', cancel)
  }
}
