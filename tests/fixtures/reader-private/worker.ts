// Only locally mounted fixture. Production index never imports this candidate.
import {Hono} from 'hono'
import production from '../../../src/index'
import {READER_PRIVATE_COOKIE} from '../../../src/lib/readerSessions'
import {createReaderPrivate} from '../../../src/modules/reader-private/index'
import type {Bindings} from '../../../src/lib/types'
type Env=Bindings&{FIXTURE_CLOCK:Fetcher;FIXTURE_UI:Fetcher;FIXTURE_ISOLATE:string}
const app=new Hono<{Bindings:Env}>()
app.use('*',async(c,next)=>{
  if(new URL(c.req.url).hostname!=='127.0.0.1')return c.text('fixture only',403)
  if(c.req.method==='POST'&&c.req.header('Origin')!==new URL(c.req.url).origin)return c.json({error:'origin denied'},403)
  await next();c.header('X-Fixture-Isolate',c.env.FIXTURE_ISOLATE)
  c.header('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
})
app.on(['GET','POST'],'/api/auth/:action',c=>{
  if(c.req.method==='GET'&&c.req.param('action')==='me'||c.req.method==='POST'&&['login','logout'].includes(c.req.param('action')))return production.fetch(c.req.raw,c.env,c.executionCtx)
  return c.notFound()
})
app.get('/api/read/sources',c=>production.fetch(c.req.raw,c.env,c.executionCtx))
app.get('/__fixture/private',c=>c.html('<!doctype html><html lang="zh"><meta charset="utf-8"><title>本站原创授权示例</title><form id="admin"><label>测试管理员<input id="password" type="password"></label><button id="login">测试登录</button></form><p id="admin-status"></p><main id="demo"></main><script src="/__fixture/private.js"></script></html>'))
app.get('/__fixture/private.js',c=>c.env.FIXTURE_UI.fetch('https://fixture-ui.invalid/private.js'))
app.route('/api/reader-private',createReaderPrivate({cookie:{...READER_PRIVATE_COOKIE,name:'fixture_owned_reader',secure:false},allowTransport:url=>url.protocol==='http:'&&url.hostname==='127.0.0.1',now:async env=>Number(await(await (env as Env).FIXTURE_CLOCK.fetch('https://fixture-clock.invalid/now')).text())}))
export default app
