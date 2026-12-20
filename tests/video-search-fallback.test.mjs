import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

const hook = registerHooks({
  resolve(id, ctx, next) {
    if (ctx.parentURL?.endsWith('.ts') && id.startsWith('.') && !id.endsWith('.ts')) return next(id + '.ts', ctx)
    return next(id, ctx)
  },
})
const { searchSite } = await import('../src/modules/video/sites.ts')
hook.deregister()

const site = { id: 93, name: '🎬天涯资源', api_url: 'https://tyyszy.com/api.php/provide/vod', timeout_ms: 6000 }

test('采集站返回纯文本暂不支持搜索时改用联想搜索并补全详情', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input)
    calls.push(url)
    if (url.pathname.endsWith('/api.php/provide/vod') && url.searchParams.get('wd')) {
      return new Response('暂不支持搜索', { status: 200, headers: { 'content-type': 'text/html;charset=utf-8' } })
    }
    if (url.pathname === '/index.php/ajax/suggest') {
      return new Response(
        '{"code":1,"list":['
          + '{"id":649753004081217731,"name":"庆余年","pic":"https://img.example/a.jpg"},'
          + '{"id":66719,"name":"庆余年之少年风流","pic":"https://img.example/b.jpg"}]}',
      )
    }
    if (url.searchParams.get('ac') === 'videolist') {
      assert.equal(url.searchParams.get('ids'), '649753004081217731,66719')
      return Response.json({
        list: [
          {
            vod_id: 66719,
            vod_name: '庆余年之少年风流',
            vod_pic: 'https://img.example/b2.jpg',
            vod_remarks: '更新至10集',
            vod_year: '2024',
            vod_class: '古装',
          },
        ],
      })
    }
    throw new Error('unexpected url ' + url)
  })

  const items = await searchSite(site, '庆余年')
  assert.equal(calls[0].searchParams.get('wd'), '庆余年')
  assert.equal(calls[1].pathname, '/index.php/ajax/suggest')
  assert.equal(calls[1].searchParams.get('wd'), '庆余年')
  assert.equal(calls[1].origin, 'https://tyyszy.com')
  assert.equal(calls[2].searchParams.get('ac'), 'videolist')
  assert.deepEqual(items, [
    {
      siteId: 93,
      siteName: '🎬天涯资源',
      vodId: '649753004081217731',
      name: '庆余年',
      pic: 'https://img.example/a.jpg',
      remarks: null,
      year: null,
      category: null,
    },
    {
      siteId: 93,
      siteName: '🎬天涯资源',
      vodId: '66719',
      name: '庆余年之少年风流',
      pic: 'https://img.example/b2.jpg',
      remarks: '更新至10集',
      year: '2024',
      category: '古装',
    },
  ])
})

test('JSON 里的暂不支持搜索提示同样走联想搜索，空结果不请求详情', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input)
    calls.push(url)
    if (url.searchParams.get('ac') === 'list') return Response.json({ code: 0, msg: '暂不支持搜索' })
    if (url.pathname === '/index.php/ajax/suggest') return Response.json({ code: 1, list: [] })
    throw new Error('unexpected url ' + url)
  })

  assert.deepEqual(await searchSite(site, '找不到的片'), [])
  assert.deepEqual(calls.map(u => u.pathname), ['/api.php/provide/vod', '/index.php/ajax/suggest'])
})

test('详情补齐失败仍返回联想搜索结果', async t => {
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input)
    if (url.pathname === '/index.php/ajax/suggest') {
      return Response.json({ list: [{ id: 42, name: '狂飙', pic: 'https://img.example/c.jpg' }] })
    }
    if (url.searchParams.get('ac') === 'list') return new Response('暂不支持搜索')
    return new Response('', { status: 502 })
  })

  const items = await searchSite(site, '狂飙')
  assert.deepEqual(items, [
    {
      siteId: 93,
      siteName: '🎬天涯资源',
      vodId: '42',
      name: '狂飙',
      pic: 'https://img.example/c.jpg',
      remarks: null,
      year: null,
      category: null,
    },
  ])
})

test('中转地址按内层采集站域名走联想搜索', async t => {
  const hits = []
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input)
    hits.push(url)
    const inner = url.searchParams.get('url')
    if (inner && new URL(inner).searchParams.get('wd')) return new Response('暂不支持搜索')
    if (inner && new URL(inner).searchParams.get('ac') === 'videolist') return Response.json({ list: [] })
    if (url.pathname === '/index.php/ajax/suggest') {
      return Response.json({ list: [{ id: 7, name: '示例' }] })
    }
    throw new Error('unexpected url ' + url)
  })

  const items = await searchSite(
    { id: 1, name: '中转站', api_url: 'https://relay.example/api?url=https://cms.example/api.php/provide/vod' },
    '示例',
  )
  assert.equal(hits[0].hostname, 'relay.example')
  assert.equal(hits[1].origin, 'https://cms.example')
  assert.equal(items.length, 1)
  assert.equal(items[0].vodId, '7')
})

test('正常采集站只发一次主搜索请求', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input)
    calls.push(url)
    return Response.json({ list: [{ vod_id: 1, vod_name: '正常结果' }] })
  })

  const items = await searchSite(site, '正常')
  assert.equal(calls.length, 1)
  assert.equal(items[0].name, '正常结果')
})

test('其他接口错误不触发联想搜索', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async input => {
    calls.push(new URL(input))
    return new Response('', { status: 503 })
  })

  await assert.rejects(() => searchSite(site, '错误'), /HTTP 503/)
  assert.equal(calls.length, 1)
})
