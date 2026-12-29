import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { default: video } = await loadModule('src/modules/video/index.ts')
const { detailSite } = await loadModule('src/modules/video/sites.ts')
const { episodeWindow, relatedVideos } = await loadModule('web/src/features/video/videoDetail.ts')
const { orderedEpisodes } = await loadModule('web/src/features/video/videoQuality.ts')
const site = { id: 3, name: '站点', enabled: 1, api_url: 'https://cms.example/', timeout_ms: 3000 }

test('compact 详情一次拿齐元数据和 DASH 直链，长列表保留，单集签名仍按原索引申请', async t => {
  const links = Array.from({ length: 72 }, (_, i) => '第' + (i + 1) + '集$https://cdn.example/' + i + '.mpd')
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ list: [{
    vod_id: 8, vod_name: '夜航', vod_remarks: '已完结', vod_play_url: links.join('#'),
    vod_area: '中国大陆', vod_lang: '国语', vod_year: '2025', type_name: '剧情',
    vod_actor: '甲,乙', vod_director: '<b>丙</b>', vod_score: '7.5', vod_douban_score: '8.1',
    vod_content: '<p>在海上出发。</p>',
  }] }))
  const env = { STREAM_SECRET: 'test', DB: { prepare: () => ({ all: () => ({ results: [site] }) }) } }
  const get = async query => {
    const res = await video.request('/detail?compact=1&site=3&id=8' + query, {}, env)
    assert.equal(res.status, 200)
    return res.json()
  }
  const { detail } = await get('')
  assert.equal(request.mock.callCount(), 1)
  assert.deepEqual([detail.area, detail.language, detail.year, detail.category], ['中国大陆', '国语', '2025', '剧情'])
  assert.deepEqual([detail.actors, detail.director, detail.score, detail.remarks], ['甲,乙', '丙', 8.1, '已完结'])
  assert.equal(detail.content, '在海上出发。')
  assert.equal(detail.episodes, undefined)
  assert.equal(detail.sources[0].episodes.length, 72)
  assert.equal(detail.sources[0].episodes[71].url, 'https://cdn.example/71.mpd')
  const ep = await get('&line=0&episode=71')
  assert.equal(ep.direct, 'https://cdn.example/71.mpd')
  assert.match(ep.proxy, /^\/proxy\/stream\//)
})

test('简介中的 MPD 保持可播放，文案移除清单地址，缺失字段及非法评分不虚构', async t => {
  const url = 'https://cdn.example/item.mpd?token=test'
  let value
  t.mock.method(globalThis, 'fetch', async () => Response.json({ list: [{
    vod_content: '<p>简短介绍。</p> ' + url, vod_douban_score: '0.0', vod_score: value,
  }] }))
  for (value of [null, 0, '未知', '8分', -2, 11, true, '8.5']) {
    const detail = await detailSite(site, '8')
    assert.equal(detail.episodes[0].url, url)
    assert.equal(detail.content, '简短介绍。')
    assert.equal(detail.score, value === '8.5' ? 8.5 : null)
    assert.equal(detail.area, null)
    assert.equal(detail.director, null)
    assert.equal(detail.season, undefined)
  }
})

test('长剧只展示当前组，按播放器顺序传索引，切集时保留签名所需的源端索引', () => {
  const episodes = orderedEpisodes(Array.from({ length: 50 }, (_, sourceIndex) =>
    ({ name: '第' + (50 - sourceIndex) + '集', sourceIndex })))
  const first = episodeWindow(episodes, 0)
  assert.equal(first.rows.length, 24)
  assert.equal(first.options.length, 3)
  assert.equal(first.rows[0].label, '01')
  const last = episodeWindow(episodes, 2)
  assert.deepEqual(last.rows.map(e => e.i), [48, 49])
  assert.deepEqual(last.rows.map(e => episodes[e.i].sourceIndex), [1, 0])
  assert.equal(episodeWindow(episodes.slice(0, 2), 2).current, 0)
  assert.deepEqual(episodeWindow([], 0).rows, [])
})

test('推荐只复用现有条目，同类优先，忽略当前片、重复项和没有入口的片名', t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('不应请求源站') })
  const detail = { name: '夜航', year: '2025', category: '剧情,冒险', siteId: 3, vodId: '8' }
  const group = (name, category, year = null, vodId = '9') => ({ name, year, category, sources: [{ siteId: 3, vodId }] })
  const list = [
    group('夜航 高清版', '剧情'), group('不同译名', '剧情', '2025', '8'), group('晨星', '纪录片'),
    group('雾岛', '冒险'), group('雾岛 高清版', '冒险'), group('夜航', '剧情', '1991'), { name: '空', sources: [] },
  ]
  assert.deepEqual(relatedVideos(detail, list), [list[3], list[5], list[2]])
  assert.deepEqual(relatedVideos(detail, []), [])
  assert.equal(relatedVideos(detail, Array.from({ length: 100 }, (_, i) => group('影片' + i, '剧情'))).length, 12)
  assert.equal(fetch.mock.callCount(), 0)
})
