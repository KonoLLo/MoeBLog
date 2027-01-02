import { loadSiteConfig, useSiteConfig } from '@/lib/siteConfig'
import { normalizeAssetCdnBase } from '@/lib/publicAssetCdn'
import { accepts, extension, platforms, type Game } from './platforms'

const repo = 'KonoLLo/MoeROM'
const origin = 'https://raw.githubusercontent.com/' + repo + '/main/'
const cdn = 'https://cdn.jsdelivr.net/gh/' + repo + '@main/'
const api = 'https://api.github.com/repos/' + repo + '/contents/'
const snapshot = new URL('./moeRom.snapshot.json', import.meta.url).href
function configuredCdn() { return normalizeAssetCdnBase(useSiteConfig().value.rom_cdn_base) }
let preferApiUntil = 0
const chunkSize = 16 * 1024 * 1024

type Resource = { chunks: string[]; size: number }
export type Remote = Resource & { bios?: Resource; aliases?: string[] }
type Entry = Resource & {
  path: string
  title: string
  edition: string
  desc: string
  cover: string
  aliases?: string[]
}

function valid(r: Resource) {
  return r && Number.isSafeInteger(r.size) && r.size > 0 && r.size <= 2 ** 31 &&
    Array.isArray(r.chunks) && r.chunks.length === Math.ceil(r.size / chunkSize) &&
    r.chunks.every(h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h))
}

export function repositoryUrls(path: string) {
  return [...new Set([configuredCdn(), cdn, origin].filter(Boolean))].map(base => base + path)
}

async function request(url: string, signal: AbortSignal, timeout: number, size?: number, report?: (bytes:number) => void) {
  const ctrl = new AbortController()
  const stop = () => ctrl.abort()
  signal.throwIfAborted()
  signal.addEventListener('abort', stop, { once:true })
  let timer = setTimeout(stop, size ? 8000 : timeout)
  try {
    const res = await fetch(url, { signal:ctrl.signal, credentials:'omit',
      headers:url.startsWith(api) ? {Accept:'application/vnd.github.raw+json'} : undefined })
    if (!res.ok) {
      await res.body?.cancel()
      throw new Error('HTTP ' + res.status)
    }
    if (size) {
      clearTimeout(timer)
      timer = setTimeout(stop, timeout)
    }
    if (size && report && res.body) {
      const reader = res.body.getReader()
      const buffer = new Uint8Array(size)
      let offset = 0
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        if (offset + value.length > size) {
          await reader.cancel()
          throw new Error('分片长度不符')
        }
        buffer.set(value, offset)
        offset += value.length
        report(offset)
      }
      if (offset !== size) throw new Error('分片长度不符')
      return buffer.buffer
    }
    return await res.arrayBuffer()
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
  }
}

export async function fetchLibrary(signal: AbortSignal): Promise<Game[]> {
  await loadSiteConfig()
  for (const url of [...repositoryUrls('catalog.json'), snapshot]) {
    try {
      return parseCatalog(await request(url, signal, url===snapshot ? 15000 : 3000))
    } catch {
      signal.throwIfAborted()
    }
  }
  throw new Error('暂时无法读取游戏目录')
}

function parseCatalog(bytes: ArrayBuffer): Game[] {
  const catalog: {version:number; games:Entry[]; bios?:Resource} = JSON.parse(new TextDecoder().decode(bytes))
  if (catalog.version !== 1 || !Array.isArray(catalog.games) || !catalog.games.length) throw new Error('目录格式不支持')
  return catalog.games.map(entry => {
    const [platform, file, extra] = entry.path.split('/')
    const system = platforms.find(p => p.id === platform)
    if (!system || !file || extra !== undefined || !accepts(system,extension(file)) ||
        !valid(entry) || !/^covers\/[a-f0-9]{2}\/[a-f0-9]{64}\.(png|webp)$/.test(entry.cover)) {
      throw new Error('目录条目不完整')
    }
    const { title, edition, desc, cover, path, chunks, size, aliases } = entry
    const bios = system.id === 'arcade' && edition.startsWith('Neo Geo') ? catalog.bios : undefined
    // 这两套旧版街机包与默认的 FBNeo 所需文件不一致。
    const core = path === 'arcade/1941.zip' ? 'mame'
      : path === 'arcade/dino.zip' ? 'fbalpha2012_cps1' : system.core
    return { system, core, file, path, title, edition, desc, cover, remote:{ size, chunks, bios, aliases } }
  })
}

async function fetchChunk(hash: string, size: number, signal: AbortSignal, report?: (bytes:number) => void) {
  const path = 'data/' + hash.slice(0,2) + '/' + hash + '.bin'
  const raw = origin + path
  const backup = api + path + '?ref=main'
  // 自定义仓库优先，失败时保留 GitHub 备用线路。
  const urls = Date.now() < preferApiUntil ? [backup, raw, backup] : [raw, backup, raw]
  const customCdn = configuredCdn()
  if (customCdn && customCdn !== origin) urls.unshift(customCdn + path)
  for (const url of urls) {
    try {
      const bytes = await request(url, signal, 120000, size, report)
      if (bytes.byteLength !== size) throw new Error('分片长度不符')
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      if (Array.from(digest, n => n.toString(16).padStart(2,'0')).join('') !== hash) throw new Error('分片校验失败')
      preferApiUntil = url===backup ? Date.now()+300000 : 0
      return new Blob([bytes])
    } catch {
      signal.throwIfAborted()
    }
  }
  throw new Error('游戏分片下载或校验失败，请重试或选择本地文件。')
}

export async function downloadResource(resource: Resource, name: string, signal: AbortSignal, progress?: (percent:number) => void) {
  if (!valid(resource)) throw new Error('游戏文件信息不完整')
  if (!globalThis.crypto?.subtle) throw new Error('请通过 HTTPS 打开游戏库。')
  const { chunks, size } = resource
  const pieces: Blob[] = []
  let next = 0
  let received = 0
  let lastPercent = 0
  async function worker() {
    while (next < chunks.length) {
      signal.throwIfAborted()
      const index = next++
      const length = Math.min(chunkSize, size - index * chunkSize)
      let loaded = 0
      function report(bytes: number) {
        if (bytes <= loaded) return
        received += bytes - loaded
        loaded = bytes
        const percent = Math.min(99, Math.floor(received / size * 100))
        if (percent > lastPercent) progress?.(lastPercent = percent)
      }
      pieces[index] = await fetchChunk(chunks[index], length, signal, progress ? report : undefined)
      report(length)
    }
  }
  // 限制并发，使用 Blob 按原顺序拼接，避免再分配整张光盘大小的 ArrayBuffer。
  await Promise.all([worker(),worker()])
  progress?.(100)
  return new File(pieces, name)
}
