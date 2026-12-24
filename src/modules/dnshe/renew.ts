/** DNSHE V2.0 free-subdomain API. No arbitrary endpoints or exposed credentials. */
export const DNSHE_CRON = '0 1 1 * *'
const ENDPOINT = 'https://api005.dnshe.com/index.php?m=domain_hub&endpoint=subdomains'
const DAY = 86_400_000
export interface Credentials { key: string; secret: string }
export type Domain = { id: number; full_domain: string; status: unknown; expires_at: string | null; never_expires: unknown }
export type Decision = 'eligible' | 'too_early' | 'expired_or_near_expiry' | 'permanent' | 'inactive' | 'unknown'
export type Result = { domain: string; expiresAt?: string | null; sourceStatus?: string; statusConfirmed?: boolean; state: Decision | 'missing' | 'renewed' | 'failed' | 'unexpected_charge' | 'unconfirmed'; newExpiresAt?: string }
export function normalizeDomains(input: unknown): string[] {
  if (!Array.isArray(input) || input.length > 20) throw Error('最多配置20个域名')
  const items: string[] = []
  for (const value of input) {
    if (typeof value !== 'string') throw Error('域名格式无效')
    const name = value.trim().toLowerCase().replace(/\.$/, '')
    if (name.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) throw Error('请填写完整域名')
    if (!items.includes(name)) items.push(name)
  }
  return items
}
function calendarDay(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{4}-\d{2}-\d{2})(?:[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(value)
  if (!match) return null
  const parsed = Date.parse(match[1] + 'T00:00:00Z')
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === match[1] ? parsed : null
}
type StatusKind = 'active' | 'inactive' | 'unknown'
function statusText(value: unknown): string {
  if (typeof value === 'boolean') return String(value)
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 99) return String(value)
  if (typeof value !== 'string') return '未返回'
  const text=value.trim().toLowerCase()
  // Only conventional status values, not arbitrary response strings.
  if (/^(?:active|inactive|normal|enabled|disabled|pending|registered|unregistered|suspended|expired|redemption|正常|暂停|过期|禁用|true|false|[0-9]{1,2})$/.test(text)) return text
  return '未识别'
}
function classifyStatus(value: unknown): StatusKind {
  const status=statusText(value)
  if(status==='active'||status==='normal'||status==='正常')return 'active'
  if(['inactive','suspended','expired','disabled','pending','unregistered','redemption','暂停','过期','禁用'].includes(status))return 'inactive'
  return 'unknown'
}
export function decide(domain: Domain, now: Date, confirmedActive=false): Decision {
  if (domain.never_expires === true || domain.never_expires === 1 || domain.never_expires === '1') return 'permanent'
  const kind=classifyStatus(domain.status)
  if(kind==='inactive')return 'inactive'
  const expiry = calendarDay(domain.expires_at)
  if (expiry === null || !Number.isFinite(now.getTime())) return 'unknown'
  const days = (expiry - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / DAY
  if (days <= 2) return 'expired_or_near_expiry'
  if (days > 179) return 'too_early'
  // Numeric/unrecognized statuses are not assumed to be active.
  if(kind!=='active'&&!confirmedActive)return 'unknown'
  if (!(domain.never_expires === false || domain.never_expires === 0 || domain.never_expires === '0')) return 'unknown'
  return 'eligible'
}
type Requester = typeof fetch
// Only known, fixed public messages escape this module. Upstream messages,
// details, request URLs and headers may contain secrets and are never shown.
const API_ERRORS: Readonly<Record<string,string>> = {
  auth_invalid_credentials:'API Key 或 API Secret 不正确',
  auth_ip_not_allowed:'DNSHE 拒绝当前 Worker 的出口 IP（请检查密钥授权设置）',
  api_access_disabled:'DNSHE 账户未启用 API 访问',
  bad_request:'DNSHE 不接受请求参数',
  not_found:'DNSHE 未找到资源',
  subdomain_not_found:'DNSHE 未找到已授权域名',
  quota_exceeded:'DNSHE 配额不足',
  rate_limit_exceeded:'DNSHE 请求频率受限，请稍后检查',
  provider_operation_failed:'DNSHE 上游服务暂时异常',
  internal_error:'DNSHE 服务内部错误',
  renewal_not_yet_available:'尚未进入免费续期窗口',
}
export class DnsheError extends Error {}
export function safeDnsheError(error: unknown): string {
  return error instanceof DnsheError ? error.message : 'DNSHE 查询失败：本地配置或服务异常'
}
async function request(credentials: Credentials, action: 'list' | 'renew', fetcher: Requester, options?: { id?: number; page?: number; activeOnly?: boolean }) {
  const url = new URL(ENDPOINT)
  url.searchParams.set('action', action)
  if (action === 'list') {
    url.searchParams.set('page', String(options?.page ?? 1))
    url.searchParams.set('per_page', '200')
    url.searchParams.set('fields', 'id,full_domain,status,expires_at,never_expires')
    if (options?.activeOnly) url.searchParams.set('status','active')
  }
  let headers: Headers
  try { headers = new Headers({'X-API-Key': credentials.key, 'X-API-Secret': credentials.secret, Accept: 'application/json', 'Content-Type': 'application/json'}) } catch { throw new DnsheError('DNSHE 密钥格式不正确，请检查是否复制了额外字符') }
  let response: Response
  try {
    response = await fetcher(url.toString(), {
      method: action === 'renew' ? 'POST' : 'GET',
      // 'manual' is supported on the project's older Worker compatibility date.
      // Never follow a redirect with credentials; reject its response below.
      headers, redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
      ...(action === 'renew' ? {body: JSON.stringify({ subdomain_id: options?.id })} : {}),
    })
  } catch (err) {
    const timedOut=err instanceof Error && (err.name==='TimeoutError'||err.name==='AbortError')
    throw new DnsheError(timedOut ? 'DNSHE 请求超时（15秒）' : 'Worker 无法连接 DNSHE API（连接失败）')
  }
  if (response.status >= 300 && response.status < 400) throw new DnsheError('DNSHE 接口返回重定向（HTTP '+response.status+'），为保护密钥已停止请求')
  let data: any
  try { data=await response.json() } catch {
    throw new DnsheError('DNSHE 返回非 JSON 响应（HTTP '+response.status+'）')
  }
  if (!response.ok || !data || data.success !== true) {
    const code = typeof data?.error_code==='string' && Object.hasOwn(API_ERRORS,data.error_code) ? data.error_code : null
    const fallback: Record<number,string>={400:'请求参数异常',401:'身份认证失败，请核对 Key 与 Secret',403:'API 访问被拒绝，请检查授权设置',429:'请求频率受限',500:'服务内部错误',502:'上游服务异常',503:'服务暂不可用'}
    throw new DnsheError('DNSHE（HTTP '+response.status+'）：'+(code?API_ERRORS[code]:(fallback[response.status]||'API 请求失败')))
  }
  return data
}
export async function inspectDomains(credentials: Credentials, targets: string[], now: Date, fetcher: Requester = fetch): Promise<{ results: Result[]; eligible: Domain[] }> {
  const wanted = new Set(normalizeDomains(targets))
  if (!wanted.size) return {results: [], eligible: []}
  async function list(wanted: Set<string>, activeOnly=false) {
    const found = new Map<string, Domain>()
    // Up to 6 list queries + 20 renewals remains below the default rate limit.
    for (let page = 1; ; page++) {
      if (page > 3) throw new DnsheError('DNSHE 域名数量超过安全检查上限，请检查授权范围')
      const data = await request(credentials, 'list', fetcher, {page,activeOnly})
      if (!Array.isArray(data.subdomains) || data.subdomains.length > 200) throw new DnsheError('DNSHE 域名列表格式异常')
      for (const row of data.subdomains) {
        if (!row || typeof row.full_domain !== 'string') continue
        const name = row.full_domain.toLowerCase()
        if (!wanted.has(name)) continue
        if (found.has(name) || !Number.isSafeInteger(row.id) || row.id <= 0) throw new DnsheError('DNSHE 域名记录异常')
        if(activeOnly&&classifyStatus(row.status)==='inactive')throw new DnsheError('DNSHE 正常状态筛选返回矛盾记录')
        found.set(name, row)
      }
      if (found.size === wanted.size || data.pagination?.has_more === false) break
      if (data.pagination?.has_more !== true) {
        if (data.subdomains.length < 200) break
        throw new DnsheError('DNSHE 分页状态无法确认')
      }
    }
    return found
  }
  const found=await list(wanted)
  // Official V2 list supports status=active. Confirm ambiguous encodings via
  // that read-only filter and the exact same owned ID, not a guessed number.
  const uncertain=new Set([...found].filter(([,row])=>classifyStatus(row.status)==='unknown').map(([name])=>name))
  const confirmed=new Map<string,Domain>()
  if(uncertain.size){
    try {
      const activeRows=await list(uncertain,true)
      for(const [name,row] of activeRows){
        const original=found.get(name)
        if(original?.id===row.id && original.expires_at===row.expires_at && original.never_expires===row.never_expires)confirmed.set(name,row)
      }
    } catch { /* Leave ambiguous status unconfirmed; never infer eligibility. */ }
  }
  const eligible: Domain[] = [], results: Result[] = []
  for (const domain of wanted) {
    const row = found.get(domain)
    if (!row) { results.push({domain,state:'missing'}); continue }
    const statusConfirmed=classifyStatus(row.status)==='active'||confirmed.has(domain)
    const state = decide(row, now, statusConfirmed)
    results.push({domain,expiresAt:row.expires_at,state,sourceStatus:statusText(row.status),statusConfirmed})
    if (state === 'eligible') eligible.push(row)
  }
  return {results, eligible}
}
export async function renewDomains(credentials: Credentials, targets: string[], now: Date, fetcher: Requester = fetch): Promise<Result[]> {
  const {results, eligible} = await inspectDomains(credentials, targets, now, fetcher)
  for (const row of eligible) {
    const result = results.find(x=>x.domain===row.full_domain.toLowerCase())!
    try {
      const data = await request(credentials,'renew',fetcher,{id:row.id})
      // The documented ordinary renewal is free, but the API has no price cap.
      // Stop remaining writes if a charge or ambiguous response appears.
      if (typeof data.charged_amount !== 'number' || data.charged_amount !== 0) {
        result.state = typeof data.charged_amount === 'number' && data.charged_amount > 0 ? 'unexpected_charge' : 'unconfirmed'
        break
      }
      const next = calendarDay(data.new_expires_at), old = calendarDay(row.expires_at)
      if (data.subdomain_id !== row.id || next === null || old === null || next <= old) {
        result.state = 'unconfirmed'; break
      }
      result.state='renewed'; result.newExpiresAt=data.new_expires_at
    } catch {
      // No automatic POST retry: a timeout can conceal a completed renewal.
      result.state='failed'; break
    }
  }
  return results
}
