import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { parseSubtitles, attachSubtitles, externalPlayback } = await loadModule('@/features/video/videoExtras.ts')

test('本地 SRT 和 WebVTT 解析保留多行文字，忽略样式、注释、无效时间和标签', () => {
  assert.deepEqual(parseSubtitles('\ufeff1\r\n00:01:02,005 --> 00:01:03,100\r\n<i>你好</i>\r\n世界<img src=x>\r\n'), [
    { start: 62.005, end: 63.1, text: '你好\n世界' },
  ])
  assert.deepEqual(parseSubtitles('WEBVTT\n\nNOTE 注释\n00:00.000 --> 00:01.100\n忽略\n\n编号\n00:02.5 --> 00:05.000 align:start\n第二行\n\n00:09.00 --> 00:08.00\n时间错误'), [
    { start: 2.5, end: 5, text: '第二行' },
  ])
  assert.throws(() => parseSubtitles('00:60.5 --> 00:65.0\n无效'), /有效字幕/)
  assert.throws(() => parseSubtitles('00:00.0 --> 00:01.0\n测试\n\n'.repeat(15001)), /15000/)
})

test('偏移按原始时间计算，提前不显示已结束的字幕，换播放器后只清理自己的轨道', t => {
  const original = globalThis.VTTCue
  t.after(() => { if (original) globalThis.VTTCue = original; else delete globalThis.VTTCue })
  globalThis.VTTCue = class {
    constructor(start, end, text) { Object.assign(this, { start, end, text }) }
  }
  function mockVideo() {
    const nodes = new Set(['embedded'])
    return Object.assign(new EventTarget(), {
      nodes,
      appendChild(node) { nodes.add(node) },
      ownerDocument: {
        createElement(tag) {
          assert.equal(tag, 'track')
          return {
            dataset: {}, remove() { nodes.delete(this) },
            track: { cues: [], addCue(cue) { this.cues.push(cue) } },
          }
        },
      },
    })
  }
  const cues = parseSubtitles('00:00.0 --> 00:01.0\n甲\n\n00:01.0 --> 00:04.0\n乙')
  const first = mockVideo()
  const detach = attachSubtitles(first, cues, -2)
  const track = Array.from(first.nodes)[1].track
  assert.equal(track.mode, 'showing')
  track.mode = 'hidden'
  first.dispatchEvent(new Event('leavepictureinpicture'))
  assert.equal(track.mode, 'showing')
  track.mode = 'disabled'
  first.dispatchEvent(new Event('leavepictureinpicture'))
  assert.equal(track.mode, 'disabled')
  assert.deepEqual(track.cues.map(c => ({ ...c })), [{ start: 0, end: 2, text: '乙' }])
  detach()
  assert.equal(track.mode, 'disabled')
  track.mode = 'hidden'
  first.dispatchEvent(new Event('leavepictureinpicture'))
  assert.equal(track.mode, 'hidden')
  assert.deepEqual([...first.nodes], ['embedded'])
  const next = mockVideo()
  const close = attachSubtitles(next, cues, 0.5)
  assert.deepEqual(Array.from(next.nodes)[1].track.cues.map(c => c.start), [0.5, 1.5])
  close()
  assert.equal(next.nodes.size, 1)
})

test('外部播放器只接收当前直链，保留签名参数，未知平台只提供复制', () => {
  const url = 'https://cdn.example.com/1.m3u8?q=x%2By&id=2'
  assert.equal(externalPlayback(url, 'Windows NT').players[0].href, 'potplayer://' + url)
  assert.equal(externalPlayback(url, 'Macintosh').players[0].href, 'iina://weblink?url=' + encodeURIComponent(url))
  assert.match(externalPlayback(url, 'Macintosh', 5).players[0].href, /^vlc-x-callback:/)
  assert.equal(externalPlayback(url + '#Intent;package=other;end', 'Linux Android').players[0].href,
    'intent://cdn.example.com/1.m3u8?q=x%2By&id=2#Intent;scheme=https;package=org.videolan.vlc;end')
  assert.deepEqual(externalPlayback(url, 'Unknown'), { url, players: [] })
})

test('拒绝本地地址、其他协议、凭据、控制字符和代理链接', () => {
  for (const url of [
    'javascript:alert(1)', 'file:///tmp/a', '//cdn.example.com/a', 'http://127.1/a', 'http://[::1]/',
    'https://example.com@localhost/', 'https://user@cdn.example.com/', 'https://example.com/\nabc',
    'https://example.com/%0d%0A', 'https://example.com/%22', 'https://example.com/proxy/stream/key',
  ]) assert.deepEqual(externalPlayback(url, 'Windows NT'), { url: '', players: [] }, url)
})
