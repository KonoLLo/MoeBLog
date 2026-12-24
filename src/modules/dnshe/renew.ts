/** DNSHE V2.0 free-subdomain API. No arbitrary endpoints or exposed credentials. */
export const DNSHE_CRON = '0 1 1 * *'
const ENDPOINT = 'https://api005.dnshe.com/index.php?m=domain_hub&endpoint=subdomains'
const DAY = 86_400_000
export interface Credentials { key: string; secret: string }
export type Domain = { id: number; full_domain: string; status: string; expires_at: string | null; never_expires: unknown }
export type Decision = 'eligible' | 'too_early' | 'expired_or_near_expiry' | 'permanent' | 'inactive' | 'unknown'
export type Result = { domain: string; expiresAt?: string | null; state: Decision | 'missing' | 'renewed' | 'failed' | 'unexpected_charge' | 'unconfirmed'; newExpiresAt?: string }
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
export function decide(domain: Domain, now: Date): Decision {
  if (domain.never_expires === true || domain.never_expires === 1 || domain.never_expires === '1') return 'permanent'
  if (domain.status !== 'active') return 'inactive'
  if (!(domain.never_expires === false || domain.never_expires === 0 || domain.never_expires === '0')) return 'unknown'
  const expiry = calendarDay(domain.expires_at)
  if (expiry === null || !Number.isFinite(now.getTime())) return 'unknown'
  const days = (expiry - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / DAY
  // API dates have no guaranteed timezone; leave a two-day safety buffer at
  // expiry and one day at the opening of the free window. Never renew redemption.
  if (days <= 2) return 'expired_or_near_expiry'
  if (days > 179) return 'too_early'
  return 'eligible'
}
type Requester = typeof fetch
async function request(credentials: Credentials, action: 'list' | 'renew', fetcher: Requester, options?: { id?: number; page?: number }) {
  const url = new URL(ENDPOINT)
  url.searchParams.set('action', action)
  if (action === 'list') {
    url.searchParams.set('page', String(options?.page ?? 1))
    url.searchParams.set('per_page', '200')
    url.searchParams.set('fields', 'id,full_domain,status,expires_at,never_expires')
  }
  const headers = new Headers({'X-API-Key': credentials.key, 'X-API-Secret': credentials.secret, Accept: 'application/json'})
  if (action === 'renew') headers.set('Content-Type', 'application/json')
  const response = await fetcher(url.toString(), {
    method: action === 'renew' ? 'POST' : 'GET',
    headers, redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    ...(action === 'renew' ? {body: JSON.stringify({ subdomain_id: options?.id })} : {}),
  })
  if (!response.ok) throw Error('DNSHE 请求失败（' + response.status + '）')
  const data: any = await response.json()
  if (!data || data.success !== true) throw Error('DNSHE 返回失败')
  return data
}
export async function inspectDomains(credentials: Credentials, targets: string[], now: Date, fetcher: Requester = fetch): Promise<{ results: Result[]; eligible: Domain[] }> {
  const wanted = new Set(normalizeDomains(targets))
  if (!wanted.size) return {results: [], eligible: []}
  const found = new Map<string, Domain>()
  // At most 3 pages + 20 mutations fits the documented default 30/min limit.
  // Stop without mutating anything if a complete list cannot be verified.
  for (let page = 1; ; page++) {
    if (page > 3) throw Error('DNSHE 域名数量超过安全检查上限，请缩小密钥授权范围')
    const data = await request(credentials, 'list', fetcher, {page})
    if (!Array.isArray(data.subdomains) || data.subdomains.length > 200) throw Error('DNSHE 列表格式异常')
    for (const row of data.subdomains) {
      if (!row || typeof row.full_domain !== 'string') continue
      const name = row.full_domain.toLowerCase()
      if (!wanted.has(name)) continue
      if (found.has(name) || !Number.isSafeInteger(row.id) || row.id <= 0) throw Error('DNSHE 域名记录异常')
      found.set(name, row)
    }
    if (found.size === wanted.size || data.pagination?.has_more === false) break
    if (data.pagination?.has_more !== true) {
      if (data.subdomains.length < 200) break
      throw Error('DNSHE 分页状态无法确认')
    }
  }
  const eligible: Domain[] = [], results: Result[] = []
  for (const domain of wanted) {
    const row = found.get(domain)
    if (!row) { results.push({domain,state:'missing'}); continue }
    const state = decide(row, now)
    results.push({domain,expiresAt:row.expires_at,state})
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
