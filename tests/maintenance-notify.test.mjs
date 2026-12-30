import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { default: app, signalAlert, channelStatus } = await loadModule('src/modules/maintenance/notify.ts')
const { claimSlot, recordTask, readState, events } = await loadModule('src/modules/maintenance/store.ts')
const channels = {
  telegram: true, webhook: true, token: '123456789:only_a_local_fixture_12345',
  chat: '-1000000123456', url: 'https://hooks.example.org/local-secret',
}

function fixture(t, send = () => Response.json({ ok: true })) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  const DB = {
    prepare(query, args = []) {
      const all = () => ({ results: sql.prepare(query).all(...args), meta: sql.prepare('SELECT changes() AS changes').get() })
      return { bind: (...params) => DB.prepare(query, params), first: () => all().results[0] ?? null, all, run: all }
    },
    async batch(statements) { return statements.map(s => s.run()) },
  }
  const env = { DB, SESSION_SECRET: 'fixture-session' }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) })
    return send(url, init)
  })
  const post = (path, body = {}) => app.request(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, env)
  return { env, sql, calls, post }
}
function noSecrets(value) {
  const text = JSON.stringify(value)
  for (const secret of [channels.token, channels.chat, channels.url, 'local-secret']) assert.equal(text.includes(secret), false)
}

test('通知配置加密保存，状态不回显，留空保留，显式清除才移除凭据', async t => {
  const { env, post, calls } = fixture(t)
  assert.equal((await post('/test')).status, 400)
  const status = await (await post('/settings', channels)).json()
  assert.deepEqual(status, {
    telegram: true, webhook: true, telegramReady: true, webhookReady: true,
    savedTelegram: true, savedWebhook: true, invalid: false,
  })
  noSecrets(await readState(env, 'notify:config', ''))
  noSecrets(await channelStatus(env))
  assert.equal((await post('/settings', { telegram: true, webhook: true, token: '', chat: '', url: '' })).status, 200)
  assert.equal(calls.length, 0)
  assert.equal((await post('/test')).status, 200)
  assert.equal(calls.length, 2)
  const tg = calls.find(c => c.url.startsWith('https://api.telegram.org/'))
  assert.equal(tg.body.chat_id, channels.chat)
  assert.equal(tg.url, 'https://api.telegram.org/bot' + channels.token + '/sendMessage')
  const hook = calls.find(c => c.url === channels.url)
  assert.equal(hook.body.test, true)
  noSecrets(hook.body)
  noSecrets(await events(env))
  const cleared = await (await post('/settings', { telegram: false, webhook: false, clearTelegram: true, clearWebhook: true })).json()
  assert.equal(cleared.savedTelegram, false)
  assert.equal(cleared.savedWebhook, false)
  assert.equal((await post('/test')).status, 400)
})

test('并发告警仅发送一次，重复等级不发送，升级、恢复和再次告警各发一次', async t => {
  const { env, calls, post } = fixture(t)
  await post('/settings', { telegram: false, webhook: true, url: channels.url })
  const signal = level => signalAlert(env, 'usage:quota', level, '用量测试')
  await signal('ok')
  assert.equal(calls.length, 0)
  await Promise.all([signal('warn'), signal('warn')])
  for (const level of ['warn', 'error', 'error', 'ok', 'ok', 'warn']) await signal(level)
  assert.deepEqual(calls.map(c => c.body.level), ['warn', 'error', 'ok', 'warn'])
  assert.match(calls[2].body.message, /已恢复/)
  assert.ok(calls.every(c => !c.body.test && c.init.redirect === 'manual'))
  assert.equal((await events(env)).length, 4)
})

test('通知拒绝无效地址、非默认端口、非 HTTPS 和无效 Telegram 授权', async t => {
  const { calls, post } = fixture(t)
  for (const url of ['http://hooks.example.org', 'https://localhost', 'https://127.0.0.1', 'https://[::1]',
    'https://hooks.example.org:8443', 'https://user@hooks.example.org', 'https://hooks.example.org/#fragment']) {
    assert.equal((await post('/settings', { telegram: false, webhook: true, url })).status, 400)
  }
  assert.equal((await post('/settings', { ...channels, token: 'bad' })).status, 400)
  assert.equal((await post('/settings', { ...channels, chat: 'bad' })).status, 400)
  assert.equal(calls.length, 0)
})

test('禁用重定向，接收端失败不回显地址或上游正文，失败写入任务记录', async t => {
  const { env, calls, post } = fixture(t, url => {
    if (url === channels.url) return Response.redirect('https://other.example.org/', 307)
    throw new Error(channels.token)
  })
  await post('/settings', channels)
  const response = await post('/test')
  assert.equal(response.status, 502)
  noSecrets(await response.json())
  assert.equal(calls.length, 2)
  assert.ok(calls.every(c => c.init.redirect === 'manual' && c.init.signal && c.init.method === 'POST'))
  const records = await events(env)
  assert.equal(records[0].level, 'error')
  assert.match(records[0].message, /发送失败/)
  noSecrets(records)
})

test('密钥更新后不覆盖无法解密的旧值，明确重置才能替换', async t => {
  const { env, post, calls } = fixture(t)
  await post('/settings', channels)
  env.SESSION_SECRET = 'rotated-secret'
  assert.equal((await channelStatus(env)).invalid, true)
  const disabled = { webhook: false, telegram: false }
  assert.equal((await post('/settings', disabled)).status, 409)
  assert.equal((await post('/test')).status, 400)
  assert.equal((await post('/settings', { ...disabled, reset: true })).status, 200)
  assert.equal((await channelStatus(env)).invalid, false)
  assert.equal(calls.length, 0)
})

test('维护任务并发抢占、分键隔离，历史仅留最近 100 条，页面返回最新 30 条', async t => {
  const { env, sql } = fixture(t)
  const results = await Promise.all(Array.from({ length: 5 }, () => claimSlot(env, 'check:a', '1')))
  assert.equal(results.filter(Boolean).length, 1)
  assert.equal(await claimSlot(env, 'check:b', '1'), true)
  assert.equal(await claimSlot(env, 'check:a', '2'), true)
  for (let i = 0; i < 102; i++) await recordTask(env, 'usage', 'ok', String(i))
  const page = await events(env)
  assert.equal(page.length, 30)
  assert.equal(page[0].message, '101')
  assert.equal(sql.prepare('SELECT count(*) AS size FROM maintenance_events').get().size, 100)
})
