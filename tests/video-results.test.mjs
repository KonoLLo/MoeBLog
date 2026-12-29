import test from 'node:test'
import assert from 'node:assert/strict'
import { loadModule } from './load-module.mjs'

const { filterResults, resultOptions } = await loadModule('@/features/video/videoResults.ts')
const { VideoLineQueue } = await loadModule('@/features/video/videoLines.ts')
const { readKeywords, suggestKeywords, updateKeywords } = await loadModule('@/features/video/videoKeywords.ts')
const { rememberEdition, resumeEpisode, resumeTarget, resumeCandidates, matchesDuration } = await loadModule('@/features/video/videoResume.ts')
const { savedVideoEdition } = await loadModule('./shared/media/videoEdition.ts')

const rows = [
  { name:'星空', year:'2026', category:'动画', siteId:1, siteName:'甲', vodId:'A', pic:'A' },
  { name:'星空 高清', year:'2026', category:'电影', siteId:2, siteName:'乙', vodId:'B', pic:'B' },
  { name:'星空', year:'2001', category:'电影', siteId:3, siteName:'丙', vodId:'C' },
  { name:'星空', year:'2026', category:'电影', siteId:2, siteName:'乙', vodId:'D', pic:'D' },
]
const filters = {merge:true, site:'', category:'', year:''}
test('搜索筛选在同名合并前进行，展开显示同站不同条目，重试不会重复条目', () => {
  const options = resultOptions(rows)
  assert.deepEqual(options.years.map(o=>o.value), ['', '2026', '2001'])
  assert.equal(options.sites.length, 4)
  assert.equal(options.categories.length, 3)
  assert.equal(filterResults(rows, '星空', filters).length, 2)
  const selected = filterResults(rows, '星空', {...filters, site:2, category:'电影', year:'2026'})
  assert.equal(selected[0].pic, 'B')
  assert.deepEqual(selected[0].sources.map(s=>s.siteId), [2])
  assert.equal(filterResults(rows, '星空', {...filters, site:1, category:'电影'}).length, 0)
  assert.equal(filterResults([...rows,...rows], '星空', {...filters,merge:false}).length, 4)
})

test('视频搜索建议只读取本地记录，限制条数、去重、匹配和逐项删除', () => {
  let value = '{'
  globalThis.localStorage = { getItem:()=>value, setItem:(_,v)=>{value=v} }
  try {
    assert.deepEqual(readKeywords(), [])
    let list = []
    for (let i=1;i<=21;i++) list = updateKeywords(list, '星空' + i)
    list = updateKeywords(list, ' 星空２０ ')
    assert.equal(list.length, 20)
    assert.equal(suggestKeywords(list, '').length, 6)
    assert.deepEqual(suggestKeywords(list, '20'), ['星空２０'])
    assert.deepEqual(readKeywords(), list)
    updateKeywords(list, '星空20', true)
    assert.equal(readKeywords().length, 19)
    assert.equal(suggestKeywords(readKeywords(), '20').length, 0)
  } finally { delete globalThis.localStorage }
})

test('先查两个详情，后续同名结果和已查过的站点不会重复发起请求', () => {
  const q = new VideoLineQueue()
  q.add(rows.slice(0,3))
  assert.deepEqual(q.take().map(x=>x.vodId), ['A','B'])
  q.add(rows)
  assert.equal(q.remaining,2)
  assert.deepEqual(q.take().map(x=>x.vodId), ['C','D'])
  assert.equal(q.remaining,0)
})

const film = { ...rows[0], actors:'李甲,王乙', language:'普通话', episodes:[{name:'01'}, {name:'02'}] }
const item = { title:'星空', episode:'第2集', position_sec:300, duration_sec:1500, edition:rememberEdition(film) }
test('原条目兼容旧进度，跨源时核对标题、季、年、语言、主演、集数和唯一集号', () => {
  const other = {...film, siteId:2, vodId:'b', language:'国语'}
  assert.equal(resumeEpisode({...item,edition:undefined}, film, true),1)
  assert.equal(resumeEpisode({...item,edition:undefined}, other, false),-1)
  assert.equal(resumeEpisode({...item,duration_sec:0}, other, false),-1)
  assert.equal(resumeEpisode(item, other, false),1)
  for (const diff of [{name:'星空 第二季'},{year:'2001'},{actors:'吴丙'},{language:'粤语'}, {episodes:[{name:'02'}]}, {episodes:[{name:'02'},{name:'2'}]}]) {
    assert.equal(resumeEpisode(item,{...other,...diff},false), -1)
  }
  assert.equal(resumeEpisode(item,{...film, name:'另一个片名'},true),-1)
  const groups = filterResults(rows, '星空', filters).reverse()
  assert.equal(resumeCandidates(item, groups)[0].siteId,1)
  assert.equal(resumeCandidates({...item,title:'星空第三季'}, groups).length,0)
})

test('详情续播逐条判断原站和条目，跨站备用线路必须核对版本和片长', () => {
  const progress = { ...item, video_id: film.vodId }
  const legacy = { ...progress, edition: undefined }
  const alt = { ...film, siteId: film.siteId + 1 }
  assert.deepEqual(resumeTarget(legacy, film, film.siteId), { index: 1, expectedDuration: undefined })
  assert.equal(resumeTarget(legacy, alt, film.siteId), undefined)
  assert.equal(resumeTarget(legacy, { ...film, vodId: 'another' }, film.siteId), undefined)
  assert.equal(resumeTarget(progress, { ...alt, actors: '吴丙' }, film.siteId), undefined)
  assert.deepEqual(resumeTarget(progress, alt, film.siteId), { index: 1, expectedDuration: 1500 })
})

test('片长误差最多 2% 且不超过半分钟，续播元数据仅保留规定字段', () => {
  assert.equal(matchesDuration(1500,1529), true)
  assert.equal(matchesDuration(1500,1540), false)
  assert.equal(matchesDuration(50,52), false)
  assert.equal(matchesDuration(5000,5031), false)
  assert.equal(matchesDuration(1500,Infinity), false)
  assert.equal(matchesDuration(0,0), false)
  assert.deepEqual(savedVideoEdition({...item.edition, url:'discard'}), item.edition)
  assert.equal(savedVideoEdition({...item.edition, count:-1}), undefined)
  assert.equal(savedVideoEdition({...item.edition, actors:'人'.repeat(201)}), undefined)
})
