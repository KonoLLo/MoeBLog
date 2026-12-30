import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { loadModule } from './load-module.mjs'

const { default: app, runUsage, parseSettings, summarize, addSample } = await loadModule('src/modules/maintenance/usage.ts')
const { cycleStart, defaultUsageSettings, usageCutoff } = await loadModule('shared/maintenance/usage.ts')
const settings = { ...defaultUsageSettings, accountId: 'a'.repeat(32), enabled: true, interval: 4, script: 'site', bucket: 'images' }

test('用量设置仅保存白名单参数，阈值和账期按 UTC 校验', () => {
  assert.deepEqual(parseSettings({ ...settings, token: 'no' }), settings)
  for (const bad of [{ warning: 92 }, { critical: 101 }, { interval: 0 }, { billingDay: 32 }, { script: 'a")}' }, { accountId: 'abc' }]) {
    assert.equal(parseSettings({ ...settings, ...bad }), null)
  }
  assert.equal(cycleStart(new Date('2024-03-01'), 31), '2024-02-29T00:00:00.000Z')
  assert.equal(cycleStart(new Date('2026-01-15'), 16), '2025-12-16T00:00:00.000Z')
  assert.equal(cycleStart(new Date('2026-01-16'), 16), '2026-01-16T00:00:00.000Z')
})

test('阈值包含边界，日趋势保留峰值，缺样时保留上次成功时间', () => {
  let data = { history: [], last: { account: {}, site: {} } }
  for (const [i, level] of ['ok', 'warn', 'error', 'ok'].entries()) {
    const sample = { at: new Date(i * 3600000).toISOString(), errors: [], account: { read: [69999, 70000, 90000, 30000][i] }, site: {} }
    assert.equal(summarize(sample, settings).level, level)
    data = addSample(data, sample)
  }
  data = addSample(data, { at: new Date(14400000).toISOString(), errors: ['KV'], account: {}, site: {} })
  assert.equal(data.history.length, 1)
  assert.equal(data.history[0].account.read, 90000)
  assert.deepEqual(data.last.account.read, { value: 30000, at: '1970-01-01T03:00:00.000Z' })
  for (let i = 1; i <= 8; ++i) data = addSample(data, { at: new Date(i * 86400000).toISOString(), errors: [], account: {}, site: {} })
  assert.equal(data.history.length, 7)
})

function fixture(t, now = '2026-12-30T00:00:00Z') {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) })
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec("CREATE TABLE site_config (key TEXT, value TEXT); CREATE TABLE ai_usage (day TEXT, category TEXT, count INTEGER); INSERT INTO site_config VALUES('ai_daily_limit','50')")
  const DB = {
    prepare(query, args = []) {
      const all = () => ({ results: db.prepare(query).all(...args), meta: db.prepare('SELECT changes() AS changes').get() })
      return { bind: (...params) => DB.prepare(query, params), all, first: () => all().results[0] ?? null, run: all }
    },
    async batch(statements) { return statements.map(s => s.run()) },
  }
  const env = { DB, CF_ANALYTICS_TOKEN: 'fixture-secret' }
  const req = (path, body) => app.request(path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {}, env)
  const records = {
    workersInvocationsAdaptive: [
      { dimensions: { scriptName: 'site' }, sum: { requests: 70000 } },
      { dimensions: { scriptName: 'second' }, sum: { requests: 20000 } },
    ],
    d1AnalyticsAdaptiveGroups: [{ dimensions: { databaseId: 'db' }, sum: { rowsRead: 123, rowsWritten: 10 } }],
    d1StorageAdaptiveGroups: [{ max: { databaseSizeBytes: 2e6 } }, { max: { databaseSizeBytes: 1e6 } }],
    kvOperationsAdaptiveGroups: [{ dimensions: { actionType: 'read' }, sum: { requests: 20 } }],
    kvStorageAdaptiveGroups: [{ max: { byteCount: 1024 } }],
    r2OperationsAdaptiveGroups: ['GetObject', 'PutObject', 'DeleteObject'].map(actionType => ({
      dimensions: { actionType, bucketName: 'images' }, sum: { requests: 123 },
    })),
    r2StorageAdaptiveGroups: [{ dimensions: { bucketName: 'images' }, max: { payloadSize: 20, metadataSize: 5 } }],
  }
  const requests = []
  const fetchAnalytics = async (url, init) => {
    const { query, variables } = JSON.parse(init.body)
    const key = Object.keys(records).find(name => query.includes(name + '('))
    const dataset = query.includes('requests errors') ? 'performance' : key
    requests.push({ url, init, variables, dataset })
    const rows = records[dataset]
    if (!rows) return Response.json({ errors: [{ message: env.CF_ANALYTICS_TOKEN }] })
    return Response.json({ data: { viewer: { accounts: [{ [key]: rows }] } } })
  }
  t.mock.method(globalThis, 'fetch', fetchAnalytics)
  const tick = hour => {
    t.mock.timers.setTime(new Date(now).setUTCHours(hour, 0, 0, 0))
    return runUsage(env, new Date())
  }
  return { env, req, requests, records, db, tick, fetchAnalytics }
}

test('手动检查合并账户资源，分开本站贡献，15 分钟内复用采集，响应不暴露令牌', async t => {
  const { req, requests } = fixture(t)
  assert.equal((await req('/refresh', {})).status, 400)
  assert.equal((await req('/settings', settings)).status, 200)
  const data = await (await req('/refresh', {})).json()
  assert.equal(data.latest.account.requests, 90000)
  assert.equal(data.latest.site.requests, 70000)
  assert.equal(data.latest.account.largest, 2e6)
  assert.equal(data.latest.account.database, 3e6)
  assert.equal(data.latest.account.rowsRead, 123)
  assert.equal(data.latest.account.read, 20)
  assert.equal(data.latest.site.bucket, 25)
  assert.equal(data.latest.site.classA, 123)
  assert.equal(data.latest.site.classB, 123)
  assert.equal(data.latest.aiLimit, 50)
  assert.deepEqual(data.latest.errors, [])
  assert.equal(JSON.stringify(data).includes('fixture-secret'), false)
  assert.deepEqual((await (await req('/refresh', {})).json()).latest, data.latest)
  assert.equal(data.latest.workers, undefined)
  assert.equal(requests.length, 8)
  for (const { url, init, variables } of requests) {
    assert.equal(url, 'https://api.cloudflare.com/client/v4/graphql')
    assert.equal(init.headers.Authorization, 'Bearer fixture-secret')
    assert.equal(init.redirect, 'manual')
    assert.equal(variables.account, settings.accountId)
  }
  assert.equal((await (await req('/settings', { ...settings, script: 'other' })).json()).latest, undefined)
})

test('Workers 拒绝接口跳转，采集全部失败时可在一分钟后重试且不会回显凭据', async t => {
  const {req, env, requests} = fixture(t, '2026-12-30T01:01:00Z')
  await req('/settings',settings)
  const blocked = []
  const fetch = globalThis.fetch
  fetch.mock.mockImplementation(async (url,init) => {
    blocked.push([url,init.redirect])
    return Response.redirect('https://example.org/'+env.CF_ANALYTICS_TOKEN,307)
  })
  const refresh = async () => (await (await req('/refresh',{})).json()).latest
  const failed = await refresh()
  assert.equal(failed.account.ai,0)
  assert.equal(failed.errors.length,7)
  assert(failed.errors.every(e => e.includes('已拒绝接口重定向')))
  assert(!JSON.stringify(failed).includes(env.CF_ANALYTICS_TOKEN))
  assert.equal(blocked.length,8)
  assert(blocked.every(([url,mode]) => url === 'https://api.cloudflare.com/client/v4/graphql' && mode === 'manual'))
  t.mock.timers.tick(59000)
  await refresh()
  assert.equal(blocked.length,8)
  fetch.mock.mockImplementation(async () => {
    requests.push(1)
    return new Response(env.CF_ANALYTICS_TOKEN,{status:403})
  })
  t.mock.timers.tick(1000)
  const denied = await refresh()
  assert.equal(requests.length,8)
  assert(denied.errors.every(e => e.includes('账户分析读取权限')))
  assert(!JSON.stringify(denied).includes(env.CF_ANALYTICS_TOKEN))
})

test('定时检查默认关闭，每四小时去重，部分接口失败时保留上次值且不回显上游错误', async t => {
  const { req, requests, records, db, tick } = fixture(t)
  await tick(0)
  await req('/settings', settings)
  await tick(1)
  assert.equal(requests.length, 0)
  await Promise.all([tick(4), tick(4)])
  assert.equal(requests.length, 8)
  records.kvOperationsAdaptiveGroups = null
  await tick(8)
  const result = await (await req('/')).json()
  assert.equal(requests.length, 16)
  assert.equal(result.latest.account.read, undefined)
  assert.equal(result.last.account.read.value, 20)
  assert.equal(result.latest.errors.length, 1)
  assert.equal(JSON.stringify(result).includes('fixture-secret'), false)
  assert.equal(db.prepare("SELECT count(*) n FROM maintenance_events WHERE kind='notify' AND level='error'").get().n, 1)
})

test('每八小时检查只在 UTC 00、08、16 整点执行，重复调度不重复采集', async t => {
  const { req, requests, tick } = fixture(t)
  await req('/settings', { ...settings, interval: 8 })
  for (let hour = 0; hour < 24; hour++) {
    await tick(hour)
    if (hour % 8 === 0) {
      await tick(hour)
      const { latest } = await (await req('/')).json()
      assert.equal(latest.at, new Date().toISOString())
      assert.equal(latest.cutoffAt, hour === 0 ? '2026-12-29T23:59:59.999Z' : undefined)
    }
    assert.equal(requests.length, (1 + Math.floor(hour / 8)) * 8, 'UTC ' + hour)
  }
})

test('北京 08:00 统计上一 UTC 日末，跨月按原账期归档，不与 07:59、08:01 手动刷新共用缓存', async t => {
  const { env, req, requests, records, db } = fixture(t, '2026-04-30T23:59:00Z')
  db.exec("INSERT INTO ai_usage VALUES ('2026-04-30','write',18), ('2026-05-01','write',2)")
  await req('/settings', { ...settings, interval: 8, billingDay: 1 })
  await req('/refresh', {})
  records.workersInvocationsAdaptive[0].sum.requests = 60000
  records.kvOperationsAdaptiveGroups[0].sum.requests = 25
  t.mock.timers.tick(60000)
  const midnight = new Date()
  await Promise.all([runUsage(env, midnight), runUsage(env, midnight)])
  assert.equal(requests.length, 16)
  const close = await (await req('/')).json()
  const end = '2026-04-30T23:59:59.999Z'
  assert.equal(close.latest.at, '2026-05-01T00:00:00.000Z')
  assert.equal(close.latest.cutoffAt, end)
  assert.match(summarize(close.latest, settings).message, /2026-04-30 UTC/)
  assert.equal(close.latest.account.ai, 18)
  assert.equal(close.latest.account.requests, 80000)
  assert.deepEqual(close.last.account.read, { value: 25, at: end })
  assert.deepEqual(close.history.map(usageCutoff), [end])
  assert.equal(close.history[0].account.requests, 90000)
  assert.equal(close.history[0].account.read, 25)
  const ranges = Object.fromEntries(requests.slice(8).map(({ dataset, variables }) =>
    [dataset, [variables.start, variables.end]]))
  assert.deepEqual(ranges.workersInvocationsAdaptive, ['2026-04-30T00:00:00.000Z', end])
  assert.deepEqual(ranges.d1AnalyticsAdaptiveGroups, ['2026-04-30', '2026-04-30'])
  assert.deepEqual(ranges.kvOperationsAdaptiveGroups, ['2026-04-30', '2026-04-30'])
  assert.deepEqual(ranges.r2OperationsAdaptiveGroups, ['2026-04-01T00:00:00.000Z', end])
  for (const dataset of ['performance', 'd1StorageAdaptiveGroups', 'kvStorageAdaptiveGroups', 'r2StorageAdaptiveGroups']) {
    assert.deepEqual(ranges[dataset], ['2026-04-29T23:59:59.999Z', end])
  }

  t.mock.timers.tick(60000)
  const today = await (await req('/refresh', {})).json()
  assert.equal(today.latest.at, '2026-05-01T00:01:00.000Z')
  assert.equal(today.latest.cutoffAt, undefined)
  assert.equal(today.latest.account.ai, 2)
  assert.deepEqual(today.history.map(usageCutoff), [end, today.latest.at])
  assert.equal(requests.slice(16).find(r => r.dataset === 'r2OperationsAdaptiveGroups').variables.start, midnight.toISOString())
  await runUsage(env, midnight)
  assert.deepEqual((await (await req('/refresh', {})).json()).latest, today.latest)
  assert.equal(requests.length, 24)
})

test('日末采集晚于新一天的手动刷新完成，保留两天的记录且最新值和摘要不回退', async t => {
  const { env, req, records, db, fetchAnalytics } = fixture(t)
  await req('/settings', { ...settings, interval: 8 })
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  globalThis.fetch.mock.mockImplementationOnce(async (...args) => {
    const response = fetchAnalytics(...args)
    started.resolve()
    await release.promise
    return response
  })
  const pending = runUsage(env, new Date())
  await started.promise
  t.mock.timers.tick(60000)
  records.workersInvocationsAdaptive = [{ dimensions: { scriptName: 'site' }, sum: { requests: 12 } }]
  const today = await (await req('/refresh', {})).json()
  release.resolve()
  await pending
  const result = await (await req('/')).json()
  assert.equal(today.latest.account.requests, 12)
  assert.deepEqual(result.latest, today.latest)
  assert.deepEqual(result.last.account.requests, { value: 12, at: today.latest.at })
  assert.deepEqual(result.history.map(s => [usageCutoff(s), s.account.requests]), [
    ['2026-12-29T23:59:59.999Z', 90000], ['2026-12-30T00:01:00.000Z', 12],
  ])
  const summary = JSON.parse(db.prepare("SELECT value FROM maintenance_state WHERE key='usage:summary'").get().value)
  assert.deepEqual(summary, summarize(today.latest, settings))
  assert.equal(db.prepare("SELECT count(*) n FROM maintenance_events WHERE kind='notify'").get().n, 0)
})

test('Workers 排除内部错误，KV 保留空键读取，R2 区分鉴权失败、计费失败和免费操作', async t => {
  const { req, records, requests } = fixture(t)
  records.workersInvocationsAdaptive.push({
    dimensions: { scriptName: 'site', status: 'internalError' }, sum: { requests: 50000 },
  })
  records.kvOperationsAdaptiveGroups.push({
    dimensions: { actionType: 'read', responseStatusCode: 404 }, sum: { requests: 35 },
  })
  records.r2OperationsAdaptiveGroups = [
    ['PutObject', 401], ['GetObject', 403], ['PutObject', 400], ['PutObject', 412],
    ['GetObject', 200, 'InfrequentAccess'], ['ListObjectsV2', 200], ['HeadObject', 200], ['DeleteBucket', 200],
    ['GetBucketNotificationConfiguration',404],['GetBucketSippyConfiguration',200],
  ].map(([actionType, responseStatusCode, storageClass = 'Standard']) => ({
    dimensions: { actionType, responseStatusCode, storageClass, bucketName: 'images' }, sum: { requests: 1 },
  }))
  await req('/settings', settings)
  const { latest } = await (await req('/refresh', {})).json()
  assert.equal(latest.account.read, 55)
  assert.equal(latest.account.requests, 90000)
  assert.equal(latest.site.requests, 70000)
  assert.equal(latest.site.classA, 3)
  assert.equal(latest.site.classB, 1)
  assert.equal(latest.r2Unclassified, 2)
  assert(!latest.errors.some(e=>e.includes('R2 操作')))
  const queries = requests.map(({ init }) => JSON.parse(init.body).query)
  assert.match(queries.find(q => q.includes('workersInvocationsAdaptive') && !q.includes('requests errors')), /scriptName status/)
  assert.match(queries.find(q => q.includes('r2OperationsAdaptiveGroups')), /actionType responseStatusCode storageClass/)
  assert.equal(summarize({ ...latest, account: { bucket: 30e9, requests: 123 } }, settings).level, 'ok')
})

test('Workers 按近 24 小时调用总数计算错误率，P99 只采用指定脚本单组微秒值', async t => {
  const { req, records, requests } = fixture(t)
  records.performance = [
    { dimensions: { scriptName: 'site' }, sum: { requests: 100, errors: 4 }, quantiles: { cpuTimeP99: 1245 } },
    { dimensions: { scriptName: 'other' }, sum: { requests: 900, errors: 1 }, quantiles: { cpuTimeP99: 9900 } },
  ]
  await req('/settings', settings)
  const { latest } = await (await req('/refresh', {})).json()
  assert.deepEqual(latest.workers.account, { requests: 1000, errors: 5, rate: 0.5 })
  assert.deepEqual(latest.workers.site, { requests: 100, errors: 4, rate: 4 })
  assert.equal(latest.workers.siteCpuP99Ms, 1.245)
  const perf = requests.find(r => r.init.body.includes('cpuTimeP99'))
  assert.equal(Date.parse(perf.variables.end) - Date.parse(perf.variables.start), 86400000)
  assert.match(JSON.parse(perf.init.body).query, /dimensions \{ scriptName\s+\}/)
  assert.equal(latest.account.requests, 90000)
})

test('Workers 多组分位数不聚合，无调用时不产生虚假的零错误率', async t => {
  const { req, records, tick } = fixture(t)
  const row = { dimensions: { scriptName: 'site' }, sum: { requests: 1, errors: 0 }, quantiles: { cpuTimeP99: 1000 } }
  records.performance = [row, row]
  await req('/settings', settings)
  await tick(4)
  assert.equal((await (await req('/')).json()).latest.workers.siteCpuP99Ms, undefined)
  row.sum.requests = 0
  records.performance = [row]
  await tick(8)
  const { latest } = await (await req('/')).json()
  assert.deepEqual(latest.workers, {})
  assert.equal(latest.account.requests, 90000)
})

test('告警指标暂无样本时不误报恢复，采集到正常值后才恢复', async t => {
  const { req, tick, records, db } = fixture(t)
  await req('/settings', settings)
  const recovered = () => db.prepare("SELECT count(*) n FROM maintenance_events WHERE kind='notify' AND level='ok'").get().n
  await tick(4)
  records.workersInvocationsAdaptive = []
  await tick(8)
  assert.equal(recovered(), 0)
  records.workersInvocationsAdaptive = [{ dimensions: { scriptName: 'site' }, sum: { requests: 150 } }]
  await tick(12)
  assert.equal(recovered(), 1)
})
