import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fetchBangumi, proxyBangumiCover } from '../src/modules/extra/schedule.ts'

test('Bangumi 图片代理的路径形式与留空直连', () => {
  const origin = 'https://lain.bgm.tv/pic/cover/l/1c/b4/390200_Z9jPp.jpg'
  assert.equal(
    proxyBangumiCover(origin, 'https://proxy.example.com/'),
    `https://proxy.example.com/${origin}`,
  )
  assert.equal(
    proxyBangumiCover('https://r.bgm.tv/pic/cover/l/a.jpg', 'https://proxy.example.com'),
    'https://proxy.example.com/https://r.bgm.tv/pic/cover/l/a.jpg',
  )
  assert.equal(proxyBangumiCover('https://lain.bgm.tv/pic/cover/l/a.jpg', ''), 'https://lain.bgm.tv/pic/cover/l/a.jpg')
})

test('非 Bangumi 图片不会被代理包一层', () => {
  const anilist = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/1.jpg'
  const proxy = 'https://proxy.example.com'
  assert.equal(proxyBangumiCover(anilist, proxy), anilist)
  assert.equal(
    proxyBangumiCover('https://lain.bgm.tv/pic/cover/l/a.jpg', proxy),
    'https://proxy.example.com/https://lain.bgm.tv/pic/cover/l/a.jpg',
  )
  assert.equal(proxyBangumiCover(null, proxy), null)
  assert.equal(proxyBangumiCover('not a url', proxy), 'not a url')
})

test('fetchBangumi 留空时直连官方 /calendar 且封面升级为 https', async () => {
  const calls = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init })
    return new Response(
      JSON.stringify([
        {
          weekday: { id: 1, cn: '星期一' },
          items: [
            {
              id: 1,
              name_cn: '测试番',
              images: { large: 'http://lain.bgm.tv/pic/cover/l/test.jpg' },
              url: 'https://bgm.tv/subject/1',
            },
          ],
        },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }
  try {
    const days = await fetchBangumi()
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://api.bgm.tv/calendar')
    assert.equal(days[0].label, '周一')
    assert.equal(days[0].items[0].cover, 'https://lain.bgm.tv/pic/cover/l/test.jpg')

    await fetchBangumi('https://proxy.example.com/')
    assert.equal(calls[1].url, 'https://proxy.example.com/calendar')
  } finally {
    globalThis.fetch = originalFetch
  }
})
