import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { loadModule } from './load-module.mjs'

const { createRenderer, ref, useVideoEmby } = await loadModule('tests/fixtures/emby-video-cache.ts')
const cacheKey = 'moe.emby.shelf.v1'
const server = { id: 'library', url: 'https://library.example', name: '私人影库', enabled: true, bound: true, isDefault: true }
const cold = ['session', 'list', 'next', 'seasons-1', 'seasons-2']

function fixture(t) {
  const store = new Map()
  const admin = ref(true)
  const calls = []
  const mock = { userId: 'alice', episode: 3 }
  let app, now = Date.now()
  t.mock.method(Date, 'now', () => now)
  t.after(() => app?.unmount())
  for (const [key, value] of Object.entries({
    window: Object.assign(new EventTarget(), { scrollY: 0, scrollTo() {} }), document: new EventTarget(),
    sessionStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
  })) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => saved ? Object.defineProperty(globalThis, key, saved) : delete globalThis[key])
  }
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const { pathname } = new URL(input, 'https://blog.example')
    const { userId, episode } = mock
    if (pathname === '/api/video/admin/emby/session') {
      calls.push('session')
      await mock.session
      return Response.json({ server, access: { id: server.id, url: server.url, userId, name: '观众', token: 'offline-private-token' } })
    }
    if (pathname === '/emby/Users/' + userId + '/Items') {
      calls.push('list')
      await mock.refresh
      if (mock.empty) return Response.json({ Items: [], TotalRecordCount: 0 })
      return Response.json({ TotalRecordCount: 2, Items: ['1','2'].map(Id => ({
        Id, Type: 'Series', Name: userId === 'alice' ? '星海' : '远山', UserData: { IsFavorite: true },
        MediaSources: [{ Path: 'https://private.example/play' }],
      })) })
    }
    if (pathname === '/emby/Users/' + userId + '/FavoriteItems/1') {
      calls.push('favorite')
      return Response.json({ ItemId: '1', IsFavorite: init.method === 'POST' })
    }
    if (pathname === '/emby/Shows/NextUp') {
      calls.push('next')
      await mock.refresh
      return Response.json({ Items: [{ Id: 'ep', Type: 'Episode', SeriesId: '1', Name: '下集', IndexNumber: episode }] })
    }
    const season = pathname.match(/^\/emby\/Shows\/([12])\/Seasons$/)?.[1]
    if (season) {
      calls.push('seasons-' + season)
      return Response.json({ Items: [{ Id: 'season-' + season, Type: 'Season', Name: '第' + season + '季', IndexNumber: Number(season) }] })
    }
    calls.push(pathname)
    throw new Error('未预期的请求')
  })

  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
  async function mount(minutes = 0) {
    app?.unmount()
    now += minutes * 60_000
    let video
    app = renderer.createApp({ setup() {
      video = useVideoEmby(ref('home'), admin)
      return () => null
    } })
    app.mount({})
    await setImmediate()
    return video
  }
  const expectCalls = expected => assert.deepEqual(calls.splice(0).sort(), [...expected].sort())
  return { admin, store, mock, mount, expectCalls }
}

test('同一会话重挂载仍先鉴权，五分钟内复用追剧、下一集和季表，手动刷新绕过列表缓存', async t => {
  const { mount, mock, expectCalls, store } = fixture(t)
  await mount()
  expectCalls(cold)
  assert.ok(store.has(cacheKey))
  assert.doesNotMatch(store.get(cacheKey), /offline-private-token|private\.example/)
  const gate = Promise.withResolvers()
  mock.session = gate.promise
  const video = await mount(4)
  assert.deepEqual(video.shelf.value, [])
  gate.resolve()
  await setImmediate()
  expectCalls(['session'])
  assert.deepEqual(video.shelf.value[0].seasons.map(part => part.label), ['第 1 季', '第 2 季'])
  assert.match(video.shelf.value[0].summary, /第 3 集/)
  mock.episode = 4
  await video.refreshShelf()
  await setImmediate()
  expectCalls(['list', 'next'])
  assert.match(video.shelf.value[0].summary, /第 4 集/)
})

test('六分钟后先展示旧追剧再更新列表及下一集，季表独立缓存一天', async t => {
  const { mount, mock, expectCalls } = fixture(t)
  await mount()
  expectCalls(cold)
  const gate = Promise.withResolvers()
  mock.refresh = gate.promise
  mock.episode = 7
  const video = await mount(6)
  assert.equal(video.shelf.value.length, 1, '请求未完成时应先呈现已缓存的追剧')
  assert.match(video.shelf.value[0].summary, /第 3 集/)
  gate.resolve()
  await setImmediate()
  expectCalls(['session', 'list', 'next'])
  assert.match(video.shelf.value[0].summary, /第 7 集/)
  await mount(23 * 60)
  expectCalls(['session', 'list', 'next'])
  await mount(2 * 60)
  expectCalls(cold)
})

test('播放后立即更新下一集，取消追剧先使快照失效，空收藏不会反复查询', async t => {
  const { mount, mock, expectCalls, store } = fixture(t)
  const video = await mount()
  expectCalls(cold)
  video.open({ Id: 'ep', SeriesId: '1', Name: '上集', Type: 'Episode' })
  assert.equal(store.has(cacheKey), false)
  mock.episode = 8
  await video.back()
  await setImmediate()
  expectCalls(['list', 'next'])
  assert.match(video.shelf.value[0].summary, /第 8 集/)
  const series = video.shelf.value[0].emby
  const gate = Promise.withResolvers()
  mock.refresh = gate.promise
  mock.empty = true
  await video.follows.value.load(series)
  await video.follows.value.toggle(series)
  assert.equal(store.has(cacheKey), false)
  gate.resolve()
  await setImmediate()
  expectCalls(['favorite', 'list'])
  assert.deepEqual(video.shelf.value, [])
  const empty = await mount(1)
  expectCalls(['session'])
  assert.deepEqual(empty.shelf.value, [])
})

test('同服务器切换账号不显示上一个用户的追剧，退出管理员后迟到响应不恢复私有内容', async t => {
  const { mount, mock, expectCalls, admin, store } = fixture(t)
  await mount()
  expectCalls(cold)
  mock.userId = 'bob'
  const gate = Promise.withResolvers()
  mock.refresh = gate.promise
  const video = await mount(1)
  assert.deepEqual(video.shelf.value, [])
  gate.resolve()
  await setImmediate()
  expectCalls(cold)
  assert.deepEqual(video.shelf.value.map(row => row.name), ['远山'])
  const late = Promise.withResolvers()
  mock.refresh = late.promise
  const refresh = video.refreshShelf()
  await setImmediate()
  admin.value = false
  await setImmediate()
  assert.deepEqual(video.shelf.value, [])
  late.resolve()
  await refresh
  await setImmediate()
  assert.deepEqual(video.shelf.value, [])
  assert.equal(store.has(cacheKey), false)
})
