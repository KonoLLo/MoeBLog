import { api } from '@/lib/api'
import { abortError, onAbort } from '@/lib/abort'
import { versionedAssetUrl } from '@/lib/assets'
import { persistRuntime, withRuntime } from '@/features/comic/comicRuntimeData'
import type { LoadedSource } from '@/features/comic/comicWorker'
import { patchComicSourceScript } from '@shared/media/sourcePatch'

export interface AdminComicSource {
  enabled: number
  source_key: string
  script: string
  is_special?: number
  preferences?: { settings?: Record<string, string | boolean | number>; search?: (string | null)[] }
}

export type SourceCapabilities = Record<'search' | 'declaredSearch' | 'category' | 'ranking' | 'rankingReady' |
  'explore' | 'detail' | 'chapters' | 'images' | 'thumbnails' | 'unsupportedSettings' | 'newer' |
  'account' | 'favorites' | 'comments', boolean>
export type AdminSource = LoadedSource & { capabilities?: SourceCapabilities }
export interface SourcePrompt {
  kind: 'input' | 'select' | 'confirm' | 'dialog'
  title: string
  content?: string
  invalid?: boolean
  options?: string[]
  initial?: number
}

export const errors = {
  limit: '诊断请求次数已达上限',
  version: '最低版本不兼容，当前兼容 1.6.0',
  unsupported: '接口未适配',
  network: '网络请求失败',
  upstream: '源站服务异常',
  limited: '请求受限，已停止',
  denied: '需要登录或源站拒绝访问',
  script: '脚本执行失败',
  timeout: '操作超时，已停止',
  decode: '图片解码失败',
  missing: '源未提供',
  empty: '数据为空',
  canceled: '已取消',
}
export type Issue = keyof typeof errors
export class ComicIssue extends Error {
  constructor(readonly kind: Issue) { super(errors[kind]) }
}

export async function adminRequest<T>(signal:AbortSignal, run:(signal:AbortSignal)=>Promise<T>) {
  const controller = new AbortController()
  const release = onAbort(signal,()=>controller.abort())
  const timer = window.setTimeout(()=>controller.abort(),15000)
  try { return await run(controller.signal) }
  catch {
    if(signal.aborted) throw abortError()
    throw new ComicIssue(controller.signal.aborted ? 'timeout' : 'network')
  } finally {
    release()
    window.clearTimeout(timer)
  }
}

export async function readAdminSource(id: number, signal: AbortSignal) {
  const { source } = await adminRequest(signal, requestSignal=>api<{ source: AdminComicSource }>('/api/comic/admin/sources/' + id, {
    signal:requestSignal, cache: 'no-store',
  }))
  return source
}

function issue(value: unknown): ComicIssue {
  return new ComicIssue(typeof value === 'string' && Object.hasOwn(errors, value) ? value as Issue : 'script')
}

// 后台单独的短生命周期 Worker，不接管阅读页的全局 Worker 或共享请求。
// 每个实例一次只做一个操作，超时直接销毁，脚本死循环也不会阻塞主线程。
export class ComicAdminSession {
  private worker = new Worker(versionedAssetUrl('/workers/venera-worker.js'), { type: 'module' })
  private seq = 0
  private pending?: (error: Error) => void
  private sourceKey = ''
  private configured = ''
  private ended = false
  onPrompt?: (prompt: SourcePrompt, answer: (value: string | number | boolean | null) => void) => void

  constructor(private mode: 'options' | 'diagnose', private signal: AbortSignal) {
    if (signal.aborted) this.close()
    else signal.addEventListener('abort', this.close, { once: true })
  }

  close = () => {
    this.signal.removeEventListener('abort', this.close)
    this.ended = true
    this.worker.terminate()
    this.pending?.(abortError())
  }

  get closed() { return this.ended }

  private request<T>(payload: object, timeout: number): Promise<T> {
    if (this.ended) return Promise.reject(abortError())
    if (this.pending) return Promise.reject(new ComicIssue('script'))
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      const finish = (error?: Error, data?: T) => {
        if (!this.pending || this.seq !== id) return
        window.clearTimeout(timer)
        this.pending = undefined
        if (error) reject(error)
        else resolve(data as T)
      }
      const timer = window.setTimeout(() => {
        finish(new ComicIssue('timeout'))
        this.close()
      }, timeout)
      this.pending = finish
      this.worker.onerror = event => {
        event.preventDefault()
        finish(new ComicIssue('script'))
        this.close()
      }
      this.worker.onmessageerror = () => { finish(new ComicIssue('script')); this.close() }
      this.worker.onmessage = ({ data }) => {
        if (this.ended) return
        if (data?.runtimeChange) {
          if (this.mode === 'options' && data.runtimeChange.key === this.configured) persistRuntime(data.runtimeChange)
          return
        }
        if (data?.id !== id || !this.pending) return
        if (data.prompt) {
          const answer = (value: string | number | boolean | null) => {
            if (this.pending && this.seq === id)
              this.worker.postMessage({ cmd:'answer', callId:id, promptId:data.promptId, value })
          }
          if (this.mode === 'options' && this.onPrompt) this.onPrompt(data.prompt, answer)
          else answer(null)
          return
        }
        if (!data.ok) finish(issue(data.reason))
        else finish(undefined, data)
      }
      try { this.worker.postMessage({ ...payload, id }) }
      catch { finish(new ComicIssue('script')) }
    })
  }

  async load(source: AdminComicSource, requestLimit = 40) {
    this.configured = source.source_key
    const input = withRuntime({
      key: this.configured, script: patchComicSourceScript(source.script),
      settings: source.preferences?.settings, hasCookie:false, hasToken:false,
      publicCategoryPresets: source.is_special === 0,
    })
    const out = await this.request<{ loaded: AdminSource[]; failed: { reason?: string }[] }>(
      { cmd:'load', mode:this.mode, requestLimit, sources:[input] }, 15000)
    const loaded = out.loaded[0]
    if (!loaded) throw issue(out.failed[0]?.reason)
    this.sourceKey = loaded.key
    return loaded
  }

  async call<T>(method: string, args: unknown[] = [], timeout = 12000) {
    const reply = await this.request<{result:T}>({ cmd:'call', sourceKey:this.sourceKey, method, args }, timeout)
    return reply.result
  }
}
