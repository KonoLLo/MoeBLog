import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { readShelfCache, writeShelfCache, SHELF_TTL, SEASON_TTL } = await loadModule('@/features/emby/shelfCache.ts')
const { shelfRows } = await loadModule('@/features/emby/videoRows.ts')
const key = 'moe.emby.shelf.v1'
const client = { base: 'https://media.example/private', userId: 'owner', token: 'private-token' }
const server = 'home'
const at = Date.UTC(2026, 1, 2)

function storage(t) {
  t.mock.method(Date, 'now', () => at)
  const values = new Map()
  const old = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: k => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, v),
    removeItem: k => values.delete(k),
  } })
  t.after(() => old ? Object.defineProperty(globalThis, 'sessionStorage', old) : delete globalThis.sessionStorage)
  return values
}

const read = () => readShelfCache(client, server)
const save = snapshot => writeShelfCache(client, server, snapshot)
function sample() {
  return {
    at, total: 25, pages: 1, more: true,
    series: [
      { Id: 'a', Type: 'Series', Name: '海岛', ProductionYear: 2023, RunTimeTicks: 1200,
        ImageTags: { Primary: 'tag' }, ProviderIds: { Tmdb: '123' },
        UserData: { Played: false, IsFavorite: true, UnplayedItemCount: 12, PlayedPercentage: 25.4,
          LastPlayedDate: '2026-01-02T10:00:00.000Z', PlayCount: 1, PlaybackPositionTicks: 300 } },
      { Id: 'b', Type: 'Series', Name: '海岛', ProviderIds: { Tmdb: '123' }, UserData: { UnplayedItemCount: 13 } },
    ],
    next: new Map([['a', { Id: 'ep', Type: 'Episode', Name: '下一集', SeriesId: 'a', ParentIndexNumber: 1, IndexNumber: 2 }]]),
    seasons: new Map([
      ['a', { at, items: [{ Id: 's1', Name: '第一季', Type: 'Season', IndexNumber: 1 }] }],
      ['b', { at, items: [{ Id: 's2', Name: '第二季', Type: 'Season', IndexNumber: 2 }] }],
    ]),
  }
}

test('同标签页恢复原始分页、分季、下一集和未看数，缓存只保存展示字段', t => {
  const values = storage(t)
  const data = sample()
  const extra = { AccessToken: client.token, Path: '/private/library', MediaSources: [{ Url: client.base }] }
  Object.assign(data, extra)
  Object.assign(data.series[0], extra, { Overview: 'private overview' })
  Object.assign(data.series[0].UserData, extra)
  Object.assign(data.series[0].ProviderIds, extra)
  Object.assign(data.series[0].ImageTags, extra)
  data.series[1].ImageTags = { Primary: client.base + '/image?api_key=private-token' }
  data.series[1].ProviderIds.Imdb = client.base + '/metadata'
  Object.assign(data.next.get('a'), extra)
  Object.assign(data.seasons.get('a').items[0], extra)
  data.next.set('other', { SeriesId: 'other', Name: '未收藏' })
  data.seasons.set('other', { at, items: [{ Name: '未收藏' }] })
  save(data)
  assert.deepEqual([...values.keys()], [key])
  assert.doesNotMatch(values.get(key), /private|token|media\.example|MediaSources|Path|未收藏/i)
  const cached = read()
  assert.deepEqual(cached, sample())
  const lists = new Map([...cached.seasons].map(([id, list]) => [id, list.items]))
  const rows = shelfRows(cached.series, cached.next, [], lists)
  assert.equal(rows.length, 1)
  assert.match(rows[0].summary, /2 季 · 下一集 · 第 1 季 · 第 2 集/)
  assert.match(shelfRows(cached.series, new Map(), [], lists)[0].summary, /25 集未看/)
  assert.equal(data.series[0].AccessToken, client.token)
})

test('服务器、地址或用户变化均清除旧快照，空列表可以命中', t => {
  const values = storage(t)
  const empty = { at, series: [], total: 0, pages: 0, more: false, next: new Map(), seasons: new Map() }
  for (const [current, id] of [[client, 'other'], [{ ...client, userId: 'guest' }, server],
    [{ ...client, base: client.base + '/changed' }, server]]) {
    save(empty)
    assert.deepEqual(read(), empty)
    assert.equal(readShelfCache(current, id), undefined)
    assert.equal(values.has(key), false)
  }
})

test('新鲜期过后仍可读旧列表，按各季时间独立过期，拒绝脏标记和未来时间', t => {
  const values = storage(t)
  assert.equal(SHELF_TTL, 300_000)
  assert.equal(SEASON_TTL, 86_400_000)
  const snapshot = sample()
  snapshot.seasons.get('a').at -= SEASON_TTL
  save({ ...snapshot, at: at - SHELF_TTL - 1 })
  const cached = read()
  assert.equal(cached.at, at - SHELF_TTL - 1)
  assert.deepEqual([...cached.seasons.keys()], ['b'])
  const raw = JSON.parse(values.get(key))
  values.set(key, JSON.stringify({ ...raw, at: at - SEASON_TTL }))
  assert.equal(read(), undefined)
  assert.equal(values.size, 0)
  for (const invalid of [0, at + 1]) {
    save(sample())
    save({ ...sample(), at: invalid })
    assert.equal(values.size, 0)
  }
})

test('损坏内容、超限写入和存储不可用时按未命中处理', t => {
  const values = storage(t)
  save(sample())
  const valid = JSON.parse(values.get(key))
  for (const bad of ['{', 'null', 'x'.repeat(600000), JSON.stringify({ ...valid, next: {} }),
    JSON.stringify({ ...valid, series: [{ ...valid.series[0], Id: '../invalid' }] }),
    JSON.stringify({ ...valid, series: [{ ...valid.series[0], UserData: { IsFavorite: false } }] }),
    JSON.stringify({ ...valid, pages: 999999 }), JSON.stringify({ ...valid, more: 'false' })]) {
    values.set(key, bad)
    assert.equal(read(), undefined)
    assert.equal(values.has(key), false)
  }
  save({ ...sample(), series: [{ Id: 'x', Type: 'Series', Name: '长'.repeat(10000) }] })
  assert.equal(values.size, 0)
  t.mock.method(sessionStorage, 'setItem', () => { throw Error('quota') })
  assert.doesNotThrow(() => save(sample()))
  assert.equal(read(), undefined)
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw Error('disabled') } })
  assert.doesNotThrow(() => save(sample()))
  assert.equal(read(), undefined)
})
