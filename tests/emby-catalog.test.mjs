import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { libraries, resumeItems, browse, itemDetail, seasons, episodes, timeLabel } =
  await loadModule('web/src/features/emby/catalog.ts')

const signal = new AbortController().signal
const movie = { Id: '12', Name: '北海', Type: 'Movie', MediaSources: [{ Id: '12-a' }] }
const series = { Id: '88', Name: '海岛', Type: 'Series' }
const season = { Id: '89', Name: '第二季', Type: 'Season', IndexNumber: 2 }
const episode = {
  Id: '90', Name: '重逢', Type: 'Episode', SeriesName: series.Name, IndexNumber: 3,
  ParentIndexNumber: 2, RunTimeTicks: 5400e7, UserData: { PlaybackPositionTicks: 3723e7 },
}

function mockClient(...responses) {
  const calls = []
  return {
    userId: 'u_1', calls,
    async get(path, params, requestSignal) {
      calls.push({ path, params })
      assert.equal(requestSignal, signal)
      return responses.shift()
    },
  }
}

test('影库只展示视频媒体库，继续观看保留单集信息和服务端进度', async () => {
  const library = { Id: 'A', Type: 'CollectionFolder', Name: '剧场', CollectionType: 'tvshows' }
  const client = mockClient(
    { Items: [library, { ...library, Id: 'B', CollectionType: 'music' }] },
    { Items: [episode, series, { ...movie, Id: '../' }, movie] },
  )
  assert.deepEqual(await libraries(client, signal), [library])
  assert.deepEqual(await resumeItems(client, signal), [episode, movie])
  assert.deepEqual(client.calls.map(call => call.path), ['/Users/u_1/Views', '/Users/u_1/Items/Resume'])
  assert.equal(client.calls[0].params.IncludeExternalContent, false)
  assert.equal(client.calls[1].params.MediaTypes, 'Video')
  assert.equal(client.calls[1].params.EnableUserData, true)
  assert.equal(timeLabel(episode.UserData.PlaybackPositionTicks), '1:02:03')
  assert.equal(timeLabel(65e7), '01:05')
  for (const empty of [0, undefined, NaN, Infinity, -1]) assert.equal(timeLabel(empty), '')
})

test('按媒体库分页搜索，关键字独立传参，详情保留媒体源', async () => {
  const client = mockClient(
    { Items: [movie, series, episode], TotalRecordCount: 49 },
    { Items: [series] }, movie,
  )
  const page = await browse(client, 'library-1', ' 北海 & 海岛 ', 2, signal)
  assert.deepEqual(page.items, [movie, series])
  assert.equal(page.pages, 3)
  const { path, params } = client.calls[0]
  assert.equal(path, '/Users/u_1/Items')
  assert.equal(params.ParentId, 'library-1')
  assert.equal(params.SearchTerm, '北海 & 海岛')
  assert.equal(params.StartIndex, params.Limit)
  assert.equal(params.Recursive, true)
  assert.equal(params.IncludeItemTypes, 'Movie,Series,Video')
  const first = await browse(client, '', '  ', 1, signal)
  assert.equal(first.hasNext, false)
  assert.equal(client.calls[1].params.SearchTerm, undefined)
  assert.equal(client.calls[1].params.ParentId, undefined)
  assert.equal(client.calls[1].params.StartIndex, 0)
  assert.deepEqual(await itemDetail(client, movie.Id, signal), movie)
  assert.equal(client.calls[2].path, '/Users/u_1/Items/12')
})

test('选季只请求指定季的当前页，无逐集查询，未给总数时允许继续翻页', async () => {
  const client = mockClient(
    { Items: [season, series] },
    { Items: Array.from({ length: 24 }, (_, i) => ({ ...episode, Id: String(90 + i) })) },
  )
  assert.deepEqual(await seasons(client, series.Id, signal), [season])
  const page = await episodes(client, series.Id, season.Id, 3, signal)
  assert.deepEqual(page.items[0], episode)
  assert.equal(page.hasNext, true)
  assert.deepEqual(client.calls.map(call => call.path), ['/Shows/88/Seasons', '/Shows/88/Episodes'])
  const { params } = client.calls[1]
  assert.equal(params.UserId, client.userId)
  assert.equal(params.SeasonId, season.Id)
  assert.equal(params.StartIndex, 2 * params.Limit)
  assert.equal(params.EnableUserData, true)
})

test('无效标识在网络请求前拒绝，错误条目不能进入播放详情', async () => {
  const client = mockClient(series, {})
  for (const id of ['..', 'a/b', 'a?b', '%2E', null]) {
    await assert.rejects(itemDetail(client, id, signal))
    await assert.rejects(browse(client, id, '', 1, signal))
    await assert.rejects(episodes(client, series.Id, id, 1, signal))
  }
  await assert.rejects(libraries({ ...client, userId: '' }, signal))
  await assert.rejects(browse(client, '', '', 0, signal))
  assert.equal(client.calls.length, 0)
  await assert.rejects(itemDetail(client, movie.Id, signal))
  await assert.rejects(resumeItems(client, signal))
})
