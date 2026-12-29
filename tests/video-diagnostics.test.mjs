import test from 'node:test'
import assert from 'node:assert/strict'
import { loadModule } from './load-module.mjs'

const { adminRoutes } = await loadModule('src/modules/video/admin.ts')
const { issueSession } = await loadModule('src/lib/auth.ts')
const app = adminRoutes()
const { checkVideoSources } = await loadModule('@/features/admin/videoSourceChecks.ts')
const query = { ids: [1], keyword: '夜航' }
const id = '123456789012345678'
const search = () => new Response('{"list":[{"vod_id":' + id + '}]}')
const detail = (url = 'https://cdn.example/top.m3u8?token=secret') =>
  Response.json({ list: [{ vod_id: id, vod_play_url: '首集$' + url }] })

test('后台只按选择顺序分组，超量选择不发请求，停止后保留已完成组', async t => {
  const calls = [], reports = []
  const ids = [5, 1, 8, 7, 2]
  const ctrl = new AbortController()
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const group = JSON.parse(init.body)
    assert.equal(url, '/api/video/admin/diagnostics')
    assert.deepEqual(group, { ...query, ids: group.ids })
    assert.equal(reports.length, calls.flat().length)
    calls.push(group.ids)
    return Response.json({ reports: group.ids.map(id => ({ id })) })
  })
  const check = (selected, stop) => checkVideoSources(selected, query.keyword, ctrl.signal, rows => {
    reports.push(...rows.map(row => row.id))
    if (stop) ctrl.abort()
  })
  await assert.rejects(check([...ids, 4]))
  assert.equal(calls.length, 0)
  await check(ids)
  assert.deepEqual(calls, [[5, 1], [8, 7], [2]])
  assert.deepEqual(reports, ids)
  calls.length = reports.length = 0
  await assert.rejects(check(ids, true), { name: 'AbortError' })
  assert.deepEqual(calls, [[5, 1]])
  assert.deepEqual(reports, [5, 1])
})

async function setup(t, reply) {
  const calls = [], writes = []
  const sites = [1, 2, 3].map(id => ({ id, api_url: 'https://site' + id + '.example/', enabled: id !== 3, timeout_ms: 1000 }))
  const env = {
    SESSION_SECRET: 'fixture',
    DB: { prepare(sql) {
      assert.match(sql, /^SELECT /)
      return {
        first() { return null },
        bind(...ids) { return { all: () => ({ results: sites.filter(row => ids.includes(row.id)) }) } },
        all: () => ({ results: [{ domain: 'cdn.example', referer: 'https://watch.example/', user_agent: 'player' }] }),
      }
    } },
    CACHE: { delete(key) { writes.push(key) } },
  }
  const cookie = 'moehub_session=' + await issueSession(env, env.DB)
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: new URL(url), ...init })
    return reply(calls.at(-1), calls.length)
  })
  async function request(body = query, signal, auth = true) {
    return app.request('/diagnostics', {
      method: 'POST', body: JSON.stringify(body), signal,
      headers: { 'Content-Type': 'application/json', cookie: auth ? cookie : '' },
    }, env)
  }
  async function run(body, signal) {
    const res = await request(body, signal)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('cache-control'), /no-store/)
    const { reports } = await res.json()
    assert.doesNotMatch(JSON.stringify(reports), /secret|example|夜航|123456789012345678/)
    return reports
  }
  t.after(() => assert.deepEqual(writes, []))
  return { request, run, sites, calls }
}

test('视频诊断只允许管理员指定少量已配置的站点，跳过停用和缺失的站点', async t => {
  const { request, run, calls } = await setup(t)
  assert.equal((await request(query, undefined, false)).status, 401)
  for (const data of [{ ids: [0] }, { ids: ['1'] }, { ids: [1, 1] }, { ids: [1, 2, 3] },
    { keyword: '' }, { keyword: 'https://other.example' }, { url: 'https://other.example' }]) {
    assert.equal((await request({ ...query, ...data })).status, 400)
  }
  const skipped = await run({ ...query, ids: [3, 4] })
  assert.deepEqual(skipped.map(report => report.steps.search.status), ['skip', 'skip'])
  assert.equal(calls.length, 0)
})

test('跟随 HLS 主清单、子清单与相对分片，保留长编号及代理规则，忽略 Range 也只读一次', async t => {
  let stopped = false
  const { run, calls } = await setup(t, (_, n) => {
    if (n === 1) return search()
    if (n === 2) return detail()
    if (n === 3) return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nlow/main.m3u8')
    if (n === 4) return new Response('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="test.key"\n#EXTINF:6,\nchunk.ts\nother.ts')
    return new Response(new ReadableStream({
      start(c) { c.enqueue(new Uint8Array(4096)) },
      cancel() { stopped = true },
    }))
  })
  const [report] = await run()
  assert.deepEqual(Object.values(report.steps).map(s => s.status), ['pass', 'pass', 'pass', 'pass'])
  assert.equal(report.requests, 5)
  assert.equal(calls[0].url.searchParams.get('wd'), query.keyword)
  assert.equal(calls[1].url.searchParams.get('ids'), id)
  assert.equal(calls[4].url.pathname, '/low/chunk.ts')
  assert.equal(calls[4].headers.get('Range'), 'bytes=0-1023')
  assert.ok(calls.every(call => call.redirect === 'manual'))
  assert.ok(calls.slice(2).every(call => call.headers.get('Referer') === 'https://watch.example/' &&
    call.headers.get('User-Agent') === 'player'))
  assert.equal(report.steps.segment.text, '读到 4096 B')
  assert.ok(stopped)
})

test('首段拒绝 HTTP 200 的纯文本错误，保留标成 text/plain 的二进制媒体', async t => {
  let sample
  const { run } = await setup(t, ({ url }) => {
    if (url.searchParams.get('ac') === 'list') return search()
    if (url.searchParams.get('ac') === 'videolist') return detail('https://cdn.example/file.mp4')
    return new Response(sample, { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  })
  for (sample of ['Access Denied', 'Forbidden', '  403 FORBIDDEN\nsecret', '拒绝访问']) {
    const [report] = await run()
    assert.equal(report.steps.segment.status, 'fail')
    assert.equal(report.steps.segment.text, '响应不是媒体')
  }
  for (sample of [new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), new Uint8Array([60, 65, 0xff, 0])]) {
    assert.equal((await run())[0].steps.segment.status, 'pass')
  }
})

test('一个采集站限流后停止该站，另一站仍可完成直链文件抽测', async t => {
  const { run, calls } = await setup(t, ({ url }) => {
    if (url.hostname === 'site2.example') return new Response('secret', { status: 429 })
    if (url.searchParams.get('ac') === 'list') return search()
    if (url.searchParams.get('ac') === 'videolist') return detail('https://cdn.example/file.mp4')
    return new Response(new Uint8Array([1, 2, 3]))
  })
  const [a, b] = await run({ ...query, ids: [2, 1] })
  assert.equal(a.steps.search.text, 'HTTP 429')
  assert.equal(b.steps.playlist.status, 'skip')
  assert.equal(b.steps.segment.status, 'pass')
  assert.equal(calls.length, 4)
})

test('校验配置、重定向、清单及分片地址，超量响应直接停止', async t => {
  let reply
  const { run, sites, calls } = await setup(t, (_, n) => reply[n - 1]())
  for (const [responses, stage, expected] of [
    [[() => Response.redirect('http://127.0.0.1/')], 'search', /公开/],
    [[() => new Response('a'.repeat(262145))], 'search', /256 KiB/],
    [[search, () => detail('https://outside.example/1.m3u8')], 'playlist', /白名单/],
    [[search, () => detail(), () => Response.redirect('https://outside.example/x')], 'playlist', /白名单/],
    [[search, () => detail(), () => new Response('#EXTM3U\nhttp://localhost/test.ts')], 'playlist', /公开/],
    [[search, () => detail(), () => new Response('#EXTM3U\nhttps://other.example/chunk.ts')], 'segment', /白名单/],
    [[search, () => detail(), () => new Response('#EXTM3U\ns.ts'), () => new Response('<html>')], 'segment', /媒体/],
    [Array(7).fill(() => Response.redirect('https://site1.example/')), 'search', /上限/],
  ]) {
    calls.length = 0
    reply = responses
    const [report] = await run()
    assert.equal(calls.length, reply.length)
    assert.equal(report.steps[stage].status, 'fail')
    assert.match(report.steps[stage].text, expected)
  }
  calls.length = 0
  sites[0].api_url = 'https://site1.example/?url=http://localhost/'
  assert.equal((await run())[0].steps.search.status, 'fail')
  assert.equal(calls.length, 0)
})

test('主动停止中断首段读取，清除当前流，不发后续请求', async t => {
  const abort = new AbortController()
  let cancelled = false
  const { run, calls } = await setup(t, (_, n) => {
    if (n === 1) return search()
    if (n === 2) return detail('https://cdn.example/file.mp4')
    return new Response(new ReadableStream({
      start() { setTimeout(() => abort.abort(), 5) },
      cancel() { cancelled = true },
    }))
  })
  const [report] = await run(query, abort.signal)
  assert.equal(report.steps.segment.status, 'skip')
  assert.ok(cancelled)
  assert.equal(calls.length, 3)
})

test('搜索响应体超过站点时限时中止读取，停止该源后续检查', async t => {
  let cancelled = false
  const { run, calls } = await setup(t, () => new Response(new ReadableStream({
    cancel() { cancelled = true },
  })))
  const [report] = await run()
  assert.equal(report.steps.search.text, '请求超时')
  assert.equal(calls.length, 1)
  assert.ok(cancelled)
})

test('联想搜索兼容中转站，空结果和无法抽测的播放页均明确跳过', async t => {
  const { sites, run, calls } = await setup(t, (_, n) => {
    if (n === 1) return new Response('暂不支持搜索')
    if (n === 2) return Response.json({ list: [{ id }] })
    if (n === 3) return detail('https://cdn.example/play/123')
    return Response.json({ list: [] })
  })
  sites[0].api_url = 'https://site1.example/?url=https://site2.example/'
  const [first] = await run()
  assert.match(first.steps.search.text, /联想搜索/)
  assert.equal(first.steps.playlist.status, 'skip')
  assert.equal(calls[1].url.hostname, 'site2.example')
  assert.equal(new URL(calls[2].url.searchParams.get('url')).searchParams.get('ids'), id)
  const [second] = await run()
  assert.equal(second.steps.search.status, 'skip')
  assert.equal(calls.length, 4)
})
