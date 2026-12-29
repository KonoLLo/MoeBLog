import test from 'node:test'
import assert from 'node:assert/strict'
import { loadModule } from './load-module.mjs'

const { videoFormat, mediaType, canRetryViaProxy, playbackMetrics, startPosition, rangeLabel } =
  await loadModule('@/features/video/videoPlayback.ts')
const { filterHlsResponse } = await loadModule('@/features/video/hlsAdFilter.ts')
const { rank, rememberQuality, probeStream } = await loadModule('@/features/video/videoQuality.ts')
const { resolvePlayUrl } = await loadModule('./src/modules/video/sites.ts')

test('DASH 直链保留参数且不抓取播放页，间接地址只解析一次', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response('<video src="/series/main.mpd?part=2"></video>'))
  const url = 'https://media.example.com/series/main.mpd?part=2'
  assert.equal(await resolvePlayUrl(url, ''), url)
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(await resolvePlayUrl('https://media.example.com/play/2', ''), url)
  assert.equal(fetch.mock.callCount(), 1)
})

test('手动直测只读取两级 HLS 清单和首个分片的指定范围', async t => {
  const host = 'https://media.example.com/'
  const requests = []
  const media = {
    'main.m3u8': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nlow.m3u8\nhigh.m3u8',
    'low.m3u8': '#EXTM3U\n#EXTINF:4,\nfirst.ts\n#EXTINF:4,\nsecond.ts',
    'first.ts': 'sample',
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const name = url.slice(host.length)
    requests.push([name, init.headers.Range])
    return Object.defineProperty(new Response(media[name]), 'url', { value: url })
  })
  await probeStream(host + 'main.m3u8', new AbortController().signal)
  assert.deepEqual(requests, [['main.m3u8', undefined], ['low.m3u8', undefined], ['first.ts', 'bytes=0-131071']])
})

test('按直链路径判断格式，查询和片段不误选，DASH 不请求 HLS 代理', () => {
  for (const [path, format, mime] of [
    ['a.MPD?x=1#t', 'dash', 'application/dash+xml'],
    ['a.m3u8?x=.mpd', 'hls', 'application/x-mpegurl'],
    ['1.m4v', 'file', 'video/mp4'],
    ['1.webm#start', 'file', 'video/webm'],
    ['a.mp4?q=x', 'file', 'video/mp4'],
  ]) {
    const url = 'https://media.example/' + path
    assert.equal(videoFormat(url), format)
    assert.equal(mediaType(url), mime)
    assert.equal(canRetryViaProxy(format, 'direct', true), format !== 'dash')
    assert.equal(canRetryViaProxy(format, 'proxy', true), false)
    assert.equal(canRetryViaProxy(format, 'direct', false), false)
  }
  assert.equal(videoFormat('https://media.example/play?file=.mp4'), 'unknown')
})

test('Shaka 过滤器保留非 HLS 字节，兼容内置规则和用户定义的清单规则', () => {
  const encode = text => new TextEncoder().encode(text)
  const raw = '#EXTM3U\n#EXTINF:3,\n/ads/spot.ts\n#EXTINF:6,\nep.ts\n#EXT-X-ENDLIST\n'
  const read = bytes => new TextDecoder().decode(bytes)
  const res = { data: encode(raw).buffer }
  filterHlsResponse(res)
  assert.equal(read(res.data), '#EXTM3U\n#EXTINF:6,\nep.ts\n#EXT-X-ENDLIST\n')
  const custom = { data: encode(raw) }
  filterHlsResponse(custom, 'function run(raw){return raw.replace("ep.ts","custom.ts")}')
  assert.match(read(custom.data), /custom\.ts/)
  for (const text of ['<MPD/>', '#EXTM3U\n#EXT-X-MAP:URI="init"\n' + raw, '#EXTM3U\n#EXTINF:3,\n/ads/a.ts']) {
    const data = encode(text)
    const response = { data }
    filterHlsResponse(response)
    assert.equal(response.data, data)
  }
})

test('片源声明、实际尺寸和缓冲分开显示，分辨率及 PQ 不能当成杜比视界', () => {
  for (const codec of ['dvh1.05.07', 'dvhe.08.06', 'dav1.10.01']) {
    assert.equal(rangeLabel(codec, 'PQ'), 'Dolby Vision')
  }
  assert.equal(rangeLabel('hvc1.1.6.L93.B0', 'PQ'), 'HDR · PQ')
  assert.equal(rangeLabel('avc1'), '')
  const video = {
    videoWidth: 3840, videoHeight: 2160, currentTime: 22,
    buffered: { length: 2, start: i => [0, 20][i], end: i => [3, 26.2][i] },
    getVideoPlaybackQuality: () => ({ droppedVideoFrames: 2, totalVideoFrames: 100 }),
  }
  const fields = playbackMetrics(video, { codec: 'hvc1', bitrate: 8000000 })
  assert.equal(fields.视频编码, 'hvc1')
  assert.equal(fields.片源标注, undefined)
  const text = Object.values(fields).join(' ')
  assert.match(text, /3840 × 2160/)
  assert.match(text, /8\.00 Mbps/)
  assert.match(text, /4\.2 秒/)
  assert.match(text, /2 \/ 100/)
  assert.doesNotMatch(text, /Dolby|HDR|NaN/)
})

test('换源和续播优先用断点，直播、不合规片头不强制 seek', () => {
  assert.equal(startPosition(360, 20, 90), 20)
  assert.equal(startPosition(360, 0, 90), 90)
  assert.equal(startPosition(10, 0, 90), 0)
  assert.equal(startPosition(Infinity, 25, 30), 0)
})

test('本机播放记录影响推荐顺序，画质优先也不会让失败线路插队', t => {
  const records = new Map()
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: k => records.get(k) ?? null, setItem: (k, v) => records.set(k, v),
  } })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  const sample = { ms: 1000, stalls: 0, kbps: 5000, height: 720, failed: false }
  rememberQuality('A', sample)
  rememberQuality('B', { ...sample, height: 2160, stalls: 1 })
  assert.ok(rank('B', 20, '', 'quality') < rank('A', 20, '', 'quality'))
  assert.ok(rank('B', 20, '', 'smooth') > rank('A', 20, '', 'smooth'))
  rememberQuality('B', { ...sample, failed: true, height: 2160 })
  assert.ok(rank('B', 20, '', 'quality') > rank('A', 20, '', 'quality'))
})
