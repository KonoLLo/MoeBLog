import { rememberBookDiagnostic } from './bookDiagnostics'

/** 只记录受控的阶段、数值和分类，不记录地址、关键词、原始异常或凭据。 */
export type Sample = {
  type: '小说' | '漫画' | '视频'
  source: number
  stage: string
  ms: number
  state: string
  at: number
}
const key = 'moe.media.samples.1'
export function samples(): Sample[] {
  try {
    return JSON.parse(sessionStorage.getItem(key) || '[]')
  } catch {
    return []
  }
}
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
export async function measure<T>(
  type: Sample['type'],
  source: number,
  stage: string,
  run: () => Promise<T>,
  valid?: (data: T) => boolean,
  incomplete?: (data:T)=>boolean,
): Promise<T> {
  const start = performance.now()
  let state = '正常'
  try {
    const data = await run()
    if(incomplete?.(data)) state='内容不完整'
    else if (valid && !valid(data)) state = type==='小说' ? '规则无匹配或源站无结果' : '无结果'
    return data
  } catch (e) {
    state = (e as Error)?.name === 'AbortError' ? '' : problem(e)
    throw e
  } finally {
    if (state)
      try {
        const entry = {
          type,
          source,
          stage,
          state,
          at: Date.now(),
          ms: Math.round(performance.now() - start),
        }
        if(type==='小说')rememberBookDiagnostic(entry)
        sessionStorage.setItem(key, JSON.stringify([entry, ...samples().slice(0, 79)]))
      } catch {
        /* 无痕模式 */
      }
  }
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

/** 一主一备。主源失败或超过宽限期再启动备用，首个有效结果胜出。 */
export async function firstValid<T, R>(
  choices: T[],
  signal: AbortSignal,
  run: (choice: T, active: AbortSignal) => Promise<R>,
  valid: (value: R) => boolean,
  delay = 1600,
  onFailure?: (choice:T,error:unknown)=>void,
): Promise<R | undefined> {
  if (!choices.length || signal.aborted) return
  const ctrl = new AbortController()
  const stop = () => ctrl.abort()
  signal.addEventListener('abort', stop, { once: true })
  let cursor = 0
  async function lane(): Promise<R> {
    while (cursor < choices.length && !ctrl.signal.aborted) {
      const item = choices[cursor++]
      try {
        const result = await within(ctrl.signal, 9500, (active) => run(item, active))
        if (valid(result)) return result
      } catch (error) {
        if(!ctrl.signal.aborted) onFailure?.(item,error)
        /* 继续下一个候选 */
      }
    }
    throw new Error('没有可用结果')
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const tasks = [lane()]
    if (choices.length > 1)
      tasks.push(
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, delay)
          ctrl.signal.addEventListener('abort', () => resolve(), { once: true })
        }).then(lane),
      )
    return await Promise.any(tasks)
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
    stop()
  }
}
