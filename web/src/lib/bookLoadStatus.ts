import { isAbortError } from './abort'
export type BookLoadState = 'empty' | 'timeout' | 'denied' | 'login' | 'limited' | 'network' | 'rule' | 'incomplete' | 'failed' | 'upstream_error' | 'gateway_error' | 'server_error'
export function bookLoadFailure(error: unknown): BookLoadState | undefined {
  const name=(error as {name?:string}|null)?.name
  const s=String(error)
  if (name==='TimeoutError'||/超时|timeout|timed out/i.test(s)) return 'timeout'
  if (isAbortError(error)) return
  if (/未能完整载入/.test(s)) return 'incomplete'
  if (/源站服务异常/.test(s)) return 'upstream_error'
  if (/本站转发异常/.test(s)) return 'gateway_error'
  if (/服务异常（来源未确认）/.test(s)) return 'server_error'
  if (/401|需要登录|未授权/.test(s)) return 'login'
  if (/403|拒绝|浏览器验证/.test(s)) return 'denied'
  if (/429|限流|额度|请求受限/.test(s)) return 'limited'
  if (/网络|fetch|network/i.test(s)) return 'network'
  if (/解析|规则|脚本|不支持|syntax/i.test(s)) return 'rule'
  return 'failed'
}
export function doNotRetryBookLoad(state:BookLoadState|undefined) {
  return state==='denied'||state==='login'||state==='limited'
}
const labels:Record<BookLoadState,string> = {
  empty:'未返回书目', timeout:'请求超时', denied:'访问被拒或需原站验证',
  login:'需要登录', limited:'请求受限', network:'网络异常',
  rule:'规则或解析异常', incomplete:'内容不完整', failed:'加载失败',
  upstream_error:'源站服务异常',gateway_error:'本站转发异常',server_error:'服务异常（来源未确认）',
}
/** A safe summary, no URL, rule text, tokens or raw remote errors. */
export function bookLoadMessage(stage: '精选'|'分类'|'详情'|'目录'|'正文', states: Iterable<BookLoadState>) {
  const unique=[...new Set(states)]
  if (!unique.length) return stage+'暂无有效内容'
  if (unique.length===1 && unique[0]==='empty') return stage+'没有返回有效书目'
  return stage+'未能加载：'+unique.map(s=>labels[s]).join('、')
}

/** With a partial directory, the final known chapter may not actually be the
 * last chapter. Do not fetch its paginated body without the verified boundary. */
export function canLoadBookBody(directoryIncomplete:boolean, hasContentPagination:boolean, nextUrls:readonly string[]){
  return !directoryIncomplete || !hasContentPagination || nextUrls.length>0
}
