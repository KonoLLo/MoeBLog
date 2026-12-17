import test from 'node:test'
import assert from 'node:assert/strict'
import {
  orderedEpisodes,
  episodeLabel,
  matchEpisode,
  targetBuffer,
  probeStream,
} from '../web/src/lib/videoQuality.ts'
test('换源按集标识匹配，避免预告、特别篇和重复集误播', () => {
  const list = ['预告', 'EP003', '第1集', '特别篇'].map((name) => ({ name }))
  assert.equal(matchEpisode(list, '第 03 集'), 1)
  assert.equal(matchEpisode(list, '第2集'), -1)
  assert.equal(matchEpisode(list, '特别篇'), 3)
  assert.equal(matchEpisode([...list, { name: '1' }], '01'), -1)
  assert.equal(matchEpisode([...list, { name: 'EP003' }], 'EP003'), -1)
  assert.equal(targetBuffer(0, 2, 0), 60)
  assert.equal(targetBuffer(120, 0, 0), 120)
})
test('M3U8 直测只读取一个首段', async (t) => {
  const urls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    urls.push(url)
    const data = url.endsWith('m3u8') ? '#EXTM3U\n#EXTINF:1\na.ts\nb.ts' : 'data'
    if (url.endsWith('ts')) assert.equal(init.headers.Range, 'bytes=0-131071')
    const res = new Response(data)
    Object.defineProperty(res, 'url', { value: url })
    return res
  })
  await probeStream('https://example.org/a.m3u8', new AbortController().signal)
  assert.deepEqual(urls, ['https://example.org/a.m3u8', 'https://example.org/a.ts'])
})

test('倒序线路保留原始签名索引和跨线路选集', () => {
  const raw = Array.from({ length: 72 }, (_, i) => ({ name: '第' + (72 - i) + '集', sourceIndex: i }))
  const eps = orderedEpisodes(raw)
  const i = matchEpisode(eps, 'EP65')
  assert.equal(i, 64)
  assert.equal(eps[i].sourceIndex, 7)
  assert.equal(episodeLabel(eps[i + 1].name, i + 1), '66')
  assert.equal(episodeLabel('预告', 0), '预告')
  assert.equal(orderedEpisodes([{ name: '预告' }, ...raw])[1].name, '第72集')
})
test('生产直测拒绝明文分片', async (t) => {
  let count = 0
  t.mock.method(globalThis, 'fetch', async () => {
    count++
    const r = new Response('#EXTM3U\nhttp://example.org/a.ts')
    Object.defineProperty(r, 'url', { value: 'https://example.org/list.m3u8' })
    return r
  })
  await assert.rejects(probeStream('https://example.org/list.m3u8', new AbortController().signal), /直测受限/)
  assert.equal(count, 1)
})
