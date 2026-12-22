import { newQuickJSWASMModuleFromVariant, newVariant } from 'quickjs-emscripten-core'
import variant from '@jitl/quickjs-wasmfile-release-sync'
import wasmLocation from '@jitl/quickjs-wasmfile-release-sync/wasm?url'
import cryptoJs from 'crypto-js/crypto-js.js?raw'
import bigInt from 'big-integer/BigInteger.js?raw'
import { invokePlugin, type Relay, type RelayRequest, type RelayResponse } from './runtime'
import { relayKuwoDirect } from './relay'
import { type Plugin } from '../../../src/modules/musicCatalog'
import { MORO_GATEWAY, mergeCooldown, retryDeadline } from '../../../src/lib/musicCooldown'
import { UPSTREAM_LIMIT_MESSAGE } from './errors'

const engine = newQuickJSWASMModuleFromVariant(newVariant(variant, { wasmLocation }))
let moroCooldownUntil = 0

function relayFor(plugin: Plugin): Relay {
  return async (request: RelayRequest) => {
    let hostname = ''
    let moro = false
    try {
      const parsed = new URL(request.url)
      hostname = parsed.hostname
      moro = parsed.origin === MORO_GATEWAY
      if (parsed.protocol !== 'https:' || parsed.port) hostname = ''
    } catch {}
    if (moro && moroCooldownUntil > Date.now())
      throw Object.assign(Error(UPSTREAM_LIMIT_MESSAGE), { code: 'rate_limited' })
    // A Kuwo chart can request one optional portrait per track in series.
    // It is not a supported relay endpoint. Fail locally so the list uses its embedded covers.
    if (hostname === 'artistpicserver.kuwo.cn' && new URL(request.url).pathname === '/pic.web')
      throw Object.assign(Error('歌手图片接口不支持转发'), { code: 'forbidden' })
    const direct = await relayKuwoDirect(request)
    if (direct) return direct
    const login = plugin.authHost && hostname === plugin.authHost ? { loginId: plugin.id, hash: plugin.hash } : {}
    let response: Response
    try {
      response = await fetch('/api/music/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        body: JSON.stringify({
          url: request.url,
          method: request.method,
          body: request.body,
          headers: request.headers,
          responseType: request.responseType,
          ...login,
        }),
        signal: AbortSignal.timeout(12000),
      })
    } catch (e) {
      const name = (e as { name?: string } | null)?.name
      if (name === 'TimeoutError' || name === 'AbortError')
        throw Object.assign(Error('上游请求超时'), { code: 'timeout' })
      throw Object.assign(Error('上游请求失败'), { code: 'network' })
    }
    if (moro && response.status === 429) {
      moroCooldownUntil = mergeCooldown(moroCooldownUntil, retryDeadline(response.headers.get('Retry-After')))
      // The host worker owns this notice; the untrusted QuickJS plugin never
      // receives it or gains a way to send messages to other workers.
      self.postMessage({ kind: 'moroCooldown', until: moroCooldownUntil })
    }
    if (!response.ok) {
      let payload: { error?: unknown; code?: unknown } | null = null
      try {
        payload = await response.json()
      } catch {}
      const code =
        typeof payload?.code === 'string'
          ? payload.code
          : response.status === 429
            ? 'rate_limited'
            : response.status === 403
              ? 'forbidden'
              : response.status === 400
                ? 'bad_request'
                : 'network'
      const message =
        typeof payload?.error === 'string'
          ? payload.error
          : response.status === 429
            ? '上游音乐服务请求过于频繁，请稍后重试或切换音源'
            : response.status === 403
              ? '该请求不在音乐源白名单内'
              : '上游请求失败'
      throw Object.assign(Error(message), { code })
    }
    const text = await response.text()
    let data: RelayResponse
    try {
      data = JSON.parse(text)
    } catch {
      throw Object.assign(Error('上游响应格式无效'), { code: 'network' })
    }
    if (!data || typeof data.status !== 'number' || !data.headers || typeof data.headers !== 'object')
      throw Object.assign(Error('上游响应格式无效'), { code: 'network' })
    return data
  }
}

const scripts = new Map<string, string>()
async function source(plugin: Plugin) {
  if (!plugin) throw Object.assign(Error('未知音源'), { code: 'not_found' })
  const cached = scripts.get(plugin.hash)
  if (cached) return cached
  const res = await fetch('/api/music/plugin/' + plugin.id + '?v=' + plugin.hash, {
    credentials: 'omit',
  })
  if (!res.ok) {
    let payload: { error?: unknown } | null = null
    try {
      payload = await res.json()
    } catch {}
    const message =
      typeof payload?.error === 'string'
        ? payload.error
        : res.status === 404
          ? '音源不存在或已停用'
          : res.status === 503
            ? '音源同步中，请稍后重试'
            : '插件下载失败'
    throw Object.assign(Error(message), { code: res.status === 404 ? 'not_found' : 'download' })
  }
  const bytes = await res.arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') !== plugin.hash)
    throw Object.assign(Error('插件版本发生变化，已停止加载'), { code: 'integrity' })
  const code = new TextDecoder().decode(bytes)
  scripts.set(plugin.hash, code)
  return code
}

self.onmessage = async ({ data }) => {
  if (data?.kind === 'moroCooldown') {
    moroCooldownUntil = mergeCooldown(moroCooldownUntil, data.until)
    return
  }
  moroCooldownUntil = mergeCooldown(moroCooldownUntil, data?.moroCooldownUntil)
  try {
    const result = await invokePlugin(
      await engine,
      { cryptoJs, bigInt },
      await source(data.plugin),
      data.method,
      data.args,
      relayFor(data.plugin),
    )
    self.postMessage({ result })
  } catch (e) {
    const error = e as { message?: unknown; code?: unknown } | null
    const message =
      typeof error?.message === 'string' && error.message ? error.message : '音源暂不可用，请稍后重试'
    const code = typeof error?.code === 'string' ? error.code : undefined
    self.postMessage({ error: message, ...(code ? { code } : {}) })
  }
}
