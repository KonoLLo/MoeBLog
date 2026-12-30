import type { Bindings } from '../../lib/types'
import { BACKUP_ROOT } from '../../lib/backupPath'
import { backupModules } from '../../../shared/maintenance/backup'
import type { BackupEntry, Manifest } from '../../../shared/maintenance/jobs'
import type { BackupPage } from './backupData'

export const keyReady = (env:Bindings) => /^[a-f0-9]{64}$/i.test(env.BACKUP_SECRET?.trim() ?? '')
export const validId = (id:unknown): id is string => typeof id === 'string' && /^\d{13}-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(id)
export function backupId(now = Date.now()) {
  return String(9999999999999 - now).padStart(13,'0') + '-' + crypto.randomUUID()
}
const text = new TextEncoder()
const binary = { contentType:'application/octet-stream', cacheControl:'private, no-store' }
export class BackupError extends Error {}
const corrupt = () => new BackupError('备份缺失、密钥不符或校验失败，已停止操作')

/** 每个对象分别认证，密文与所属站点、版本、备份 ID、页码绑定。原图名只在加密数据页中。 */
export async function archive(env: Bindings) {
  const bucket = env.IMG_BUCKET
  if (!bucket || !keyReady(env)) throw new BackupError('请配置图片 R2 绑定和独立的 BACKUP_SECRET')
  const raw = Uint8Array.from(env.BACKUP_SECRET!.trim().match(/../g)!, x => parseInt(x,16))
  const key = await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt'])
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',raw))
  const root = BACKUP_ROOT + 'v1/' + Array.from(hash.slice(0,16), b=>b.toString(16).padStart(2,'0')).join('') + '/'
  function check(id:string) {
    if (!validId(id)) throw new BackupError('备份编号无效')
    return id
  }
  const prefix = (id:string) => root + 'parts/' + check(id) + '/'
  const meta = (id:string) => root + 'index/' + check(id)
  async function put(path:string, data:Uint8Array | ArrayBuffer, extra?:Record<string,string>) {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const sealed = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:text.encode(path)},key,data)
    const bytes = new Uint8Array(12 + sealed.byteLength)
    bytes.set(iv)
    bytes.set(new Uint8Array(sealed),12)
    await bucket!.put(path,bytes,{httpMetadata:binary,customMetadata:extra})
    return bytes.byteLength
  }
  async function get(path:string) {
    const obj = await bucket!.get(path)
    if (!obj || obj.size > 12 * 1024 * 1024 || obj.size < 28) throw corrupt()
    const bytes = new Uint8Array(await obj.arrayBuffer())
    return crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.subarray(0,12),additionalData:text.encode(path)},key,
      bytes.subarray(12)).catch(()=>{ throw corrupt() })
  }
  const encode = (value:unknown) => text.encode(JSON.stringify(value))
  async function json<T>(path:string):Promise<T> {
    const bytes = await get(path)
    try { return JSON.parse(new TextDecoder().decode(bytes)) } catch { throw corrupt() }
  }
  async function manifest(id:string) {
    const m = await json<Manifest>(meta(id))
    if (m.id !== id || m.version !== 1 || !Number.isSafeInteger(m.pages) || m.pages < 1 ||
      !m.counts || !['manual','auto','safety'].includes(m.origin)) throw corrupt()
    backupModules(m.modules)
    return m
  }
  async function list(cursor?:string) {
    const startAfter = cursor ? meta(cursor) : undefined
    const query = { prefix:root+'index/', include:['customMetadata'], startAfter, limit:30 }
    const found = await bucket!.list(query)
    const entries:BackupEntry[] = []
    for (const item of found.objects) {
      const id = item.key.slice((root+'index/').length)
      if (!validId(id)) continue
      const d = item.customMetadata
      if (!d || !['auto','manual','safety'].includes(d.origin)) continue
      entries.push({id, at:9999999999999-Number(id.slice(0,13)), origin:d.origin as BackupEntry['origin'],
        bytes:Number(d.bytes),imageCount:Number(d.files)})
    }
    return { entries, cursor:found.truncated ? entries.at(-1)?.id : undefined }
  }
  async function remove(id:string) {
    // 先撤销可恢复标记，再删此 ID 的分块。不会对图床的其他对象执行批量删除。
    await bucket!.delete(meta(id))
    for (;;) {
      const page = await bucket!.list({prefix:prefix(id),limit:500})
      if (page.objects.length) await bucket!.delete(page.objects.map(item=>item.key))
      if (!page.truncated) return
    }
  }
  async function prune(keep:number) {
    const seen = { auto:0,safety:0 }
    let cursor:string|undefined
    let removed = 0
    do {
      const page = await list(cursor)
      for (const {origin,id} of page.entries) {
        if (origin === 'manual') continue
        if (++seen[origin] <= (origin === 'auto' ? keep : 3)) continue
        // 自动修剪前再次验证加密清单，永远不依据对象标签删除手动备份。
        if ((await manifest(id)).origin === origin) await remove(id)
        if (++removed === 5) return
      }
      cursor = page.cursor
    } while (cursor)
  }
  return {
    list, manifest, remove, prune,
    async test() {
      const path = root+'check/'+crypto.randomUUID()
      try {
        await put(path,encode('ok'))
        if (await json<string>(path) !== 'ok') throw corrupt()
      } finally { await bucket!.delete(path) }
    },
    async publish(m:Manifest) {
      await put(meta(m.id),encode(m),{origin:m.origin,bytes:String(m.bytes),files:String(m.imageCount)})
      await manifest(m.id)
    },
    readPage: (id:string,i:number) => json<BackupPage>(prefix(id)+'p'+i),
    savePage: (id:string,i:number,row:BackupPage) => put(prefix(id)+'p'+i,encode(row)),
    async image(id:string,page:number,index:number,path:string,restore:boolean) {
      if (!/^\d{6}\/[\w-]{1,100}\.(?:jpe?g|webp|png|gif|avif)$/i.test(path)) throw new BackupError('检测到非标准图片路径，请核对图床记录')
      const blob = prefix(id)+'i'+page+'-'+index
      if (restore) {
        const data = await get(blob)
        const mime = 'image/'+path.split('.').pop()!.toLowerCase().replace(/^jpg$/,'jpeg')
        // 只补缺失文件。即使旧索引指向了已有对象也绝不覆盖现在的原图。
        if (!await bucket!.head(path)) await bucket!.put(path,data,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:mime}})
        return 0
      }
      const source = await bucket!.get(path)
      if (!source || source.size > 10*1024*1024) throw new BackupError('原图缺失或过大，请核对图片记录或关闭原图备份')
      return put(blob,await source.arrayBuffer())
    },
  }
}
