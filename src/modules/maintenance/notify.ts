import { Hono } from 'hono'
import type { Bindings } from '../../lib/types'
import { parsePublicHttpUrl } from '../../lib/net'
import { credentialVault } from '../../lib/credentialVault'
import { claimSlot, readState, recordTask, writeState } from './store'
import type { Level, ChannelStatus } from '../../../shared/maintenance/overview'

interface Channels { telegram: boolean; webhook: boolean; token?: string; chat?: string; url?: string }
const defaults = { telegram: false, webhook: false }
const vault = (env: Bindings) => credentialVault<Channels>(env, 'Maintenance', 'notifications', 'channels-v1')
function webhookUrl(value: string) {
  const u = parsePublicHttpUrl(value)
  return u?.protocol === 'https:' && !u.hash && !u.port && value.length <= 1800 ? u.href : ''
}
function resolved(env: Bindings, ch: Channels) {
  const token = ch.token || env.MAINTENANCE_TG_TOKEN?.trim() || ''
  const chat = ch.chat || env.MAINTENANCE_TG_CHAT?.trim() || ''
  const url = webhookUrl(ch.url || env.MAINTENANCE_WEBHOOK_URL?.trim() || '')
  const telegramReady = /^\d{5,16}:[\w-]{20,150}$/.test(token) && /^(?:-?\d{1,22}|@[\w]{4,40})$/.test(chat)
  return { token, chat, url, telegramReady, webhookReady: !!url }
}
async function load(env: Bindings) {
  const saved = await readState(env, 'notify:config', '')
  return saved ? (await vault(env)).open(saved) : { ...defaults } as Channels
}
export async function channelStatus(env: Bindings): Promise<ChannelStatus> {
  let invalid = false
  const ch = await load(env).catch(() => { invalid = true; return defaults as Channels })
  const { webhookReady, telegramReady } = resolved(env, ch)
  return { invalid, telegramReady, webhookReady, telegram: ch.telegram, webhook: ch.webhook,
    savedTelegram: !!(ch.token || ch.chat), savedWebhook: !!ch.url }
}

async function deliver(env: Bindings, level: Level, message: string, test = false) {
  const ch = await load(env)
  const {token, chat, url, telegramReady, webhookReady} = resolved(env, ch)
  const send = async (to: string, body: unknown) => {
    try {
      // 与用量采集使用相同的 Workers 兼容模式，只接受原接收端的 2xx 响应。
      const res = await fetch(to, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5500),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      await res.body?.cancel()
      return res.ok
    } catch { return false }
  }
  const result = await Promise.all([
    ch.telegram && telegramReady ? send('https://api.telegram.org/bot' + token + '/sendMessage',
      { chat_id:chat, text:'[MoeBLog] ' + message }) : !ch.telegram,
    ch.webhook && webhookReady ? send(url, { source:'MoeBLog', level, message, at:Date.now(), test }) : !ch.webhook,
  ])
  const failed = ['Telegram','Webhook'].filter((_,i) => !result[i])
  if (failed.length) await recordTask(env,'notify','error', failed.join('、') + ' 发送失败，请检查接收端或凭据')
  return !failed.length
}

export async function signalAlert(env: Bindings, key: string, level: Level, message: string): Promise<void> {
  const stateKey = 'alert:' + key
  if (level === await readState(env, stateKey, 'ok')) return
  if (!await claimSlot(env, stateKey, level)) return
  const summary = (level === 'ok' ? '已恢复 · ' : level === 'warn' ? '注意 · ' : '告警 · ') + message.slice(0, 300)
  await recordTask(env, 'notify', level, summary)
  try { await deliver(env, level, summary) }
  catch { await recordTask(env, 'notify', 'error', '通知设置读取失败，请重新保存接收渠道') }
}

const api = new Hono<{Bindings:Bindings}>()
api.post('/settings', async c => {
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body.telegram !== 'boolean' || typeof body.webhook !== 'boolean' ||
    ['reset','clearTelegram','clearWebhook'].some(k => body[k] != null && typeof body[k] !== 'boolean') ||
    ['token','chat','url'].some(k => body[k] != null && typeof body[k] !== 'string')) return c.json({error:'请检查通知设置'},400)
  const old = await load(c.env).catch(() => null)
  if (!old && !body.reset) return c.json({error:'旧凭据已失效，请先重置渠道'},409)
  const ch:Channels = { telegram:body.telegram, webhook:body.webhook,
    token: body.clearTelegram ? '' : body.token?.trim() || old?.token || '',
    chat: body.clearTelegram ? '' : body.chat?.trim() || old?.chat || '',
    url: body.clearWebhook ? '' : body.url?.trim() || old?.url || '' }
  const ready = resolved(c.env, ch)
  if ((ch.telegram || ch.token || ch.chat) && !ready.telegramReady) return c.json({error:'请同时填写有效的 Bot Token 和会话 ID'},400)
  if ((ch.webhook || ch.url) && !ready.webhookReady) return c.json({error:'Webhook 需使用有效的公网 HTTPS 地址和默认端口'},400)
  await writeState(c.env, 'notify:config', await (await vault(c.env)).seal(ch))
  return c.json(await channelStatus(c.env))
})
api.post('/test', async c => {
  const status = await channelStatus(c.env)
  if (status.invalid || !(status.telegram || status.webhook)) return c.json({error:'请先保存并启用一个外部渠道'},400)
  const ok = await deliver(c.env,'ok','这是一条系统维护测试通知',true)
  if (!ok) return c.json({error:'部分通知未送达，详见最近任务'},502)
  await recordTask(c.env,'notify','ok','测试通知已送达')
  return c.json({ok})
})
export default api
