import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

const hook = registerHooks({
  resolve(id, ctx, next) {
    if (ctx.parentURL?.endsWith('.ts') && id.startsWith('.') && !id.endsWith('.ts')) return next(id + '.ts', ctx)
    return next(id, ctx)
  },
})
const { default: video } = await import('../src/modules/video/index.ts')
const { searchSite } = await import('../src/modules/video/sites.ts')
hook.deregister()

test('采集站返回的长数字编号保留末位', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(
    '{"list":[{"vod_id":649753004081217731},{"vod_id":"0024"},{"vod_id":71}]}',
  ))
  const items = await searchSite({ id: 1, api_url: 'https://example.org/' }, '云初令')
  assert.deepEqual(items.map(it => it.vodId), ['649753004081217731', '0024', '71'])
})

test('分类按站点编号查询，翻页、切站和清除筛选互不串片', async t => {
  const sites = [1, 2, 3].map(id => ({ id, name: '站' + id, api_url: 'https://example.org/' + id }))
  const env = { CACHE: { get: async () => sites } }
  const get = async url => (await video.request(url, {}, env, { waitUntil() {} })).json()
  const requests = []
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input)
    const params = url.searchParams
    const id = url.pathname.slice(1)
    if (params.get('ac') === 'list') {
      if (id === '3') return new Response('', { status: 503 })
      const row = { type_name: ' 动作片 ', type_id: id + '2' }
      return Response.json({ class: [row, row, { type_name: '错误', type_id: 'bad' }] })
    }
    requests.push([id, params.get('t'), params.get('pg')])
    return Response.json({ list: [
      { vod_id: 1, type_id: id + '2', type_name: '动作片', vod_class: '冒险' },
      { vod_id: 2, type_id: 99, vod_class: '古装' },
    ] })
  })
  const catalog = await get('/categories')
  assert.deepEqual(catalog.categories, [{ site: 1, name: '动作片' }, { site: 2, name: '动作片' }])
  const page = await get('/browse?category=动作片&page=2')
  assert.deepEqual(requests.splice(0), [['1','12','2'], ['2','22','2']])
  assert.deepEqual(page.items.map(it => it.category), ['动作片', '动作片'])
  await get('/browse?site=2&category=动作片')
  assert.deepEqual(requests.splice(0), [['2','22','1']])
  assert.deepEqual((await get('/browse?category=未知')).items, [])
  const all = await get('/browse?site=1')
  assert.deepEqual(requests, [['1',null,'1']])
  assert.equal(all.items[1].category, '古装')
})
