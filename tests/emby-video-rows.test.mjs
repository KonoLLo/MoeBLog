import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { historyRows, shelfRows } = await loadModule('web/src/features/emby/videoRows.ts')
const { seasonLookups } = await loadModule('web/src/features/emby/seriesGroups.ts')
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

test('同名的分季影库条目只占一张卡，汇总未看集数并保留每季的原始入口', () => {
  const s1 = { ...series, UserData: { UnplayedItemCount: 13 } }
  const s2 = { ...series, Id: 's2', UserData: { UnplayedItemCount: 12 } }
  const other = { ...series, Name: '独立剧', Id: 'another' }
  const favorites = [s2, other, s1]
  assert.deepEqual(seasonLookups(favorites), [s2, s1])
  const seasons = new Map([['s', [{ IndexNumber: 0 }, { IndexNumber: 1 }]], ['s2', [{ Name: 'Season 2' }]]])
  const rows = shelfRows(favorites, new Map(), [], seasons)
  assert.deepEqual(rows.map(row => row.name), ['海岛', '独立剧'])
  assert.equal(rows[0].status, 'want')
  assert.equal(rows[0].summary, '2 季 · 25 集未看')
  assert.equal(rows[0].emby, s1)
  assert.deepEqual(rows[0].seasons.map(({ label, item }) => [label, item.emby]), [['第 1 季', s1], ['第 2 季', s2]])
  assert.equal(shelfRows([s1], new Map(), [], seasons)[0].summary, '13 集未看')
})

test('合并后的追剧保留当前季的下一集和最近观看，所有季都完成才算已看完', () => {
  const s1 = { ...series, Name: '海岛 第一季', UserData: { Played: true, UnplayedItemCount: 0 } }
  const s2 = { ...series, Name: '海岛 S02', Id: 's2', UserData: { UnplayedItemCount: 12 } }
  const progress = { ...episode, SeriesId: s2.Id, ParentIndexNumber: 2 }
  const next = new Map([['s2', { ...progress, IndexNumber: 2 }]])
  assert.deepEqual(seasonLookups([s1, s2]), [])
  const [row] = shelfRows([s1, s2], next, historyRows([progress, second]))
  assert.equal(row.name, '海岛')
  assert.equal(row.emby, s2)
  assert.equal(row.status, 'watching')
  assert.equal(row.resume, '第 2 季 · 第 1 集 · 上次到 01:05')
  assert.equal(row.pct, 25)
  assert.equal(row.summary, '2 季 · 下一集 · 第 2 季 · 第 2 集')
  assert.equal(shelfRows([s1, s2], new Map(), [])[0].status, 'watching')
  assert.equal(shelfRows([s1, { ...s2, UserData: { Played: true } }], new Map(), [])[0].status, 'finished')
})

test('不同作品、同季不同版本和第一季身份不明的同名剧不误合并', () => {
  const a = { ...series, ProviderIds: { Tmdb: '100' } }
  const b = { ...a, Id: 'b', ProviderIds: { Tmdb: '200' } }
  const lists = new Map([['s', [{ IndexNumber: 1 }]], ['b', [{ IndexNumber: 2 }]]])
  assert.deepEqual(seasonLookups([a, b]), [])
  assert.equal(shelfRows([a, b], new Map(), [], lists).length, 2)
  assert.equal(shelfRows([series, b], new Map(), []).length, 2)
  assert.equal(shelfRows([series, { ...b, Name: '海岛第二季', ProductionYear: 1990 }], new Map(), []).length, 2)
  lists.set('b', [{ IndexNumber: 1 }])
  assert.equal(shelfRows([series, b], new Map(), [], lists).length, 2)
})

test('影库缺季号时以相同作品编号或相同封面识别分部，不猜测未知进度', () => {
  for (const info of [{ ImageTags: { Primary: 'cover' } }, { ProviderIds: { Tvdb: '42' } }]) {
    const a = { ...series, ...info, UserData: { Played: true } }
    const b = { ...series, ...info, Id: 'b', UserData: { UnplayedItemCount: 3 } }
    const [row] = shelfRows([a, b], new Map(), [])
    assert.equal(row.status, 'watching')
    assert.equal(row.emby, b)
    assert.equal(row.summary, '2 个分部')
    assert.deepEqual(row.seasons.map(part => part.label), ['分部 1', '分部 2'])
  }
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
