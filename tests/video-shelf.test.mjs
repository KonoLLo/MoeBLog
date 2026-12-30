import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import { loadModule } from './load-module.mjs'

const { createRenderer, nextTick, ref, useOwnerProgress, useVideoShelf, answerConfirm, videoBookmark, videoShelfKey } =
  await loadModule('tests/fixtures/video-shelf.ts')
const { replacementSite } = await loadModule('web/src/features/video/videoShelfCheck.ts')

const localKey = 'moe.shelf.video'
const path = '/api/media-progress/video'
const source = { siteId: 1, siteName: '甲', vodId: '123456789012345678', name: '星空', year: '2025',
  pic: '//poster.example.org/cover.jpg', episodes: [{ direct: '临时播放地址', proxy: '临时签名' }] }
const historyItem = { site_name: '甲', video_id: source.vodId, title: source.name,
  episode: '01', position_sec: 38, duration_sec: 200 }
const sample = videoBookmark({ ...source, group: '周末', status: 'watching', episodeCount: 1,
  addedAt: 1, updatedAt: 1, newEpisodes: 0 })

async function mount(t, fetcher, initial = []) {
  const store = new Map([[localKey, JSON.stringify(initial)]])
  let app, owner, shelf
  t.after(() => app.unmount())
  for (const [name, value] of Object.entries({
    document: new EventTarget(), window: new EventTarget(),
    localStorage: { getItem: key => store.get(key), setItem: (key, data) => store.set(key, data) },
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name])
  }
  t.mock.method(globalThis, 'fetch', fetcher)
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
  const history = ref([])
  const levels = ref(new Map([[1, false], [2, false], [3, true]]))
  app = renderer.createApp({
    setup() {
      owner = useOwnerProgress('video')
      shelf = useVideoShelf(owner, history, levels)
      return () => null
    },
  })
  app.mount({})
  await owner.ready
  await nextTick()
  return { store, owner, history, shelf, levels }
}

test('追剧仅保留白名单字段，封面只接受公网地址，拒绝非法集数、分组和标识', () => {
  assert.equal(sample.pic, 'https://poster.example.org/cover.jpg')
  assert.doesNotMatch(JSON.stringify(sample), /临时|episodes/)
  for (const pic of ['https://user:pass@example.org/', 'http://localhost/pic', 'file:///local']) {
    assert.equal(videoBookmark({ ...sample, pic }).pic, null)
  }
  for (const patch of [{ siteId: -1 }, { status: 'constructor' }, { newEpisodes: 2 }, { group: 'x'.repeat(33) },
    { episodeCount: 0 }, { vodId: 'x'.repeat(41) }, { addedAt: Infinity }]) {
    assert.equal(videoBookmark({ ...sample, ...patch }), null)
  }
})

test('访客按来源收藏，状态和分组跨标签同步，进度与收藏互不删除，打开详情不额外联网', async t => {
  const { history, shelf, store } = await mount(t, async () => Response.json({}, { status: 401 }))
  assert.equal(shelf.canSave({ ...source, siteId: 3 }), false)
  assert.equal(shelf.canSave({ ...source, siteId: 999 }), false)
  history.value = [{ ...historyItem, video_id: 'other' }, historyItem]
  assert.equal(await shelf.toggle(source), true)
  assert.equal(await shelf.toggle({ ...source, siteId: 2, siteName: '乙' }), true)
  const find = id => shelf.items.value.find(s => s.siteId === id)
  assert.equal(find(1).status, 'watching')
  assert.equal(find(2).status, 'want')
  assert.equal(shelf.progress(find(1)).position_sec, 38)
  assert.equal(shelf.progress(find(2)), undefined)
  history.value = []
  assert.equal(shelf.items.value.length, 2)
  assert.equal(shelf.edit(find(1), { status: 'finished', group: '  周末  ' }), true)
  shelf.observe({ ...source, episodes: Array(12) })
  shelf.observe({ ...source, episodes: Array(3) })
  assert.deepEqual([find(1).episodeCount, find(1).status, find(1).group], [12, 'finished', '周末'])
  assert.doesNotMatch(store.get(localKey), /临时|episodes|position_sec/)
  store.set(localKey, JSON.stringify([{ ...find(1), group: '家庭' }]))
  window.dispatchEvent(Object.assign(new Event('storage'), { key: localKey }))
  assert.equal(find(1).group, '家庭')
  assert.equal(shelf.edit(find(1), { status: 'want' }), true)
  assert.deepEqual([find(1).status, find(1).group], ['want', '家庭'])
  assert.equal(find(2), undefined)
  history.value = [historyItem]
  const removing = shelf.toggle(source)
  answerConfirm(true)
  assert.equal(await removing, true)
  assert.equal(shelf.items.value.length, 0)
  assert.equal(history.value.length, 1)
  assert.equal(fetch.mock.callCount(), 1)
})

test('首页先展示普通收藏，站点列表未到或旧编号失效不丢卡片，已知特殊源不展示', async t => {
  const stale = { ...sample, siteId: 9, newEpisodes: 1 }
  const { shelf, levels } = await mount(t, async () => new Response(null, { status: 401 }), [stale])
  levels.value.clear()
  assert.equal(shelf.canSave(stale), false)
  assert.equal(shelf.canDisplay(stale), true)
  assert.equal(shelf.updates.value.length, 1)
  levels.value.set(9, true)
  assert.equal(shelf.canDisplay(stale), false)
  assert.equal(shelf.updates.value.length, 0)
  assert.equal(fetch.mock.callCount(), 1)
})

test('访客恢复片源不跨站、不跨季、不覆盖已有收藏，也不触碰观看历史', async t => {
  const stale = { ...sample, siteId: 9 }
  const { store, shelf, history, levels } = await mount(t, async () => new Response(null, { status: 401 }), [stale])
  const sites = [{ id: 1, name: '甲' }, { id: 3, name: '甲' }]
  assert.equal(replacementSite(stale, sites, levels.value), 1)
  assert.equal(replacementSite(stale, [...sites, { id: 2, name: '甲' }], levels.value), undefined)
  assert.equal(replacementSite(sample, sites, levels.value), undefined)
  history.value = [historyItem]
  for (const patch of [{ name: '星空第二季' }, { name: '星空粤语' }, { vodId: 'x' }, { year: '' }, { year: '1999' },
    { siteId: 3 }, { siteName: '乙' }, { episodes: [] }]) assert.equal(await shelf.relink(stale, { ...source, ...patch }), false)
  assert.equal(await shelf.relink(stale, source), true)
  assert.deepEqual(JSON.parse(store.get(localKey)), [sample])
  assert.equal(shelf.progress(sample).episode, '01')
  store.set(localKey, JSON.stringify([sample, stale]))
  assert.equal(await shelf.relink(stale, source), false)
  assert.deepEqual(JSON.parse(store.get(localKey)), [sample, stale])
})

test('云端恢复使用单个关联请求，不会先移除旧收藏，冲突时保留原记录', async t => {
  const stale = { ...sample, siteId: 9 }
  const writes = []
  const { owner, shelf } = await mount(t, async (url, init) => {
    assert.equal(url, path)
    if (!init.body) return Response.json({ generation: 5, rows: [{ slot: 'shelf', key: videoShelfKey(stale), value: stale, at: 5 }] })
    writes.push(JSON.parse(init.body))
    return writes.length === 1 ? new Response(null, { status: 409 }) : Response.json({ ok: true })
  })
  assert.equal(await shelf.relink(stale, source), false)
  await setImmediate()
  assert.deepEqual(shelf.items.value, [stale])
  assert.equal(await shelf.relink(stale, source), true)
  assert.deepEqual(owner.videoShelf.value, [sample])
  assert.deepEqual(writes, Array(2).fill({ op: 'relinkVideo', item: stale, generation: 5, siteId: 1 }))
})

test('仅手动查更，限制并发与批量、阻止特殊站，取最长线路集数，重复检查不重复提醒', async t => {
  let active = 0, peak = 0, count = 5
  const requested = []
  const initial = Array.from({ length: 9 }, (_, i) => ({ ...sample, siteId: i + 1 }))
  const { shelf } = await mount(t, async (url, init) => {
    if (url === path) return Response.json({}, { status: 401 })
    if (url === '/api/video/source-levels') return Response.json({
      sources: initial.map(row => ({ id: row.siteId, is_special: row.siteId === 3 ? 1 : 0 })),
    })
    assert.match(url, /^\/api\/video\/detail\?compact=1&site=\d+&id=/)
    assert.equal(init.cache, 'no-store')
    const siteId = Number(new URL(url, 'https://local.example.org').searchParams.get('site'))
    requested.push(siteId)
    peak = Math.max(peak, ++active)
    await setImmediate()
    active--
    if (siteId === 4) return Response.json({ detail: { ...source, siteId, year: '1999', sources: [{ episodes: Array(9) }] } })
    if (siteId === 5) return new Response('x'.repeat(2 * 1024 * 1024 + 1))
    return Response.json({ detail: { ...source, siteId, sources: [{ episodes: Array(2) }, { episodes: Array(count) }] } })
  }, initial)
  await shelf.check(initial)
  assert.equal(fetch.mock.callCount(), 1)
  await shelf.check(initial.slice(0, 8))
  assert.deepEqual(requested, [1, 2, 4, 5, 6, 7, 8])
  assert.equal(peak, 2)
  assert.equal(shelf.failures.value.size, 3)
  assert.equal(shelf.updates.value.length, 5)
  const first = () => shelf.items.value.find(row => row.siteId === 1)
  assert.equal(first().newEpisodes, 4)
  await shelf.check([first()])
  assert.equal(first().newEpisodes, 4)
  count = 7
  await shelf.check([first()])
  assert.equal(first().newEpisodes, 6)
  shelf.observe({ ...source, episodes: Array(3) })
  assert.equal(first().newEpisodes, 6)
  shelf.observe({ ...source, episodes: Array(7) })
  assert.equal(first().newEpisodes, 0)
  assert.equal(first().episodeCount, 7)
  assert.equal(shelf.updates.value.length, 4)
})

test('停止查更后不再发请求，迟到结果不覆盖用户编辑或恢复已经移除的收藏', async t => {
  const initial = [sample, { ...sample, vodId: 'other' }, { ...sample, vodId: 'third' }]
  const responses = []
  const { shelf } = await mount(t, async (url, { signal }) => {
    if (url === path) return Response.json({}, { status: 401 })
    if (url === '/api/video/source-levels') return Response.json({ sources: [{ id: 1 }] })
    const deferred = Promise.withResolvers()
    responses.push({ ...deferred, signal })
    return deferred.promise
  }, initial)
  const checking = shelf.check(initial)
  await setImmediate()
  shelf.cancel()
  await checking
  assert.equal(responses.length, 2)
  assert.ok(responses.every(row => row.signal.aborted))
  const retry = shelf.check(initial.slice(0, 2))
  await setImmediate()
  shelf.edit(sample, { group: '新的组', status: 'finished' })
  const removing = shelf.remove(initial[1])
  answerConfirm(true)
  await removing
  for (let i = 0; i < 2; i++) responses[2+i].resolve(Response.json({ detail: { ...initial[i], sources: [{ episodes: Array(7) }] } }))
  await retry
  assert.equal(shelf.has(initial[1]), false)
  assert.equal(shelf.items.value[0].group, '新的组')
  assert.equal(shelf.items.value[0].episodeCount, 7)
})

async function progressWorker(t) {
  const { default: worker } = await loadModule('src/index.ts')
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  // Worker 复用建表检查结果，每个测试的独立内存库都需预置进度表。
  for (const file of ['0001_init.sql', '0019_owner_media_progress.sql']) {
    sql.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'))
  }
  sql.exec('ALTER TABLE video_sites ADD COLUMN is_special INTEGER NOT NULL DEFAULT 0')
  const DB = {
    prepare(query, args = []) {
      const all = () => {
        const results = sql.prepare(query).all(...args)
        const meta = sql.prepare('SELECT changes() AS changes').get()
        return { results, meta }
      }
      return { all, run: all, first: () => all().results[0] ?? null, bind: (...values) => DB.prepare(query, values) }
    },
    batch(statements) {
      sql.exec('BEGIN')
      try {
        const rows = statements.map(statement => statement.all())
        sql.exec('COMMIT')
        return rows
      } catch (e) { sql.exec('ROLLBACK'); throw e }
    },
  }
  const env = { DB, SESSION_SECRET: 'offline', ADMIN_PASSWORD: 'offline', CACHE: { get() {}, put() {} } }
  const login = await worker.request('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: 'offline' }) }, env)
  let cookie = login.headers.get('set-cookie').split(';')[0]
  sql.exec("INSERT INTO video_sites(id,name,api_url,created_at,is_special) VALUES (1,'甲','https://one.example.org/',0,0), (3,'乙','https://three.example.org/',0,1)")
  const request = (url, init) => worker.request(url, { ...init, headers: { ...init?.headers, cookie } }, env)
  return { request, logout: () => { cookie = '' } }
}

test('删除整剧仅移除本站该影片各集，保留其他续播和收藏，单集删除仍有效', async t => {
  const { historyKey, latestVideos, withoutVideo } = await loadModule('@/features/video/videoHistory.ts')
  const first = { ...historyItem, site_name: '甲,"_%' }
  const second = { ...first, episode: '02' }
  const other = { ...first, video_id: first.video_id + '0' }
  const rows = [second, other, first, historyItem]
  assert.deepEqual(withoutVideo(rows, first), [other, historyItem])
  assert.deepEqual(latestVideos(rows), [second, other, historyItem])
  const { request } = await progressWorker(t)
  const { owner } = await mount(t, request)
  owner.saveShelf([{ key: videoShelfKey(sample), value: sample }])
  await owner.flush()
  for (const item of [other, historyItem, second, first, second]) owner.rememberRecent(historyKey(item), item)
  await owner.flush()
  await owner.refresh()
  assert.deepEqual(latestVideos(Object.values(owner.recent.value)).map(i => i.episode), ['02', '01', '01'])
  assert.equal(await owner.clear(historyKey(second)), true)
  await owner.refresh()
  assert.ok(owner.recent.value[historyKey(first)])
  assert.equal(owner.recent.value[historyKey(second)], undefined)
  owner.rememberRecent(historyKey(second), second)
  await owner.flush()
  const pending = { ...first, episode: '03' }
  owner.rememberRecent(historyKey(pending), pending)
  owner.rememberRecent(historyKey(other), { ...other, position_sec: 99 })
  const before = fetch.mock.callCount()
  assert.equal(await owner.removeVideo(second), true)
  assert.equal(fetch.mock.callCount(), before + 1)
  assert.equal(Object.keys(owner.recent.value).length, 2)
  await owner.flush()
  await owner.refresh()
  assert.deepEqual(Object.keys(owner.recent.value).sort(), [historyKey(historyItem), historyKey(other)].sort())
  assert.equal(owner.recent.value[historyKey(other)].position_sec, 99)
  assert.equal(owner.videoShelf.value.length, 1)
  assert.equal(await owner.clear(), true)
  owner.rememberRecent(historyKey(first), first)
  await owner.flush()
  const stale = await request(path, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op: 'removeVideo', generation: 0, ...first }),
  })
  assert.equal(stale.status, 409)
  await owner.refresh()
  assert.ok(owner.recent.value[historyKey(first)])
})

test('管理员追剧通过原进度接口同步，历史清空保留分组和集数，退出登录只显示访客收藏', async t => {
  const { request, logout } = await progressWorker(t)
  const guest = { ...sample, vodId: 'guest', name: '访客收藏' }
  const { owner, shelf, store } = await mount(t, request, [guest])
  assert.equal(owner.active.value, true)
  assert.equal(shelf.items.value.length, 0)
  const push = async (key, value) => request(path, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op: 'write', generation: 0, rows: [{ slot: 'shelf', key, value }] }),
  })
  const invalid = { ...sample, siteId: 3 }
  assert.equal((await push(videoShelfKey(invalid), invalid)).status, 400)
  assert.equal((await push(videoShelfKey(sample), { ...sample, vodId: 'mismatch' })).status, 400)
  assert.equal((await push(videoShelfKey(sample), { ...sample, status: 'invalid' })).status, 400)
  const historyKey = JSON.stringify([source.siteName, source.vodId, historyItem.episode])
  owner.rememberRecent(historyKey, historyItem)
  await shelf.toggle(source)
  await owner.flush()
  const snapshot = async () => (await request(path)).json()
  const saved = await snapshot()
  assert.equal(saved.rows.length, 2)
  assert.doesNotMatch(JSON.stringify(saved), /临时|访客/)
  shelf.edit(shelf.items.value[0], { status: 'watching', group: '周末' })
  shelf.observe({ ...source, episodes: Array(8) })
  assert.equal(await owner.clear(), true)
  await owner.refresh()
  assert.equal(Object.keys(owner.recent.value).length, 0)
  assert.deepEqual(shelf.items.value.map(row => [row.status, row.group, row.episodeCount]), [['watching', '周末', 8]])
  assert.equal((await snapshot()).rows.length, 1)
  assert.equal((await push(videoShelfKey(sample), sample)).status, 409)
  assert.deepEqual(JSON.parse(store.get(localKey)), [guest])
  owner.rememberRecent(historyKey, historyItem)
  const removing = shelf.remove(shelf.items.value[0])
  answerConfirm(true)
  await removing
  await owner.flush()
  assert.deepEqual((await snapshot()).rows.map(row => row.slot), ['recent'])
  await shelf.toggle(source)
  await owner.flush()
  logout()
  await owner.refresh()
  assert.equal(owner.active.value, false)
  assert.deepEqual(shelf.items.value, [guest])
  assert.deepEqual(owner.videoShelf.value, [])
})
