import { accepts, extension, platforms, type Game } from './platforms'

const repo = 'KonoLLo/MoeROM'
const origin = 'https://raw.githubusercontent.com/' + repo + '/main/'
const cdn = 'https://cdn.jsdelivr.net/gh/' + repo + '@main/'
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

export function remoteCovers(path: string) {
  return [cdn + path, origin + path]
}

async function request(path: string, signal: AbortSignal, timeout: number) {
  const ctrl = new AbortController()
  const stop = () => ctrl.abort()
  signal.throwIfAborted()
  signal.addEventListener('abort', stop, { once:true })
  const timer = setTimeout(stop, timeout)
  try {
    const res = await fetch(origin + path, { signal:ctrl.signal, credentials:'omit' })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    return await res.arrayBuffer()
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
  }
}

export async function fetchLibrary(signal: AbortSignal): Promise<Game[]> {
  const bytes = await request('catalog.json', signal, 20000)
  const catalog: {version:number; games:Entry[]; bios?:Resource} = JSON.parse(new TextDecoder().decode(bytes))
  if (catalog.version !== 1 || !Array.isArray(catalog.games)) throw new Error('目录格式不支持')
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

async function fetchChunk(hash: string, size: number, signal: AbortSignal) {
  const path = 'data/' + hash.slice(0,2) + '/' + hash + '.bin'
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const bytes = await request(path, signal, 120000)
      if (bytes.byteLength !== size) throw new Error('分片长度不符')
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      if (Array.from(digest, n => n.toString(16).padStart(2,'0')).join('') !== hash) throw new Error('分片校验失败')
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
  let done = 0
  async function worker() {
    while (next < chunks.length) {
      signal.throwIfAborted()
      const index = next++
      const length = Math.min(chunkSize, size - index * chunkSize)
      pieces[index] = await fetchChunk(chunks[index], length, signal)
      done += length
      progress?.(Math.floor(done / size * 100))
    }
  }
  // 限制并发，使用 Blob 按原顺序拼接，避免再分配整张光盘大小的 ArrayBuffer。
  await Promise.all([worker(),worker()])
  return new File(pieces, name)
}
