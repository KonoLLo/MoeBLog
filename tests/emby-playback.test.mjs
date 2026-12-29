import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { negotiate } = await loadModule('@/features/emby/playback.ts')
const { EmbyClient } = await loadModule('@/features/emby/client.ts')
const source = {
  Id: 'main', Container: 'mp4', Name: '原版', SupportsDirectStream: true, SupportsTranscoding: true,
  Path: '/private/movie.mp4', TranscodingUrl: 'https://other.invalid/playlist.m3u8',
  DirectStreamUrl: 'https://other.invalid/movie.mp4',
  DefaultAudioStreamIndex: 1, DefaultSubtitleStreamIndex: 4,
  MediaStreams: [
    { Type: 'Video', Index: 0, Codec: 'h264', Height: 1080 },
    { Type: 'Audio', Index: 1, Codec: 'aac', IsDefault: true },
    { Type: 'Audio', Index: 2, Codec: 'aac' },
    { Type: 'Subtitle', Index: 4, Codec: 'ass', IsTextSubtitleStream: true, DeliveryUrl: 'https://other.invalid/sub.vtt' },
    { Type: 'Subtitle', Index: 6, Codec: 'pgssub', IsTextSubtitleStream: false },
  ],
}

async function setup(t, sources = [source]) {
  const signal = new AbortController().signal
  const client = new EmbyClient({ enabled: true, url: 'https://media.example/prefix' }, () => {})
  globalThis.document = {
    createElement: () => ({ canPlayType: type => type.startsWith('video/mp4; codecs="avc1.') ? 'probably' : '' }),
  }
  t.after(() => { delete globalThis.document })
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.origin, 'https://media.example')
    if (url.pathname === '/prefix/emby/Users/AuthenticateByName') {
      return Response.json({ User: { Id: 'user' }, AccessToken: 'test-token' })
    }
    calls.push([url.pathname, options.method, JSON.parse(options.body)])
    return Response.json({ PlaySessionId: 'session', MediaSources: sources })
  })
  await client.login('viewer', 'test', signal)
  return { calls, play: (choice = {}) => negotiate(client, '42', choice, signal) }
}

test('只查询当前条目一次，优先浏览器能播的高画质版本，字幕和视频均走绑定地址', async t => {
  const low = { ...source, Id: 'low', MediaStreams: [{ Type: 'Video', Index: 0, Codec: 'h264', Height: 720 }] }
  const hevc = { ...source, Id: '4k', MediaStreams: [{ Type: 'Video', Index: 0, Codec: 'hevc', Height: 2160 }] }
  const { calls, play } = await setup(t, [low, hevc, source])
  const plan = await play()
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].slice(0, 2), ['/prefix/emby/Items/42/PlaybackInfo', 'POST'])
  assert.equal(calls[0][2].UserId, 'user')
  assert.equal(plan.sources.length, 3)
  assert.equal(plan.method, 'DirectStream')
  assert.equal(plan.source.Id, 'main')
  assert.doesNotMatch(JSON.stringify(plan.sources), /private|other\.invalid/)
  assert.equal(plan.audio, 1)
  assert.equal(plan.subtitle, 4)
  const url = new URL(plan.url)
  assert.equal(url.origin + url.pathname, 'https://media.example/prefix/emby/Videos/42/stream.mp4')
  assert.equal(url.searchParams.get('Static'), 'true')
  assert.equal(url.searchParams.get('MediaSourceId'), 'main')
  assert.equal(url.searchParams.get('PlaySessionId'), 'session')
  assert.equal(url.searchParams.get('api_key'), 'test-token')
  assert.equal(plan.subtitleUrl, 'https://media.example/prefix/emby/Videos/42/main/Subtitles/4/Stream.vtt?api_key=test-token')
  assert.equal((await play({ sourceId: '4k' })).method, 'Transcode')
})

test('兼容播放或选非默认音轨时启用 Emby HLS，文本字幕单独请求并可关闭', async t => {
  const { play } = await setup(t)
  const plan = await play({ sourceId: 'main', audio: 2, subtitle: 4 })
  const url = new URL(plan.url)
  assert.equal(plan.method, 'Transcode')
  assert.equal(url.origin + url.pathname, 'https://media.example/prefix/emby/Videos/42/master.m3u8')
  assert.equal(url.searchParams.get('PlaySessionId'), plan.sessionId)
  assert.ok(url.searchParams.get('DeviceId'))
  assert.equal(url.searchParams.get('AudioStreamIndex'), '2')
  assert.equal(url.searchParams.get('EnableAutoStreamCopy'), 'true')
  assert.equal(url.searchParams.has('SubtitleStreamIndex'), false)
  assert.match(plan.subtitleUrl, /Stream\.vtt\?/)
  const forced = await play({ compatible: true, subtitle: -1 })
  assert.equal(forced.method, 'Transcode')
  assert.equal(forced.subtitle, -1)
  assert.equal(forced.subtitleUrl, undefined)
})

test('图形字幕只在手动选择后烧录，缺少转码权限时明确提示', async t => {
  const { play } = await setup(t, [
    { ...source, DefaultSubtitleStreamIndex: 6 },
    { ...source, Id: 'blocked', SupportsTranscoding: false },
  ])
  assert.equal((await play()).method, 'DirectStream')
  const plan = await play({ sourceId: 'main', subtitle: 6 })
  assert.equal(plan.method, 'Transcode')
  assert.equal(plan.subtitleUrl, undefined)
  const params = new URL(plan.url).searchParams
  assert.equal(params.get('SubtitleMethod'), 'Encode')
  assert.equal(params.get('SubtitleStreamIndex'), '6')
  assert.equal(params.get('EnableAutoStreamCopy'), 'false')
  await assert.rejects(play({ sourceId: 'blocked', subtitle: 6 }), /图形字幕需要/)
})

test('失效的版本和轨道不会误播其他内容，取消时不再发请求', async t => {
  const { play } = await setup(t)
  await assert.rejects(play({ sourceId: 'gone' }), /版本/)
  await assert.rejects(play({ audio: 6 }), /音轨/)
  await assert.rejects(play({ subtitle: 1 }), /字幕/)
  await assert.rejects(negotiate({}, '42', {}, AbortSignal.abort()), { name: 'AbortError' })
})

test('账号首选音轨与文件默认音轨不同时走 HLS，切回文件默认音轨可直连', async t => {
  const { play } = await setup(t, [{ ...source, DefaultAudioStreamIndex: 2 }])
  const preferred = await play()
  assert.equal(preferred.method, 'Transcode')
  assert.equal(new URL(preferred.url).searchParams.get('AudioStreamIndex'), '2')
  assert.equal((await play({ audio: 1 })).method, 'DirectStream')
})

test('无播放权限、条目已移除、请求取消时不生成媒体地址', async () => {
  const controller = new AbortController()
  const play = post => negotiate({ post }, '42', {}, controller.signal)
  await assert.rejects(play(async () => ({ ErrorCode: 'NotAllowed' })), /权限/)
  await assert.rejects(play(async () => ({ MediaSources: [] })), /没有可用/)
  await assert.rejects(play(async () => {
    controller.abort()
    return { MediaSources: [source] }
  }), { name: 'AbortError' })
})
