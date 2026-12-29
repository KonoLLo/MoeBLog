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

function fixture(t, trending) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } })
  t.after(() => saved ? Object.defineProperty(globalThis, 'localStorage', saved) : delete globalThis.localStorage)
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
