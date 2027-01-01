import { Hono } from 'hono'
import { readListenConfig, type ListenConfig } from '../../../shared/media/listen'
import { requireAdmin } from '../../lib/auth'
import type { Bindings } from '../../lib/types'

const listen = new Hono<{ Bindings: Bindings }>()
const key = '_listen_sources'

async function read(db: D1Database): Promise<ListenConfig> {
  const row = await db.prepare('SELECT value FROM site_config WHERE key = ?').bind(key).first<{value:string}>()
  return row ? readListenConfig(JSON.parse(row.value)) : {url:'',items:[]}
}

// 仅在打开听书页时取一次配置。进度保存在浏览器，书单、目录与播放请求直达订阅服务。
listen.get('/sources', async c => {
  const config = await read(c.env.DB)
  const items = config.items.filter(item=>item.enabled).map(({id,name,hot,version})=>({id,name,hot,version}))
  c.header('Cache-Control','private, no-store')
  return c.json({origin:items.length ? new URL(config.url).origin : '',items})
})

listen.use('/admin/*',requireAdmin())
listen.use('/admin/*',async(c,next)=>{ await next(); c.header('Cache-Control','private, no-store') })
listen.get('/admin/sources',async c=>c.json(await read(c.env.DB)))
listen.put('/admin/sources',async c=>{
  let config: ListenConfig
  try { config = readListenConfig(await c.req.json()) }
  catch { return c.json({error:'请检查听书源订阅地址和清单'},400) }
  await c.env.DB.prepare(
    'INSERT INTO site_config (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at'
  ).bind(key,JSON.stringify(config),Math.floor(Date.now()/1000)).run()
  return c.json(config)
})

export default listen
