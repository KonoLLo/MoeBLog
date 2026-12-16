import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_BANGUMI_PROXY,
  fetchBangumi,
  proxyBangumiCover,
} from '../src/modules/extra/schedule.ts'

test('Bangumi 图片走默认代理的路径形式', () => {
  const origin = 'https://lain.bgm.tv/pic/cover/l/1c/b4/390200_Z9jPp.jpg'
  assert.equal(
    proxyBangumiCover(origin, 'https://livechart.hidekk.cn/'),
    `https://livechart.hidekk.cn/${origin}`,
  )
  assert.equal(
    proxyBangumiCover('https://r.bgm.tv/pic/cover/l/a.jpg', 'https://proxy.example.com'),
    'https://proxy.example.com/https://r.bgm.tv/pic/cover/l/a.jpg',
  )
  assert.equal(
    proxyBangumiCover('https://lain.bgm.tv/pic/cover/l/a.jpg', ''),
    'https://lain.bgm.tv/pic/cover/l/a.jpg',
  )
})

test('非 Bangumi 图片不会被代理包一层', () => {
  const anilist = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/1.jpg'
  assert.equal(proxyBangumiCover(anilist, DEFAULT_BANGUMI_PROXY), anilist)
  assert.equal(proxyBangumiCover('https://lain.bgm.tv/pic/cover/l/a.jpg', DEFAULT_BANGUMI_PROXY).startsWith(DEFAULT_BANGUMI_PROXY + '/https://lain.bgm.tv/'), true)
  assert.equal(proxyBangumiCover(null, DEFAULT_BANGUMI_PROXY), null)
  assert.equal(proxyBangumiCover('not a url', DEFAULT_BANGUMI_PROXY), 'not a url')
})

test('fetchBangumi 默认通过代理请求 /calendar 且封面升级为 https', async () => {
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
    assert.equal(calls[0].url, `${DEFAULT_BANGUMI_PROXY}/calendar`)
    assert.equal(days[0].label, '周一')
    assert.equal(days[0].items[0].cover, 'https://lain.bgm.tv/pic/cover/l/test.jpg')
  } finally {
    globalThis.fetch = originalFetch
  }
})
