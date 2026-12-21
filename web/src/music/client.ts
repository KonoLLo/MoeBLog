import {loadSiteConfig} from '@/lib/siteConfig'
import { musicCatalog } from '../../../src/modules/musicCatalog'

let count = 0
const idle: Worker[] = []
const cleanup = new WeakMap<Worker, number>()
const waiting: ((w: Worker) => void)[] = []
function acquire(): Promise<Worker> {
  if (idle.length) {
    const w = idle.pop()!
    clearTimeout(cleanup.get(w))
    return Promise.resolve(w)
  }
  if (count >= 2) return new Promise((resolve) => waiting.push(resolve))
  const worker = new Worker(new URL('./plugin.worker.ts', import.meta.url), { type: 'module' })
  count++
  return Promise.resolve(worker)
}

export async function call(id: string, method: string, ...args: unknown[]): Promise<any> {
  const cfg=await loadSiteConfig()
  const plugin=musicCatalog(cfg.music_plugins).find(p=>p.id===id)
  if(!plugin||cfg.music_sources!==undefined&&!cfg.music_sources.split(',').includes(id))throw Error('音源已停用')
  const w = await acquire()
  let healthy = false
  try {
    return await new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => reject(Error('音源超时')), 28000)
      w.onerror = (e) => {
        clearTimeout(timer)
        reject(Error(e.message || '加载失败'))
      }
      w.onmessage = ({ data }) => {
        clearTimeout(timer)
        healthy = true
        if (data.error) reject(Error(data.error))
        else resolve(data.result)
      }
      w.postMessage(JSON.parse(JSON.stringify({ id, method, args, plugin })))
    })
  } finally {
    w.onmessage = w.onerror = null
    if (healthy) {
      idle.push(w)
      cleanup.set(
        w,
        window.setTimeout(() => {
          const i = idle.indexOf(w)
          if (i === -1) return
          idle.splice(i, 1)
          w.terminate()
          count--
        }, 120000),
      )
    } else {
      w.terminate()
      count--
    }
    if (waiting.length) void acquire().then(waiting.shift()!)
  }
}
