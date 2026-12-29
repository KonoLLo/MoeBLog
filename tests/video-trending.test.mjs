import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { default: video } = await loadModule('src/modules/video/index.ts')
const movie = {
  id: 1, media_type: 'movie', adult: false, title: ' 电影 ', original_title: 'Movie',
  release_date: '2025-01-01', backdrop_path: '/landscape.jpg', poster_path: '/poster.jpg',
  overview: ' 简介 ', vote_average: 8.382,
}

function fixture(t, upstream) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'caches')
  const edge = new Map()
  const calls = []
  let reads = 0
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: {
    match(key) { reads++; return edge.get(key)?.clone() },
    async put(key, response) { edge.set(key, response) },
  } } })
  t.after(() => saved ? Object.defineProperty(globalThis, 'caches', saved) : delete globalThis.caches)
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: new URL(url), init })
    return upstream()
  })
  async function request(env = { TMDB_READ_TOKEN: 'test-token', TMDB_API_KEY: 'test-key' }) {
    const pending = []
    const res = await video.request('/trending', {}, env, { waitUntil: p => pending.push(p) })
    await Promise.all(pending)
    assert.equal(res.status, 200)
    const data = await res.json()
    assert.doesNotMatch(JSON.stringify([data, [...res.headers], [...edge.keys()]]), /test-token|test-key/)
    return { data, cache: res.headers.get('cache-control') }
  }
  return { request, edge, calls, reads: () => reads }
}

test('未配置时跳过边缘读取和上游请求，撤掉配置后不复用旧周榜', async t => {
  const { request, reads, calls } = fixture(t, () => Response.json({ results: [movie] }))
  assert.deepEqual((await request({ TMDB_READ_TOKEN: '  ' })).data, { items: [] })
  assert.equal(reads(), 0)
  assert.equal(calls.length, 0)
  await request()
  assert.deepEqual((await request({})).data, { items: [] })
  assert.equal(reads(), 1)
  assert.equal(calls.length, 1)
})

test('同一请求取中文电影和剧集，令牌优先，过滤成人、人物、无图、无标题和重复项', async t => {
  const results = [
    movie, movie, null, { ...movie, id: 2, adult: true }, { ...movie, id: 3, media_type: 'person' },
    { ...movie, id: 4, backdrop_path: null }, { ...movie, id: 5, title: ' ', original_title: null },
    { ...movie, id: 6, backdrop_path: 'https://other.example/image.jpg' },
    { ...movie, id: 7, adult: undefined },
    { id: 1, media_type: 'tv', adult: false, name: '', original_name: 'Show', first_air_date: '2026-01-01',
      backdrop_path: '/show.jpg', poster_path: '/image.jpg?x=1', vote_average: 0 },
  ]
  const { request, edge, calls } = fixture(t, () => Response.json({ results, debug: 'test-token' }))
  const res = await request()
  assert.deepEqual(res.data.items, [
    { id: 1, type: 'movie', title: '电影', overview: '简介', rating: 8.4, year: '2025',
      backdrop: 'https://image.tmdb.org/t/p/w1280/landscape.jpg', poster: 'https://image.tmdb.org/t/p/w500/poster.jpg' },
    { id: 1, type: 'tv', title: 'Show', overview: '', rating: null, year: '2026',
      backdrop: 'https://image.tmdb.org/t/p/w1280/show.jpg', poster: null },
  ])
  assert.deepEqual(await request(), res)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url.href, 'https://api.themoviedb.org/3/trending/all/week?language=zh-CN')
  assert.equal(calls[0].init.headers.get('Authorization'), 'Bearer test-token')
  assert.equal(calls[0].init.redirect, 'manual')
  assert.match(res.cache, /max-age=600/)
  assert.equal([...edge.values()][0].headers.get('cache-control'), 'public, max-age=10800')
})

test('仅配置 API Key 时使用 v3 参数，公开结果不包含该参数', async t => {
  const { request, calls } = fixture(t, () => Response.json({ results: [movie] }))
  assert.equal((await request({ TMDB_API_KEY: 'test-key' })).data.items.length, 1)
  assert.equal(calls[0].url.searchParams.get('api_key'), 'test-key')
  assert.equal(calls[0].init.redirect, 'manual')
  assert.equal(calls[0].init.headers.has('Authorization'), false)
})

for (const [reason, reply] of [
  ['重定向', () => Response.redirect('https://example.invalid/test-key', 307)],
  ['限流', () => new Response('test-key', { status: 429 })],
  ['异常', () => { throw Error('test-token') }],
  ['无效 JSON', () => new Response('test-token')],
  ['过大', () => new Response(' '.repeat(262145) + JSON.stringify({ results: [movie] }))],
  ['空榜', () => Response.json({ results: [] })],
]) {
  test('TMDB ' + reason + '时返回空列表，短缓存阻止重复回源', async t => {
    const { request, calls, edge } = fixture(t, reply)
    const res = await request()
    assert.deepEqual(res.data, { items: [] })
    assert.deepEqual(await request(), res)
    assert.equal(calls.length, 1)
    assert.equal(res.cache, 'public, max-age=60')
    assert.equal([...edge.values()][0].headers.get('cache-control'), 'public, max-age=90')
  })
}
