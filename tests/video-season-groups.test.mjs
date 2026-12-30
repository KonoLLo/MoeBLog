import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { splitSeason, groupPublicSeasons, selectedSeason } = await loadModule('@/features/video/seasonGroups.ts')

function saved(name, patch = {}) {
  return Object.freeze({
    name, vodId: name, siteName: '小站', siteId: 1, year: '', pic: null, group: '',
    episodeCount: 12, newEpisodes: 0, status: 'want', addedAt: 1, updatedAt: 1, ...patch,
  })
}

const none = () => 0

test('片名只拆末尾的明确季号，保留语言和版本', () => {
  for (const [name, title, number] of [
    ['  彻夜之歌 第 02 季 ', '彻夜之歌', 2],
    ['星空第十季', '星空', 10],
    ['星空 第十二季', '星空', 12],
    ['星空第三十季', '星空', 30],
    ['星空第九十九季', '星空', 99],
    ['星空S02', '星空', 2],
    ['The Show - Season 2', 'The Show', 2],
    ['星空 [s０３]', '星空', 3],
    ['星空（第十季）粤语版', '星空粤语版', 10],
    ['星空第二季（国语版）', '星空（国语版）', 2],
    ['星空 S02 普通话版', '星空 普通话版', 2],
    ['星空导演剪辑版 第一季', '星空导演剪辑版', 1],
  ]) assert.deepEqual(splitSeason(name), { title, number })
  for (const title of ['星空2', '星空 第二部', '星空第0季', '星空S00', '星空第一季 第二季',
    '星空第十十季', '星空第二季剧场版', '星空 S02E03', 'BOSS02', 'Season 2', '第二季']) {
    assert.deepEqual(splitSeason(title), { title })
  }
})

test('合并卡保留首次出现的位置，按季号排序，进度选最近观看，原始对象不变', () => {
  const late = saved('星空第十季', { year: '2026', newEpisodes: 2 })
  const lone = saved('电影')
  const first = saved('星空第一季', { year: '2018', episodeCount: 13, status: 'finished' })
  const current = saved('星空 S02', { year: '2021', newEpisodes: 1, status: 'watching', pic: 'two' })
  const items = Object.freeze([late, lone, current, first])
  const times = new Map([[current, 300], [late, 100], [first, 200]])
  const result = groupPublicSeasons(items, item => times.get(item) || 0)
  assert.equal(result.length, 2)
  assert.equal(result[1], lone)
  assert.deepEqual(result[0], {
    ...current, name: '星空', episodeCount: 37, newEpisodes: 3, status: 'watching',
    seasons: [{ label: '第 1 季', item: first }, { label: '第 2 季', item: current }, { label: '第 10 季', item: late }],
  })
  assert.equal(result[0].seasons[1].item, current)
  assert.equal(selectedSeason(result[0]), current)
  assert.equal(selectedSeason(result[0], first.vodId), first)
  assert.equal(selectedSeason(result[0], 'removed'), current)
  assert.equal(selectedSeason(result[1]), lone)
  assert.equal(current.name, '星空 S02')
})

test('唯一未标季号的首部只与明确第二季配对，同名同季重复时不猜版本', () => {
  const base = saved('星空')
  const one = saved('星空第一季')
  const two = saved('星空第二季')
  const three = saved('星空第三季')
  const [group] = groupPublicSeasons([two, base, three], none)
  assert.deepEqual(group.seasons.map(entry => entry.item), [base, two, three])
  for (const items of [[base, one], [base, three], [one, two, saved('星空 S02')],
    [saved('星空', { year: '2026' }), saved('星空第二季', { year: '2019' })],
    [base, saved('星空', { vodId: '另版' }), two], [two]]) {
    const result = groupPublicSeasons(items, none)
    assert.equal(result.length, items.length)
    items.forEach((item, index) => assert.equal(result[index], item))
  }
  const separate = groupPublicSeasons([two, base, one], none)
  assert.equal(separate.length, 2)
  assert.equal(separate[1], base)
  assert.deepEqual(separate[0].seasons.map(entry => entry.item), [one, two])
})

test('站点、语言、版本相互独立，单季不改名', () => {
  const dubbed = saved('星空第二季（国语版）')
  const original = saved('星空第一季')
  const cantonese = saved('星空第一季（粤语版）')
  const otherSite = saved('星空第二季', { siteId: 2 })
  const cut = saved('星空剪辑版第二季')
  const first = saved('星空第一季（国语版）')
  const result = groupPublicSeasons([dubbed, original, cantonese, otherSite, cut, first], none)
  assert.deepEqual(result.slice(1), [original, cantonese, otherSite, cut])
  assert.equal(result[0].name, '星空（国语版）')
  assert.deepEqual(result[0].seasons.map(entry => entry.item), [first, dubbed])
})

test('主卡依次优先最近看过、在看、有更新、最早未完播的季，只有全部完播才算已看完', () => {
  const first = saved('星空', { status: 'finished' })
  const second = saved('星空S02')
  const fresh = saved('星空S03', { newEpisodes: 1 })
  const watching = saved('星空S04', { status: 'watching' })
  const all = [fresh, watching, first, second]
  assert.equal(groupPublicSeasons(all, item => item === second ? 200 : 0)[0].vodId, second.vodId)
  assert.equal(groupPublicSeasons(all, none)[0].vodId, watching.vodId)
  const [newest] = groupPublicSeasons([second, fresh], none)
  assert.equal(newest.vodId, fresh.vodId)
  assert.equal(newest.status, 'want')
  const [partial] = groupPublicSeasons([first, second], none)
  assert.equal(partial.vodId, second.vodId)
  assert.equal(partial.status, 'watching')
  const [finished] = groupPublicSeasons([saved('星空S02', { status: 'finished' }), first], none)
  assert.equal(finished.vodId, first.vodId)
  assert.equal(finished.status, 'finished')
})
