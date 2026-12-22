/**
 * 小说源账号密码登录/续期协议（爱丽丝书屋 /api/v1/auth/*）。
 * 该模块保持零运行时依赖，便于单测直接导入，也避免把凭据逻辑散落到路由里。
 */

export const BOOK_RELOGIN_MESSAGE = '书源登录已失效，需要重新登录'
export const BOOK_REFRESH_FAILED_MESSAGE = '书源登录续期失败，请稍后重试或重新登录'
export const BOOK_AUTH_ERROR_RELOGIN = 'relogin_required'
export const BOOK_RELOGIN_CODE = 'MOE_SOURCE_RELOGIN_REQUIRED'
export const BOOK_REFRESH_FAILED_CODE = 'MOE_SOURCE_REFRESH_FAILED'

const AUTH_TIMEOUT_MS = 15_000
const MAX_AUTH_BODY_BYTES = 512 * 1024
const MAX_TOKEN = 8192
const CONTROL_RE = /[\u0000-\u001f\u007f]/
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export interface AliceTokenBundle {
  token: string
  refreshToken: string
  expiresIn: number
  user: string
}

export type AliceFail = { ok: false; kind: 'invalid' | 'transient'; error: string }
export type CaptchaResult = { ok: true; captchaId: string; image: string } | AliceFail
export type LoginResult = ({ ok: true } & AliceTokenBundle) | AliceFail
export type RefreshResult = ({ ok: true } & AliceTokenBundle) | { ok: false; kind: 'auth' | 'transient'; error: string }

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function isCaptchaLoginScript(loginUrl: string): boolean {
  return ['/api/v1/auth/captcha', '/api/v1/auth/login', 'captcha_id', 'captcha_answer'].every(marker => loginUrl.includes(marker))
}

/** Inspect metadata only; never execute loginUrl or loginUi as administrator. */
export type BookLoginMode = 'captcha' | 'website' | 'native' | 'https-required' | 'none'
export function inspectBookLogin(loginUrl: unknown, hasLoginUi: boolean, sourceUrl: string): {
  mode: BookLoginMode; page?: string
} {
  const login = typeof loginUrl === 'string' ? loginUrl.trim() : ''
  if (isCaptchaLoginScript(login)) {
    return {mode: bookCredentialAuthBase(sourceUrl) ? 'captcha' : 'https-required'}
  }
  // A literal URL can be opened by the administrator. Code or a native
  // action is not a URL, even when it contains an HTTPS URL in its body.
  if (/^https:\/\/[^\s\\]+$/i.test(login) && !/[<>{}"'\x00-\x1f\x7f]/.test(login)) {
    try {
      const parsed = new URL(login)
      if (bookCredentialAuthBase(parsed.href) && !parsed.username && !parsed.password) {
        return {mode:'website',page:parsed.href}
      }
    } catch { /* fall through to native/unsupported */ }
  }
  if (/^http:\/\/[^\s\\]+$/i.test(login)) return {mode:'https-required'}
  return {mode: login || hasLoginUi ? 'native' : 'none'}
}

export function hasBookAccountLogin(ruleJson: string): boolean {
  try {
    const obj = JSON.parse(ruleJson) as Record<string, unknown>
    const loginUrl = typeof obj?.loginUrl === 'string' ? obj.loginUrl : ''
    return isCaptchaLoginScript(loginUrl)
  } catch {
    return false
  }
}

function isAllowedAuthHost(hostname: string): boolean {
  let h = (hostname || '').trim().toLowerCase()
  if (h.startsWith('[') && h.endsWith(']')) return false
  h = h.replace(/\.+$/, '')
  if (!h || h.includes(':')) return false
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.home.arpa')) {
    return false
  }
  if (!h.includes('.')) return false
  if (/^[\d.]+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return false
  if (/[\s/@]/.test(h)) return false
  return true
}

export function bookAuthBase(sourceUrl: string): string | null {
  const raw = String(sourceUrl || '').trim()
  if (!raw) return null
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (u.username || u.password) return null
  if (!isAllowedAuthHost(u.hostname)) return null
  return u.origin
}

/** Login and refresh send credentials: never allow cleartext HTTP. */
export function bookCredentialAuthBase(sourceUrl: string): string | null {
  const base=bookAuthBase(sourceUrl)
  return base?.startsWith('https://') ? base : null
}

interface RawAuthResponse {
  status: number
  text: string
  json: Record<string, unknown> | null
}

async function readLimitedText(res: Response): Promise<string | null> {
  const len = Number(res.headers.get('content-length') ?? '')
  if (Number.isFinite(len) && len > MAX_AUTH_BODY_BYTES) return null
  if (!res.body) {
    try {
      const text = await res.text()
      return text.length > MAX_AUTH_BODY_BYTES ? null : text
    } catch {
      return null
    }
  }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_AUTH_BODY_BYTES) {
        await reader.cancel().catch(() => undefined)
        return null
      }
      chunks.push(value)
    }
  } catch {
    return null
  }
  const buf = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    buf.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(buf)
}

async function postJson(
  base: string,
  path: string,
  payload: Record<string, unknown>,
): Promise<{ ok: true; res: RawAuthResponse } | { ok: false; error: string }> {
  if (bookCredentialAuthBase(base) !== base) return {ok:false,error:'书源登录需要合法的 HTTPS 服务地址'}
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/plain, */*',
        'User-Agent': USER_AGENT,
        Referer: `${base}/`,
        Origin: base,
      },
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: controller.signal,
    })
  } catch {
    clearTimeout(timer)
    return { ok: false, error: '连接源站失败' }
  }
  let text: string | null
  try {
    text = await readLimitedText(res)
  } catch {
    text = null
  } finally {
    clearTimeout(timer)
  }
  if (text === null) return { ok: false, error: '源站响应异常' }
  let json: Record<string, unknown> | null = null
  try {
    const parsed = JSON.parse(text)
    if (isPlainObject(parsed)) json = parsed
  } catch {
    json = null
  }
  return { ok: true, res: { status: res.status, text, json } }
}

function looksLikeHtmlOrShield(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  const head = trimmed.slice(0, 4096).toLowerCase()
  if (
    head.includes('ui-uam-box') ||
    head.includes('fl_ua_p') ||
    head.includes('checking your browser') ||
    head.includes('challenge-platform') ||
    head.includes('cf-chl')
  ) {
    return true
  }
  return trimmed.startsWith('<')
}

function cleanMessage(raw: string): string {
  return raw.replace(CONTROL_RE, '').replace(/\s+/g, ' ').trim().slice(0, 200)
}

function errorMessageFromJson(json: Record<string, unknown> | null): string {
  if (!json) return ''
  for (const key of ['message', 'msg', 'error', 'detail']) {
    const v = json[key]
    if (typeof v === 'string' && v.trim()) return cleanMessage(v)
    if (isPlainObject(v) && typeof v.message === 'string' && v.message.trim()) return cleanMessage(v.message)
  }
  for (const key of ['data', 'error']) {
    const v = json[key]
    if (isPlainObject(v)) {
      for (const inner of ['message', 'msg', 'error']) {
        const iv = v[inner]
        if (typeof iv === 'string' && iv.trim()) return cleanMessage(iv)
      }
    }
  }
  return ''
}

function jsonCode(json: Record<string, unknown> | null): number | null {
  if (!json) return null
  for (const key of ['code', 'status']) {
    const v = json[key]
    if (typeof v === 'number' && Number.isFinite(v)) return v
    if (typeof v === 'string' && /^\d+$/.test(v)) return Number(v)
  }
  return null
}

function parseTokenBundle(json: Record<string, unknown> | null): AliceTokenBundle | null {
  if (!json) return null
  const data = isPlainObject(json.data) ? json.data : {}
  const tokens = isPlainObject(data.tokens) ? data.tokens : {}
  const jsonTokens = isPlainObject(json.tokens) ? json.tokens : {}

  const pick = (...candidates: unknown[]): string => {
    for (const c of candidates) {
      if (typeof c !== 'string') continue
      const s = c.trim()
      if (!s || s.length > MAX_TOKEN || CONTROL_RE.test(s)) continue
      return s
    }
    return ''
  }

  const token = pick(
    tokens.access_token,
    jsonTokens.access_token,
    data.access_token,
    data.token,
    json.access_token,
    json.token,
  )
  if (!token) return null
  const refreshToken = pick(
    tokens.refresh_token,
    jsonTokens.refresh_token,
    data.refresh_token,
    json.refresh_token,
  )
  const rawExp =
    tokens.expires_in ?? jsonTokens.expires_in ?? data.expires_in ?? json.expires_in ?? undefined
  const n = Number(rawExp)
  const expiresIn = Number.isFinite(n) && n > 0 && n <= 30 * 86400 ? n : 7200
  const userObj = isPlainObject(data.user) ? data.user : isPlainObject(json.user) ? json.user : null
  const user = userObj ? cleanMessage(String(userObj.nickname || userObj.email || '')) : ''
  return { token, refreshToken, expiresIn, user }
}

function transient(message: string): AliceFail {
  return { ok: false, kind: 'transient', error: message }
}
function invalid(message: string): AliceFail {
  return { ok: false, kind: 'invalid', error: message }
}

export async function fetchAliceCaptcha(base: string): Promise<CaptchaResult> {
  const out = await postJson(base, '/api/v1/auth/captcha', {})
  if (!out.ok) return transient(`获取验证码失败：${out.error}`)
  const { res } = out
  if (res.json) {
    if (res.status >= 500 || res.status === 429 || res.status === 408) {
      return transient('获取验证码失败：源站服务暂时不可用，请稍后重试')
    }
    const data = isPlainObject(res.json.data) ? res.json.data : res.json
    const captchaId = typeof data.captcha_id === 'string' ? data.captcha_id.trim() : ''
    let image = typeof data.image === 'string' ? data.image.trim() : ''
    if (!captchaId || !image) {
      const msg = errorMessageFromJson(res.json)
      return invalid(msg ? `获取验证码失败：${msg}` : '验证码接口返回异常')
    }
    if (captchaId.length > 256 || CONTROL_RE.test(captchaId)) {
      return invalid('验证码接口返回异常')
    }
    if (!/^(data:image\/|https?:\/\/)/i.test(image)) {
      if (/^[A-Za-z0-9+/=\s]+$/.test(image)) image = `data:image/png;base64,${image.replace(/\s+/g, '')}`
      else return invalid('验证码接口返回的图片格式无法识别')
    }
    if (/^https?:\/\//i.test(image)) {
      const imageUrl = bookAuthBase(image)
      if (!imageUrl) return invalid('验证码接口返回的图片地址不合法')
    }
    if (image.length > 700_000) return invalid('验证码图片太大')
    return { ok: true, captchaId, image }
  }
  if (
    looksLikeHtmlOrShield(res.text) ||
    res.status >= 500 ||
    res.status === 429 ||
    res.status === 408 ||
    (res.status >= 300 && res.status < 400)
  ) {
    return transient('获取验证码失败：源站返回验证页或暂时不可用，请稍后重试')
  }
  return invalid(`获取验证码失败（${res.status}）`)
}

export interface AliceLoginInput {
  account: string
  password: string
  captchaId: string
  captchaAnswer: string
}

export async function aliceLogin(base: string, input: AliceLoginInput): Promise<LoginResult> {
  const out = await postJson(base, '/api/v1/auth/login', {
    email: input.account,
    password: input.password,
    captcha_id: input.captchaId,
    captcha_answer: input.captchaAnswer,
  })
  if (!out.ok) return transient(`登录失败：${out.error}`)
  const { res } = out
  if (res.json) {
    const tokens = parseTokenBundle(res.json)
    if (tokens) return { ok: true, ...tokens }
    const code = jsonCode(res.json)
    const msg = errorMessageFromJson(res.json)
    if (res.status >= 500 || res.status === 429 || res.status === 408 || (code !== null && code >= 500)) {
      return transient('登录失败：登录服务暂时不可用，请稍后重试')
    }
    return invalid(msg ? `登录失败：${msg}` : '登录失败：账号、密码或验证码错误')
  }
  if (
    looksLikeHtmlOrShield(res.text) ||
    res.status >= 500 ||
    res.status === 429 ||
    res.status === 408 ||
    (res.status >= 300 && res.status < 400) ||
    (res.status >= 200 && res.status < 300)
  ) {
    return transient('登录失败：源站返回验证页或暂时不可用，请稍后重试')
  }
  if (res.status >= 400 && res.status < 500) return invalid('登录失败：账号、密码或验证码错误')
  return transient('登录失败：源站响应异常，请稍后重试')
}

const AUTH_REJECT_RE =
  /unauthorized|unauthenticated|not[_\s-]*authenticated|not[_\s-]*logged[_\s-]*in|login[_\s-]*required|auth(?:entication|orization)?[_\s-]*(?:required|failed|expired|invalid)|token[_\s-]*(?:required|expired|invalid|missing)|invalid[_\s-]*token|missing[_\s-]*token|jwt|session[_\s-]*expired|invalid[_\s-]*grant|请先登录|未登录|需要登录|登录(?:已|已失效|失效|过期)|认证失败|鉴权失败|令牌(?:无效|过期|失效)|凭证(?:无效|过期|失效)/i

export async function aliceRefresh(base: string, refreshToken: string): Promise<RefreshResult> {
  const rt = String(refreshToken || '').trim()
  if (!rt) return { ok: false, kind: 'auth', error: '没有可用的 refresh_token' }
  const out = await postJson(base, '/api/v1/auth/refresh', { refresh_token: rt })
  if (!out.ok) return { ok: false, kind: 'transient', error: `续期失败：${out.error}` }
  const { res } = out
  if (res.json) {
    const tokens = parseTokenBundle(res.json)
    if (tokens) {
      return { ok: true, ...tokens, refreshToken: tokens.refreshToken || rt }
    }
    const code = jsonCode(res.json)
    const msg = errorMessageFromJson(res.json)
    if (res.status >= 500 || res.status === 429 || res.status === 408 || (code !== null && code >= 500)) {
      return { ok: false, kind: 'transient', error: '续期服务暂时不可用，请稍后重试' }
    }
    if (
      res.status === 400 ||
      res.status === 401 ||
      res.status === 403 ||
      res.status === 422 ||
      code === 400 ||
      code === 401 ||
      code === 403 ||
      AUTH_REJECT_RE.test(msg)
    ) {
      return { ok: false, kind: 'auth', error: msg || 'refresh_token 已失效' }
    }
    return { ok: false, kind: 'transient', error: msg || '续期接口返回异常' }
  }
  if (
    looksLikeHtmlOrShield(res.text) ||
    res.status >= 500 ||
    res.status === 429 ||
    res.status === 408 ||
    (res.status >= 300 && res.status < 400) ||
    (res.status >= 200 && res.status < 300)
  ) {
    return { ok: false, kind: 'transient', error: '续期接口返回验证页或暂时不可用' }
  }
  if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 422) {
    return { ok: false, kind: 'auth', error: 'refresh_token 已失效' }
  }
  return { ok: false, kind: 'transient', error: `续期失败（${res.status}）` }
}

export function isBookAuthFailure(status: number, bodyText: string): boolean {
  if (status !== 401 && status !== 403) return false
  const text = (bodyText || '').trim()
  if (!text) return status === 401
  if (looksLikeHtmlOrShield(text)) return false
  if (text.includes('READER_TICKET_REQUIRED')) return false
  if (status === 401) return true
  let json: Record<string, unknown> | null = null
  try {
    const parsed = JSON.parse(text)
    if (isPlainObject(parsed)) json = parsed
  } catch {
    json = null
  }
  if (!json) return false
  const code = jsonCode(json)
  if (code === 401) return true
  const codeStr = typeof json.code === 'string' ? json.code : ''
  if (codeStr && /READER_TICKET|CAN_READ_FALSE/i.test(codeStr)) return false
  const parts: string[] = []
  for (const key of ['code', 'error', 'message', 'msg', 'detail']) {
    const v = json[key]
    if (typeof v === 'string') parts.push(v)
  }
  if (isPlainObject(json.data)) {
    for (const key of ['code', 'error', 'message', 'msg']) {
      const v = json.data[key]
      if (typeof v === 'string') parts.push(v)
    }
  }
  return AUTH_REJECT_RE.test(parts.join(' '))
}
