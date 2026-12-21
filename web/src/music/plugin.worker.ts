import { newQuickJSWASMModuleFromVariant, newVariant } from 'quickjs-emscripten-core'
import variant from '@jitl/quickjs-wasmfile-release-sync'
import wasmLocation from '@jitl/quickjs-wasmfile-release-sync/wasm?url'
import library from 'crypto-js/crypto-js.js?raw'
import { invokePlugin, type Relay } from './runtime'
import { type Plugin } from '../../../src/modules/musicCatalog'

const engine = newQuickJSWASMModuleFromVariant(newVariant(variant, { wasmLocation }))
const cache = new Map<string, { expires: number; data: unknown }>()
const relayFor = (plugin:Plugin):Relay => async (url, method, body, headers) => {
  // The player endpoint permits anonymous browser reads. Resolve near the listener.
  if (plugin.authHost!=='nmobi.kuwo.cn' && method === 'GET' && url.startsWith('https://nmobi.kuwo.cn/mobi.s?') && url.length <= 4096) {
    try {
      const response = await fetch(url, {
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(5000),
      })
      if (response.ok) {
        const result = await response.json()
        if (result?.data?.url) return result
      }
    } catch {
      // Browser transport unavailable; use the same bounded endpoint on the server.
    }
  }
  // Charts share the configuration endpoint but have distinct request bodies.
  const config = url.startsWith('https://moro.cn.mt/api/') && /^\{"action":"(?:open|plan)"\}$/.test(body)
  const saved = cache.get(url)
  if (config && saved && saved.expires > Date.now()) return saved.data
  const res = await fetch('/api/music/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'omit',
    body: JSON.stringify({ url, method, body, headers, ...(plugin.authHost===new URL(url).hostname?{loginId:plugin.id,hash:plugin.hash}:{}) }),
    signal: AbortSignal.timeout(11000),
  })
  if (!res.ok) throw Error('接口暂不可用')
  const text = await res.text()
  let data
  try {
    data = JSON.parse(text)
  } catch {
    return text
  }
  if (config && data?.code === 0) cache.set(url, { expires: Date.now() + 1800000, data })
  return data
}

const scripts = new Map<string, string>()
async function source(plugin:Plugin) {
  if (!plugin) throw Error('未知音源')
  const id=plugin.id
  const cached = scripts.get(plugin.hash)
  if (cached) return cached
  const res = await fetch('/api/music/plugin/' + id + '?v=' + plugin.hash + (plugin.custom?'&custom=1':''), { credentials: 'omit' })
  if (!res.ok) throw Error('插件下载失败')
  const bytes = await res.arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') !== plugin.hash)
    throw Error('插件版本发生变化，已停止加载')
  const code = new TextDecoder().decode(bytes)
  scripts.set(plugin.hash, code)
  return code
}

self.onmessage = async ({ data }) => {
  try {
    const result = await invokePlugin(
      await engine,
      library,
      await source(data.plugin),
      data.method,
      data.args,
      relayFor(data.plugin),
    )
    self.postMessage({ result })
  } catch (e) {
    const msg = e instanceof Error ? e.message : ''
    self.postMessage({ error: msg.startsWith('插件版本') ? msg : '音源暂不可用，请稍后重试' })
  }
}
