import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { mergeHistory } = await loadModule('@/features/video/videoHistory.ts')
const { matchEpisode, orderedEpisodes } = await loadModule('@/features/video/videoQuality.ts')
const { filterAdsFromM3U8 } = await loadModule('@/features/video/hlsAdFilter.ts')
const { mediaPages, PAGE_SIZE } = await loadModule('@/lib/mediaPages.ts')
const { parseLrc } = await loadModule('@/features/music/timing.ts')
const { swipeStep } = await loadModule('@/features/reader/swipeStep.ts')
const { spreadStart, spreadEnd, adjacentSpread } = await loadModule('@/features/comic/comicReading.ts')

test('合并播放历史保留主动回退的进度，区分站点和分集', () => {
  const latest = { site_name: '甲', video_id: '42', title: '夜航', episode: '01', position_sec: 15, duration_sec: 300 }
  const otherSite = { ...latest, site_name: '乙' }
  const nextEpisode = { ...latest, episode: '02' }
  const older = [{ ...latest, position_sec: 200 }, otherSite, nextEpisode]
  assert.deepEqual(mergeHistory([latest], older), [latest, otherSite, nextEpisode])
})

test('仅反转严格倒序的数字分集，换源遇到同号歧义时不自动选集', () => {
  const first = { name: '第 １ 集' }
  const second = { name: 'EP02' }
  const mixed = [second, { name: '特别篇' }, first]
  assert.deepEqual(orderedEpisodes([second, first]), [first, second])
  assert.deepEqual(orderedEpisodes(mixed), [second, { name: '特别篇' }, first])
  assert.equal(matchEpisode(mixed, '01'), 2)
  assert.equal(matchEpisode([first, { name: 'EP01' }], '01'), -1)
})

test('简单点播过滤广告后保留时间轴边界，直播清单原样返回', () => {
  const header = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n'
  const ad = '#EXTINF:5,\n/ads/1.ts\n'
  const main = '#EXT-X-DISCONTINUITY\n#EXTINF:6,\n/main/2.ts\n'
  const end = '#EXT-X-ENDLIST'
  assert.equal(filterAdsFromM3U8(header + ad + main + end), header + main + end)
  assert.equal(filterAdsFromM3U8(header + ad + main), header + ad + main)
})

test('分页保留溢出项，失败重试从原上游页继续，并去掉跨页重复项', async () => {
  const read = mediaPages(String)
  const { signal } = new AbortController()
  const first = Array.from({ length: PAGE_SIZE }, (_, i) => i)
  const calls = []
  async function load(page) {
    calls.push(page)
    if (page === 1) return { items: [...first, PAGE_SIZE], more: true }
    if (calls.length === 2) throw Error('暂时离线')
    return { items: [PAGE_SIZE, PAGE_SIZE + 1], more: false }
  }
  assert.deepEqual(await read(1, signal, load), { items: first, more: true })
  await assert.rejects(read(2, signal, load), /暂时离线/)
  assert.deepEqual(await read(2, signal, load), { items: [PAGE_SIZE, PAGE_SIZE + 1], more: false })
  assert.deepEqual(calls, [1, 2, 2])
})

test('重置分页后，旧查询的迟到响应不能写入新列表', async () => {
  const read = mediaPages(String)
  const { signal } = new AbortController()
  const old = Promise.withResolvers()
  const stale = read(1, signal, () => old.promise)
  const current = { items: ['新'], more: false }
  assert.deepEqual(await read(1, signal, async () => current), current)
  old.resolve({ items: ['旧'], more: false })
  await assert.rejects(stale, { name: 'AbortError' })
  assert.deepEqual(await read(1, signal, assert.fail, false), current)
})

test('歌词展开同一行的多个时间戳，按时间排序并忽略无效秒数', () => {
  const raw = '[01:02.125][00:05.5] 副歌\r\n[00:60]无效\r\n[00:25.25]间奏'
  assert.deepEqual(parseLrc(raw), [
    { time: 5.5, text: '副歌' },
    { time: 25.25, text: '间奏' },
    { time: 62.125, text: '副歌' },
  ])
})

test('横向翻页随阅读方向切换，忽略短划、斜划和长按拖动', () => {
  assert.equal(swipeStep(-100, 5, 180, 400, false), 1)
  assert.equal(swipeStep(-100, 5, 180, 400, true), -1)
  assert.equal(swipeStep(-20, 0, 180, 400, false), 0)
  assert.equal(swipeStep(-100, 90, 180, 400, false), 0)
  assert.equal(swipeStep(-100, 0, 900, 400, false), 0)
})

test('漫画封面单页时，双页模式保留长图所在页并正确处理最后的单页', () => {
  assert.equal(spreadEnd(0, 6, 2, true), 1)
  assert.equal(spreadStart(2.75, 6, 2, true), 1)
  assert.equal(adjacentSpread(1, 6, 2, -1, true), 0)
  assert.equal(adjacentSpread(3, 6, 2, 1, true), 5)
  assert.equal(spreadEnd(5, 6, 2, true), 6)
})
