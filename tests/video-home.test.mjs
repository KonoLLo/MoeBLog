import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { loadModule } from './load-module.mjs'

const { latestVideos } = await loadModule('web/src/features/video/videoHistory.ts')
const { spotlightItems } = await loadModule('web/src/features/video/videoSpotlight.ts')
const { useVideoFeeds } = await loadModule('web/src/features/video/useVideoFeeds.ts')

const movie = { id: 'm', title: '电影', poster: 'https://img.example/m?a=1&b=2', year: '2025', rate: '8.2' }
const anime = { id: 'a', title: '新番', cover: '/a.jpg', score: null, url: null }
const trend = { id: 7, title: '热门', type: 'tv', backdrop: '/7.jpg', poster: null, overview: '简介', year: '2026', rating: 8.36 }

test('历史页按站点和影片合并，回看较早集数时保留最新进度，不修改逐集记录', () => {
  const row = { site_name: '甲', video_id: '1', title: '同名', episode: '2', position_sec: 10, duration_sec: 300 }
  const rows = [row, { ...row, site_name: '乙' }, { ...row, episode: '9' }, { ...row, video_id: '2' }]
  const original = structuredClone(rows)
  assert.deepEqual(latestVideos(rows), [original[0], original[1], original[3]])
  assert.deepEqual(rows, original)
})

test('焦点图优先使用 TMDB，保留顺序且最多六项，不用其他榜单补位', () => {
  const picks = spotlightItems([trend], [{ title: '电影', items: [movie] }], [anime])
  assert.equal(picks.length, 1)
  assert.equal(picks[0].href, 'https://www.themoviedb.org/tv/7')
  assert.equal(picks[0].art, trend.backdrop)
  assert.match(picks[0].meta, /剧集.*2026.*★ 8\.4/)
  const many = Array.from({ length: 8 }, (_, id) => ({ ...trend, id }))
  assert.deepEqual(spotlightItems(many, [], []).map(it => it.key), many.slice(0, 6).map(it => 'tmdb-tv-' + it.id))
})

test('无 TMDB 时分轮穿插豆瓣和新番，跳过缺图或无标题条目，最多六项', () => {
  const groups = [
    { title: '电影', items: [movie, { ...movie, title: '' }, { ...movie, id: 'm3' }] },
    { title: '剧集', items: [{ ...movie, id: 't' }, { ...movie, id: 't2' }, { ...movie, id: 't3' }] },
  ]
  const picks = spotlightItems([], groups, [anime, { ...anime, cover: null }, { ...anime, id: 'a3' }])
  assert.deepEqual(picks.map(it => it.key), ['douban-m', 'douban-t', 'anime-a', 'douban-t2', 'douban-m3', 'douban-t3'])
  assert.equal(picks[0].art, '/api/video/douban/img?url=' + encodeURIComponent(movie.poster))
  assert.equal(picks[2].anime, anime)
  assert.equal(picks[2].meta, '')
  assert.deepEqual(spotlightItems([], [{ title: '电影', items: [{ ...movie, poster: '' }] }], []), [])
})

function mockSource(t, source = null) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => source } })
  t.after(() => saved ? Object.defineProperty(globalThis, 'localStorage', saved) : delete globalThis.localStorage)
}

function fixture(t, trending) {
  mockSource(t)
  const calls = []
  t.mock.method(globalThis, 'fetch', async path => {
    const url = new URL(path, 'https://example.test')
    calls.push(url.pathname === '/api/video/douban' ? url.searchParams.get('type') : path)
    if (url.pathname === '/api/video/trending') return trending
    if (path === '/api/extra/schedule?source=bangumi') {
      const weekday = new Date().getDay() || 7
      return Response.json({ days: [{ weekday: weekday % 7 + 1, items: [] }, { weekday, items: [anime] }] })
    }
    if (url.searchParams.get('type') === 'movie') return Response.json({ list: [movie] })
    return new Response(null, { status: 503 })
  })
  const controller = new AbortController()
  return { feeds: useVideoFeeds(controller.signal), calls, controller }
}

test('首页和热门各自仅请求一次，热门和剧集失败仍展示电影和今日新番', async t => {
  const { feeds, calls } = fixture(t, new Response(null, { status: 503 }))
  assert.deepEqual(calls, [])
  feeds.loadHomeFeeds()
  feeds.loadHomeFeeds()
  assert.equal(feeds.loading.value, true)
  await setImmediate()
  assert.equal(feeds.loading.value, false)
  assert.deepEqual(calls.sort(), ['/api/extra/schedule?source=bangumi', 'movie', 'tv'])
  await Promise.all([feeds.loadTrending(), feeds.loadTrending()])
  feeds.loadHomeFeeds()
  await feeds.loadTrending()
  await setImmediate()
  assert.deepEqual(calls.slice(3), ['/api/video/trending'])
  assert.deepEqual(feeds.spotlight.value.map(it => it.key), ['douban-m', 'anime-a'])
})

test('时刻表先打开时只请求一周，精选复用未完成的请求，今日标签与内容一致', async t => {
  mockSource(t, 'anilist')
  const pending = Promise.withResolvers()
  const requests = []
  t.mock.method(globalThis, 'fetch', async path => {
    requests.push(path)
    return path.includes('/schedule?') ? pending.promise : Response.json({ list: [] })
  })
  const feeds = useVideoFeeds(new AbortController().signal)
  const loaded = feeds.loadSchedule()
  assert.deepEqual(requests, ['/api/extra/schedule?source=anilist'])
  assert.equal(feeds.scheduleLoading.value, true)
  feeds.loadHomeFeeds()
  const days = ['周一','周二','周三','周四','周五','周六','周日'].map((label, i) => ({
    weekday: i + 1, label, items: [{ ...anime, title: label + '新番' }],
  }))
  pending.resolve(Response.json({ days: [...days].reverse() }))
  await loaded
  assert.deepEqual(feeds.week.value, days)
  const today = days[(new Date().getDay() + 6) % 7]
  assert.equal(feeds.todaySchedule.value.label, today.label)
  assert.deepEqual(feeds.anime.value, today.items)
  assert.equal(feeds.animeTitle.value, '新番放送 · ' + today.label)
  assert.equal(feeds.spotlight.value[0].source, feeds.animeTitle.value)
  await feeds.loadSchedule()
  assert.equal(requests.filter(path => path.includes('/schedule?')).length, 1)
  assert.equal(feeds.scheduleLoading.value, false)
})

test('时刻表失败后切换栏目不自动重试，手动重试去重并补齐缺失日期', async t => {
  mockSource(t)
  const pending = Promise.withResolvers()
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => ++calls === 1 ? new Response(null, { status: 502 }) : pending.promise)
  const feeds = useVideoFeeds(new AbortController().signal)
  await feeds.loadSchedule()
  assert.match(feeds.scheduleError.value, /重试/)
  await feeds.loadSchedule()
  assert.equal(calls, 1)
  const retry = feeds.loadSchedule(true)
  const duplicate = feeds.loadSchedule(true)
  assert.equal(calls, 2)
  pending.resolve(Response.json({ days: [{ weekday: 7, items: [anime] }] }))
  await Promise.all([retry, duplicate])
  assert.equal(feeds.scheduleError.value, '')
  assert.equal(feeds.week.value.length, 7)
  assert.deepEqual(feeds.week.value[0], { weekday: 1, label: '周一', items: [] })
  assert.deepEqual(feeds.week.value[6], { weekday: 7, label: '周日', items: [anime] })
})

test('周榜慢响应不阻塞下方栏目，不先加载豆瓣竖图，返回后直接显示横幅', async t => {
  const pending = Promise.withResolvers()
  const { feeds } = fixture(t, pending.promise)
  const loaded = feeds.loadTrending()
  feeds.loadHomeFeeds()
  await setImmediate()
  assert.equal(feeds.loading.value, false)
  assert.equal(feeds.douban.value[0].items[0].title, movie.title)
  assert.equal(feeds.pendingTrending.value, true)
  assert.deepEqual(feeds.spotlight.value, [])
  pending.resolve(Response.json({ items: [trend] }))
  await loaded
  assert.deepEqual(feeds.spotlight.value.map(it => it.key), ['tmdb-tv-7'])
})

test('配置更新按版本取一次周榜，清除密钥后拒绝迟到的旧海报', async t => {
  const pending = Promise.withResolvers()
  const { feeds, calls } = fixture(t, pending.promise)
  const request = feeds.loadTrending('updated')
  await feeds.loadTrending('updated')
  await feeds.loadTrending(null)
  pending.resolve(Response.json({ items: [trend] }))
  await request
  assert.equal(feeds.pendingTrending.value, false)
  assert.deepEqual(calls, ['/api/video/trending?v=updated'])
  assert.deepEqual(feeds.spotlight.value, [])
})

test('卸载后忽略不响应取消信号的请求结果', async t => {
  const { feeds, controller } = fixture(t, Response.json({ items: [trend] }))
  feeds.loadHomeFeeds()
  const loaded = feeds.loadTrending()
  controller.abort()
  await loaded
  await setImmediate()
  assert.deepEqual(feeds.anime.value, [])
  assert.deepEqual(feeds.douban.value, [])
  assert.deepEqual(feeds.spotlight.value, [])
})
