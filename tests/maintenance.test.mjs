import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { runInNewContext } from 'node:vm'
import { filterAdsFromM3U8 } from '../web/src/lib/hlsAdFilter.ts'

test('HLS preserves valid discontinuities and sequence number even when filtering adjacent ads', () => {
  const lines = [
    '#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-DISCONTINUITY-SEQUENCE:8',
    '#EXTINF:8,', 'part-one.ts', '#EXT-X-DISCONTINUITY', '#EXTINF:8,',
    'https://cdn.example/ad/commercial.ts', '#EXT-X-DISCONTINUITY',
    '#EXTINF:8,', 'part-two.ts', '#EXT-X-ENDLIST',
  ]
  assert.equal(filterAdsFromM3U8(lines.join('\n')), lines.filter((_, i) => i !== 6 && i !== 7).join('\n'))
  const original = lines.filter((_, i) => i !== 6 && i !== 7).join('\n')
  assert.equal(filterAdsFromM3U8(original), original)
  const complex = [lines.slice(0, -1), [...lines, '#EXT-X-KEY:METHOD=AES-128,URI="key"'],
    [...lines, '#EXT-X-BYTERANGE:1024'], [...lines, '#EXT-X-PART:DURATION=1,URI="part"']]
  for (const items of complex) assert.equal(filterAdsFromM3U8(items.join('\n')), items.join('\n'))
  const allAds = '#EXTM3U\n#EXTINF:1,\n/ad/a.ts\n#EXT-X-ENDLIST'
  assert.equal(filterAdsFromM3U8(allAds), allAds)
})

test('GBA frame validates parent origin/source, accepts only a File, and releases ROM URL', () => {
  const html = readFileSync(new URL('../public/gba-frame.html', import.meta.url), 'utf8')
  const source = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]
  assert.ok(source)
  const children = [], sent = [], revoked = [], listeners = {}
  let urls = 0
  const origin = 'https://example.test'
  const parent = { postMessage(...args) { sent.push(args) } }
  const window = { addEventListener(type, listener) { listeners[type] = listener } }
  const game = { innerHTML: '' }
  runInNewContext(source, {
    parent, window, location: { origin }, File,
    URL: { createObjectURL(file) { assert.ok(file instanceof File); return 'blob:' + origin + '/' + ++urls }, revokeObjectURL(url) { revoked.push(url) } },
    document: { getElementById: () => game, createElement: () => ({}), body: { appendChild(child) { children.push(child) } } },
  })
  assert.equal(sent[0][1], origin)
  const message = (source, from, data) => listeners.message({ source, origin: from, data })
  const file = new File(['sample'], 'demo.gba')
  const rom = { type: 'rom', file }
  message(parent, 'https://evil.test', rom)
  message({}, origin, rom)
  message(parent, origin, { type: 'rom', url: 'https://remote.test/rom.gba' })
  message(parent, origin, { type: 'rom', file: new File(['x'], 'bad.txt') })
  assert.equal(urls, 0)
  message(parent, origin, { type: 'gba-ping' })
  assert.equal(sent.length, 2)
  message(parent, origin, rom)
  message(parent, origin, rom)
  assert.equal(urls, 1)
  assert.equal(children[0].src, 'https://cdn.emulatorjs.org/4.2.3/data/loader.js')
  listeners.pagehide({ persisted: true })
  assert.equal(revoked.length, 0)
  listeners.pagehide({ persisted: false })
  assert.deepEqual(revoked, ['blob:' + origin + '/1'])
})

test('探针拒绝过于频密或导致离线误判的间隔，并可安全接受120秒', { skip: process.platform !== 'linux' }, () => {
  const agent = new URL('../public/monitor/agent.sh', import.meta.url)
  execFileSync('bash', ['-n', agent.pathname])
  const temp = mkdtempSync(join(tmpdir(), 'moe-probe-'))
  try {
    const capture = join(temp, 'called')
    writeFileSync(join(temp, 'curl'), '#!/bin/sh\nprintf "%s" "$*" > "$PROBE_CAPTURE"\n', { mode: 0o755 })
    const env = { ...process.env, PATH: temp + ':' + process.env.PATH, PROBE_CAPTURE: capture }
    const args = [agent.pathname, '--url', 'https://example.invalid', '--token', 'test-only', '--once', '--interval']
    for (const interval of ['0', '30', '59', '121', '99999999999999999', 'invalid']) {
      const result = spawnSync('bash', [...args, interval], { env, encoding: 'utf8' })
      assert.equal(result.status, 1, interval)
      assert.match(result.stderr, /60–120/)
    }
    const valid = spawnSync('bash', [...args, '120'], { env, timeout: 10000, encoding: 'utf8' })
    assert.equal(valid.status, 0, valid.stderr || String(valid.error ?? ''))
    const report = readFileSync(capture, 'utf8')
    assert.match(report, /example\.invalid\/api\/monitor\/report/)
    assert.match(report, /"interval_sec":120/)
    const payload = JSON.parse(report.match(/--data (\{.*\})$/s)[1])
    const memTotal = Number(readFileSync('/proc/meminfo', 'utf8').match(/^MemTotal:\s+(\d+)/m)[1]) * 1024
    assert.equal(payload.mem_total, memTotal)
    assert.ok(payload.mem_used >= 0 && payload.mem_used <= memTotal)
    assert.ok(payload.disk_total > 0 && payload.disk_used <= payload.disk_total)
  } finally { rmSync(temp, { recursive: true, force: true }) }
})
