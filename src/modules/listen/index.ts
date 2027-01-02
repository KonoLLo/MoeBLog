import { Hono } from 'hono'
import { readListenConfig, type ListenConfig } from '../../../shared/media/listen'
import { requireAdmin } from '../../lib/auth'
import type { Bindings } from '../../lib/types'

const listen = new Hono<{ Bindings: Bindings }>()
const key = '_listen_sources'

async function read(db: D1Database) {
  const row = await db.prepare('SELECT value FROM site_config WHERE key = ?').bind(key).first<{value:string}>()
  const raw = row ? JSON.parse(row.value) : {}
  const config = row ? readListenConfig(raw) : {url:'',items:[],defaultId:undefined}
  return {...config,revision:raw.revision || 'initial'}
}

// 仅在打开听书页时取一次配置。书单、目录与播放请求直达订阅服务。
listen.get('/sources', async c => {
  const config = await read(c.env.DB)
  // 订阅授权只存后台，访客仅拿到当日可用的单源播放凭证。
  const expires = Math.floor(Date.now()/1000)+86400
  const encoder = new TextEncoder()
  const items = await Promise.all(config.items.filter(item=>item.enabled).map(async ({id,name,hot,version,origin,special,route,grant,preferProxy})=>{
    const info = {id,name,hot,version,origin,special}
    if (!route || !grant) return info
    const key = await crypto.subtle.importKey('raw',encoder.encode(grant),{name:'HMAC',hash:'SHA-256'},false,['sign'])
    const bytes = await crypto.subtle.sign('HMAC',key,encoder.encode('listen/play/'+id+'/'+expires))
    const mac = Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
    return {...info,route,preferProxy,ticket:expires+'.'+mac}
  }))
  c.header('Cache-Control','private, no-store')
  return c.json({origin:items[0]?.origin || '',items,defaultId:config.defaultId})
})

listen.use('/admin/*',requireAdmin())
listen.use('/admin/*',async(c,next)=>{ await next(); c.header('Cache-Control','private, no-store') })
listen.get('/admin/sources',async c=>c.json(await read(c.env.DB)))
listen.put('/admin/sources',async c=>{
  let config: ListenConfig
  try { config = readListenConfig(await c.req.json()) }
  catch { return c.json({error:'请检查听书源订阅地址和清单'},400) }
  // 同一清单的排序、订阅和开关共用一条记录。原子比较版本，避免多个标签页互相覆盖。
  const next = {...config, revision:crypto.randomUUID()}
  const previous = c.req.header('If-Match') ?? null
  const saved = await c.env.DB.prepare(
    `INSERT INTO site_config (key,value,updated_at) VALUES (?,?,?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
      WHERE ? IS NULL OR COALESCE(json_extract(site_config.value,'$.revision'),'initial')=?`
  ).bind(key,JSON.stringify(next),Math.floor(Date.now()/1000),previous,previous).run()
  if (!saved.meta.changes) return c.json({error:'听书源已更改，请刷新后重试'},409)
  return c.json(next)
})

export default listen
