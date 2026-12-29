import test from 'node:test'
import assert from 'node:assert/strict'
import { loadModule } from './load-module.mjs'

const { useEmbyEpisodes } = await loadModule('web/src/features/emby/useEmbyEpisodes.ts')
const episode = n => ({
  Id: String(n), Name: '第 ' + n + ' 集', Type: 'Episode', IndexNumber: n,
  SeriesId: 'show', SeasonId: 'season', UserData: { PlaybackPositionTicks: n * 1e7 },
})

function fixture(count, handle) {
  const calls = []
  const rows = Array.from({ length: count }, (_, i) => episode(i + 1))
  const client = {
    userId: 'test',
    async get(path, params, signal) {
      calls.push({ path, params, signal })
      if (handle) await handle(calls.length)
      if (path.startsWith('/Users/')) return rows[0]
      const offset = params.StartItemId ? Number(params.StartItemId) - 1 : params.StartIndex
      return { Items: rows.slice(offset, offset + params.Limit), TotalRecordCount: rows.length }
    },
  }
  return { client, calls }
}

test('电影只保留当前项，无任何选集或播放信息请求', async () => {
  const { client, calls } = fixture(0)
  const movie = { Id: 'movie', Type: 'Movie', Name: '电影' }
  const queue = useEmbyEpisodes(client, movie)
  await queue.load()
  await queue.more()
  assert.equal(await queue.next(), false)
  assert.deepEqual(queue.items.value, [movie])
  assert.equal(queue.current.value, movie)
  assert.equal(calls.length, 0)
})

test('自动加载当前季首批，保留初始进度，按下标切换，页尾才请求下一批', async () => {
  const { client, calls } = fixture(26)
  const initial = { ...episode(2), UserData: { PlaybackPositionTicks: 100e7 } }
  const queue = useEmbyEpisodes(client, initial)
  assert.equal(queue.busy.value, true)
  assert.equal(queue.current.value, initial)
  assert.deepEqual(queue.items.value, [initial])
  await queue.load()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/Shows/show/Episodes')
  assert.equal(calls[0].params.SeasonId, 'season')
  assert.equal(queue.items.value.length, 24)
  assert.equal(queue.items.value[1], initial)
  assert.equal(queue.hasMore.value, true)
  assert.equal(queue.select(1), false)
  assert.equal(queue.select(-1), false)
  assert.equal(queue.select(23), true)
  assert.equal(await queue.next(), true)
  assert.equal(queue.current.value.Id, '25')
  assert.equal(calls[1].params.StartIndex, 24)
  assert.equal(queue.items.value.length, 26)
  assert.equal(queue.hasMore.value, false)
  assert.equal(await queue.next(), true)
  assert.equal(await queue.next(), false)
  assert.equal(queue.current.value.Id, '26')
  assert.equal(calls.length, 2)
})

test('初始请求和追加失败都保留当前集，重试仅请求失败页', async () => {
  const { client, calls } = fixture(29, n => {
    if (n === 1 || n === 3) throw Error('private-media-url')
  })
  const queue = useEmbyEpisodes(client, episode(24))
  await queue.load()
  assert.ok(queue.error.value)
  assert.doesNotMatch(queue.error.value, /private-media-url/)
  assert.equal(queue.items.value[0].Id, '24')
  await queue.load()
  assert.equal(queue.error.value, '')
  assert.equal(await queue.next(), false)
  assert.equal(queue.items.value.length, 24)
  assert.equal(queue.current.value.Id, '24')
  assert.ok(queue.error.value)
  await queue.load()
  assert.equal(queue.error.value, '')
  assert.equal(queue.items.value.length, 29)
  assert.deepEqual(calls.map(call => call.params.StartIndex), [0, 0, 24, 24])
})

test('追加中的下一集与手动加载合并请求，后续手动选择优先', async () => {
  let release
  const { client, calls } = fixture(48, n => n === 2 && new Promise(resolve => { release = resolve }))
  const queue = useEmbyEpisodes(client, episode(24))
  await queue.load()
  const next = queue.next()
  const sameBatch = queue.more()
  assert.equal(calls.length, 2)
  queue.select(4)
  release()
  await sameBatch
  assert.equal(await next, false)
  assert.equal(queue.current.value.Id, '5')
  assert.equal(queue.items.value.length, 48)
  assert.equal(queue.hasMore.value, false)
})

test('超长剧从中间续播只请求当前集附近，不跨空档跳集', async () => {
  const { client, calls } = fixture(800)
  const queue = useEmbyEpisodes(client, episode(700))
  await queue.load()
  assert.equal(queue.items.value.at(-1).Id, '700')
  assert.equal(await queue.next(), true)
  assert.equal(calls[1].params.StartItemId, '700')
  assert.equal(queue.current.value.Id, '701')
  assert.equal(await queue.next(), true)
  assert.equal(queue.current.value.Id, '702')
  assert.equal(calls.length, 2)
  queue.select(23)
  assert.equal(await queue.next(), true)
  assert.equal(queue.current.value.Id, '25')
  assert.equal(calls[2].params.StartIndex, 24)
})

test('续播缺少系列和季时仅补查一次当前集，不取整季播放信息', async () => {
  const { client, calls } = fixture(3)
  const queue = useEmbyEpisodes(client, { Id: '1', Type: 'Episode', Name: '第一集' })
  await queue.load()
  assert.equal(queue.series.value, 'show')
  assert.equal(await queue.next(), true)
  assert.equal(queue.current.value.Id, '2')
  assert.deepEqual(calls.map(call => call.path), ['/Users/test/Items/1', '/Shows/show/Episodes'])
})

test('手选其他集后，过期的续播位置请求失败不影响当前选集', async () => {
  let fail
  const { client, calls } = fixture(100, n => n === 2 && new Promise((_, reject) => { fail = reject }))
  const queue = useEmbyEpisodes(client, episode(70))
  await queue.load()
  const pending = queue.next()
  queue.select(23)
  fail(new Error('obsolete'))
  assert.equal(await pending, false)
  assert.equal(queue.error.value, '')
  assert.equal(await queue.next(), true)
  assert.equal(queue.current.value.Id, '25')
  assert.equal(calls[2].params.StartIndex, 24)
})
