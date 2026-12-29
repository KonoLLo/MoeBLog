import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { loadModule } from './load-module.mjs'

const { secondsFromTicks, trackPlayback } = await loadModule('@/features/emby/progress.ts')

function setup(t, method = 'DirectStream', report = async () => {}, stopEncoding = async () => {}) {
  const video = Object.assign(new EventTarget(), {
    currentTime: 30.25, duration: 120, paused: false, muted: false, ended: false, volume: 0.456, playbackRate: 1,
  })
  const plan = {
    method, source: { Id: 'version' }, sessionId: 'session', audio: 2, subtitle: -1,
    url: 'https://example.invalid/stream?api_key=private',
  }
  const calls = []
  const client = {
    report(event, data) {
      calls.push([event, data])
      return report(event, data)
    },
    stopEncoding: t.mock.fn(stopEncoding),
  }
  const failed = t.mock.fn()
  const stop = trackPlayback(client, plan, 'movie', video, failed)
  function fire(event, state = {}) {
    Object.assign(video, state)
    video.dispatchEvent(new Event(event))
  }
  return { calls, fire, stop, failed, stopEncoding: client.stopEncoding }
}

test('Emby 续播时间从 ticks 换算成秒，忽略缺失和无效值', () => {
  assert.equal(secondsFromTicks(302_500_000), 30.25)
  for (const value of [undefined, null, 0, -123, Infinity, NaN]) assert.equal(secondsFromTicks(value), 0)
})

test('直连从首次 playing 开始，暂停、跳转、恢复和倍速变化立即同步，停止后移除监听', async t => {
  const { calls, fire, stop, stopEncoding } = setup(t)
  for (const event of ['play', 'seeked', 'timeupdate', 'pause']) fire(event)
  assert.equal(calls.length, 0)
  fire('playing')
  fire('playing')
  assert.deepEqual(calls, [['start', {
    ItemId: 'movie', MediaSourceId: 'version', PlaySessionId: 'session', PlayMethod: 'DirectStream',
    AudioStreamIndex: 2, SubtitleStreamIndex: -1, CanSeek: true, PositionTicks: 302_500_000,
    IsPaused: false, IsMuted: false, VolumeLevel: 46, PlaybackRate: 1, EventName: undefined,
  }]])
  fire('pause', { paused: true, currentTime: 51 })
  fire('seeked', { currentTime: 10.5 })
  fire('play', { paused: false, muted: true })
  fire('ratechange', { playbackRate: 1.5 })
  assert.deepEqual(calls.slice(1).map(([event, data]) => [event, data.EventName, data.IsPaused, data.PositionTicks]), [
    ['progress', 'Pause', true, 510_000_000],
    ['progress', 'TimeUpdate', true, 105_000_000],
    ['progress', 'Unpause', false, 105_000_000],
    ['progress', 'PlaybackRateChange', false, 105_000_000],
  ])
  const pending = stop()
  assert.equal(stop(), pending)
  await pending
  for (const event of ['playing', 'pause', 'seeked', 'ended']) fire(event)
  assert.equal(calls.length, 6)
  assert.equal(calls[5][0], 'stop')
  assert.equal(calls[5][1].IsMuted, true)
  assert.equal(calls[5][1].PlaybackRate, 1.5)
  assert.equal(stopEncoding.mock.callCount(), 0)
  assert.doesNotMatch(JSON.stringify(calls), /api_key|private/)
})

test('普通进度至少间隔十秒，上一次未完成或视频暂停时不重复上报', async t => {
  let now = 0
  t.mock.method(Date, 'now', () => now)
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  const { calls, fire, stop } = setup(t, 'DirectStream', async event => {
    if (event === 'progress') await pending
  })
  fire('playing')
  now = 9999
  fire('timeupdate')
  assert.equal(calls.length, 1)
  now = 10000
  fire('timeupdate')
  now = 20000
  fire('timeupdate')
  assert.equal(calls.length, 2)
  finish()
  await setImmediate()
  fire('timeupdate')
  assert.equal(calls.length, 3)
  fire('pause', { paused: true })
  await setImmediate()
  now = 40000
  fire('timeupdate')
  assert.equal(calls.length, 4)
  assert.equal(calls.at(-1)[1].EventName, 'Pause')
  await stop()
})

test('转码自然结束按总时长上报，结束与手动停止共用一次清理', async t => {
  const { calls, fire, stop, stopEncoding } = setup(t, 'Transcode')
  fire('playing')
  fire('ended', { ended: true, currentTime: 119.7 })
  assert.equal(calls.at(-1)[0], 'stop')
  assert.equal(calls.at(-1)[1].PlayMethod, 'Transcode')
  assert.equal(calls.at(-1)[1].PositionTicks, 1_200_000_000)
  await stop()
  await stop()
  assert.equal(calls.length, 2)
  assert.equal(stopEncoding.mock.callCount(), 1)
  assert.deepEqual(stopEncoding.mock.calls[0].arguments, ['session'])
})

test('加载中取消不伪造观看记录，仍释放已分配的转码会话', async t => {
  for (const method of ['DirectStream', 'Transcode']) {
    const { calls, stop, stopEncoding, fire } = setup(t, method)
    await stop()
    fire('playing')
    assert.equal(calls.length, 0)
    assert.equal(stopEncoding.mock.callCount(), method === 'Transcode' ? 1 : 0)
  }
})

test('同步失败只提醒一次，继续上报并保留有效进度，清理失败不阻止退出', async t => {
  const fail = async () => { throw new Error('连接中断') }
  const { calls, fire, failed, stop, stopEncoding } = setup(t, 'Transcode', fail, fail)
  fire('playing')
  await setImmediate()
  assert.equal(failed.mock.callCount(), 1)
  fire('seeked', { currentTime: 76 })
  fire('pause', { currentTime: NaN, paused: true })
  await stop()
  assert.deepEqual(calls.map(([event]) => event), ['start', 'progress', 'progress', 'stop'])
  assert.equal(calls.at(-1)[1].PositionTicks, 760_000_000)
  assert.equal(failed.mock.callCount(), 1)
  assert.equal(stopEncoding.mock.callCount(), 1)
})
