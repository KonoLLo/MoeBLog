import { normalizeEmbyUrl, type EmbyServer } from '@shared/media/emby'
import { within } from '@/lib/mediaRuntime'

type Params = Record<string, string | number | boolean | undefined>
type Authentication = { User?: { Id?: string; Name?: string }; AccessToken?: string }
type Method = 'GET' | 'POST' | 'DELETE'

function deviceId() {
  // 浏览器只保存设备标识。用户授权由后台管理。
  const key = 'moe.emby.device'
  try {
    const id = sessionStorage.getItem(key)
    if (id && /^[\da-f-]{36}$/i.test(id)) return id
    const fresh = crypto.randomUUID()
    sessionStorage.setItem(key, fresh)
    return fresh
  } catch {
    return crypto.randomUUID()
  }
}

function endpoint(base: string, path: string, params?: Params) {
  const root = new URL(base + '/emby/')
  const invalid = () => new Error('该媒体地址不属于当前 Emby 服务器')
  if (!path || /[\\\s]|^\/\/|%(?:2f|5c|2e)/i.test(path.split('?')[0])) throw invalid()
  const relative = path.replace(/^\/?(?:emby\/)?/i, '')
  const url = new URL(path.startsWith(root.pathname) ? path : relative, root)
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname) ||
      url.username || url.password || url.hash) throw invalid()
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined) url.searchParams.set(key, String(value))
  }
  return url
}

export class EmbyClient {
  readonly deviceId = deviceId()
  readonly base: string
  userId = ''
  name = ''
  #token = ''
  #expired = false

  constructor(server: EmbyServer, private expired: () => void) {
    this.base = normalizeEmbyUrl(server.url)
    if (!server.enabled || !this.base) throw Error('服务器未启用或地址无效')
  }

  static connect(server: EmbyServer, account: EmbyAccess, expired: () => void) {
    const client = new EmbyClient(server, expired)
    if (account.id !== server.id || account.url !== client.base || !account.token ||
        !/^[\w-]{1,128}$/.test(account.userId)) throw Error('影库配置已改变，请重新打开')
    client.name = account.name
    client.userId = account.userId
    client.#token = account.token
    return client
  }

  private async request<T>(method: Method, path: string, params?: Params, body?: unknown,
    signal?: AbortSignal, keepalive = false, login = false): Promise<T> {
    if (!login && (!this.#token || this.#expired)) throw Error('请重新登录 Emby')
    const url = endpoint(this.base, path, params)
    const headers = new Headers({
      Accept: 'application/json',
      Authorization: 'Emby Client="MoeBLog", Device="Web", DeviceId="' + this.deviceId + '", Version="1.0.0"' +
        (this.userId ? ', UserId="' + this.userId + '"' : ''),
    })
    if (this.#token) headers.set('X-Emby-Token', this.#token)
    if (body !== undefined) headers.set('Content-Type', 'application/json')
    const parent = signal || new AbortController().signal
    let result: { status: number; data?: T }
    try {
      result = await within(parent, keepalive ? 5000 : 15000, async active => {
        const res = await fetch(url, { method, headers, credentials: 'omit', redirect: 'error',
          cache: 'no-store', referrerPolicy: 'no-referrer', keepalive, signal: active,
          body: body !== undefined ? JSON.stringify(body) : undefined })
        if (!res.ok || res.status === 204) return { status: res.status }
        const raw = await res.text()
        return { status: res.status, data: raw ? JSON.parse(raw) as T : undefined }
      })
    } catch (error) {
      parent.throwIfAborted()
      if (error instanceof SyntaxError) throw Error('服务器未返回 Emby 数据，请核对地址和反向代理路径')
      if (error instanceof Error && error.name === 'TimeoutError') throw Error('连接 Emby 超时，请稍后重试')
      throw Error('无法连接 Emby，请检查网络、HTTPS 证书和跨域设置')
    }
    parent.throwIfAborted()
    if (result.status === 401 && !login && !this.#expired) {
      this.#expired = true
      this.#token = ''
      this.expired()
    }
    if (login && [400, 401, 403].includes(result.status)) throw Error('登录失败，请检查 Emby 账号、密码和访问权限')
    if (result.status === 401) throw Error('Emby 登录已失效，请重新登录')
    if (result.status === 403) throw Error('当前 Emby 用户没有访问权限')
    if (result.status === 404) throw Error('未找到 Emby 服务或该媒体已被移除')
    if (result.status < 200 || result.status >= 300) throw Error('Emby 请求失败（' + result.status + '）')
    return result.data as T
  }

  async login(username: string, password: string, signal: AbortSignal) {
    const auth = await this.request<Authentication>('POST', '/Users/AuthenticateByName', undefined,
      { Username: username.trim(), Pw: password }, signal, false, true)
    if (!auth?.User?.Id || !/^[\w-]+$/.test(auth.User.Id) || typeof auth.AccessToken !== 'string' ||
        !auth.AccessToken || /\s/.test(auth.AccessToken)) throw Error('服务器未返回有效的登录信息')
    this.userId = auth.User.Id
    this.name = auth.User.Name || username.trim()
    this.#token = auth.AccessToken
    return { url: this.base, userId: this.userId, name: this.name, token: this.#token }
  }

  get<T>(path: string, params?: Params, signal?: AbortSignal) {
    return this.request<T>('GET', path, params, undefined, signal)
  }

  post<T>(path: string, body: unknown, signal?: AbortSignal) {
    return this.request<T>('POST', path, undefined, body, signal)
  }

  delete<T>(path: string, signal?: AbortSignal) {
    return this.request<T>('DELETE', path, undefined, undefined, signal)
  }

  report(event: 'start' | 'progress' | 'stop', data: object) {
    const suffix = { start: '', progress: '/Progress', stop: '/Stopped' }[event]
    return this.request<void>('POST', '/Sessions/Playing' + suffix, undefined, data, undefined, event === 'stop')
  }

  stopEncoding(session: string) {
    return this.request<void>('DELETE', '/Videos/ActiveEncodings',
      { DeviceId: this.deviceId, PlaySessionId: session }, undefined, undefined, true)
  }

  // <video> 和 <img> 不能自行设置认证头。只为本次登录的 Emby 媒体生成带用户授权的 URL。
  media(path: string, params?: Params) {
    if (!this.#token || this.#expired) throw Error('请重新登录 Emby')
    const url = endpoint(this.base, path, params)
    for (const name of [...url.searchParams.keys()]) {
      if (name.toLowerCase() === 'api_key') url.searchParams.delete(name)
    }
    url.searchParams.set('api_key', this.#token)
    return url.href
  }

  image(id: string, tag: string, width = 400) {
    return this.media('/Items/' + encodeURIComponent(id) + '/Images/Primary',
      { tag: tag || undefined, maxWidth: width, quality: 85 })
  }

  forget() {
    this.#expired = true
    this.#token = ''
  }

}

export type EmbyAccess = { id: string; url: string; name: string; userId: string; token: string }
