import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { historyRows, shelfRows } = await loadModule('web/src/features/emby/videoRows.ts')
const { mixVideoRows } = await loadModule('web/src/features/video/mixVideoRows.ts')
const { browse } = await loadModule('web/src/features/emby/catalog.ts')
const series = { Type: 'Series', Id: 's', Name: '海岛', ProductionYear: 2024 }
const episode = {
  Type: 'Episode', Id: 'e1', SeriesId: 's', SeriesName: series.Name, Name: '海风',
  ParentIndexNumber: 1, IndexNumber: 1, RunTimeTicks: 260e7,
  UserData: { PlaybackPositionTicks: 65e7, LastPlayedDate: '2026-02-03T12:00:00Z' },
}
const second = { ...episode, Id: 'e2', IndexNumber: 2, UserData: { LastPlayedDate: '2026-02-02T12:00:00Z' } }
const movie = { Type: 'Movie', Id: 'm', Name: series.Name, UserData: { Played: true } }
const video = { Type: 'Video', Id: 'v', Name: series.Name, UserData: { LastPlayedDate: 'bad date' } }

test('历史按时间降序取同剧最近一集，日期缺失或无效时保留服务端顺序', () => {
  const dated = { ...movie, Id: 'd', UserData: { LastPlayedDate: '2026-02-03T15:00:00+08:00' } }
  const items = Object.freeze([second, video, dated, movie, episode, { ...movie }])
  const rows = historyRows(items)
  assert.deepEqual(rows.map(row => row.key), ['emby:s', 'emby:d', 'emby:v', 'emby:m'])
  assert.deepEqual(rows[0], {
    key: 'emby:s', title: '海岛', sub: '第 1 季 · 第 1 集 · 上次到 01:05',
    progress: 25, site: 'Emby', at: Date.parse(episode.UserData.LastPlayedDate), emby: episode,
  })
  assert.equal(rows[0].emby, episode)
  assert.equal(rows[2].at, 0)
  assert.equal(rows[3].at, 0)
  assert.equal(rows[3].progress, 100)
  assert.equal(rows[3].sub, '电影 · 已看完')
})

test('无剧集标识时按条目区分，进度优先使用续播位置，百分比始终在 0 到 100 之间', () => {
  const rows = historyRows([
    { ...episode, SeriesId: undefined, UserData: { Played: true, PlaybackPositionTicks: 130e7 } },
    { ...second, SeriesId: undefined, UserData: { PlayedPercentage: 13.6 } },
    { ...video, UserData: { PlayedPercentage: -5 } },
    { ...movie, UserData: { PlayedPercentage: 120 } },
    { ...movie, Id: 'n', UserData: { PlayedPercentage: NaN } },
  ])
  assert.deepEqual(rows.map(row => row.progress), [50, 14, 0, 100, 0])
})

test('追剧按剧集标识关联上次观看和下一集，优先显示下一集的季集号', () => {
  const other = { ...series, Id: 'other', UserData: { UnplayedItemCount: 9 } }
  const rows = shelfRows([series, other], new Map([['s', second]]), historyRows([movie, episode]))
  assert.deepEqual(rows[0], {
    key: 'emby:s', name: '海岛', year: '2024', status: 'watching', summary: '下一集 · 第 1 季 · 第 2 集',
    resume: '第 1 季 · 第 1 集 · 上次到 01:05', pct: 25, emby: series,
  })
  assert.equal(rows[0].emby, series)
  assert.equal(rows[1].resume, '')
  assert.equal(rows[1].summary, '9 集未看')
  assert.equal(rows[1].status, 'want')
})

test('单集完播不等于全剧完播，有新集或剩余集时仍为在看', () => {
  const recent = historyRows([{ ...episode, UserData: { Played: true } }])
  function status(UserData, next = new Map(), history = []) {
    return shelfRows([{ ...series, UserData }], next, history)[0].status
  }
  assert.equal(status({}), 'want')
  assert.equal(status({ PlayCount: 1 }), 'watching')
  assert.equal(status({ PlayedPercentage: 99.9 }), 'watching')
  assert.equal(status({ Played: true }), 'finished')
  assert.equal(status({ UnplayedItemCount: 0 }), 'finished')
  assert.equal(status({ PlayedPercentage: 100 }), 'finished')
  assert.equal(status({}, new Map(), recent), 'watching')
  assert.equal(status({ Played: true, UnplayedItemCount: 1 }), 'watching')
  assert.equal(status({ Played: true }, new Map([['s', second]])), 'watching')
})

test('两个来源同页可见，追加 Emby 追剧时不改变之前的页码和顺序', () => {
  const local = Array.from({ length: 42 }, (_, i) => 'local' + i)
  const remote = Array.from({ length: 26 }, (_, i) => 'emby' + i)
  const first = mixVideoRows(local, remote.slice(0, 24))
  assert.deepEqual(first.slice(0, 4), ['local0', 'emby0', 'local1', 'emby1'])
  assert.deepEqual(mixVideoRows(local, remote), [...first, 'emby24', 'emby25'])
  assert.deepEqual(mixVideoRows([], remote), remote)
  assert.deepEqual(mixVideoRows(local, []), local)
})

test('从追剧播放返回时一次刷新已经加载的两批，兼容没有总数的影库', async () => {
  const signal = new AbortController().signal
  const items = Array.from({ length: 48 }, (_, i) => ({ ...series, Id: 's' + i }))
  const calls = []
  const client = { userId: 'owner', async get(path, query) {
    calls.push([query.StartIndex, query.Limit, query.IsFavorite])
    return { Items: items.slice(query.StartIndex, query.StartIndex + query.Limit) }
  } }
  const reload = () => browse(client, '', '', 1, signal, true, 2)
  const full = await reload()
  assert.equal(full.items.length, 48)
  assert.equal(full.hasNext, true)
  items.splice(26)
  const partial = await reload()
  assert.equal(partial.items.length, 26)
  assert.equal(partial.hasNext, false)
  await assert.rejects(browse(client, '', '', 1, signal, true, 0))
  assert.deepEqual(calls, [[0, 48, true], [0, 48, true]])
})
