import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'
import variant from '@jitl/quickjs-wasmfile-release-sync'

const hook = registerHooks({
  resolve(id, ctx, next) {
    if (ctx.parentURL?.endsWith('.ts') && id.startsWith('.') && !id.endsWith('.ts'))
      return next(id + '.ts', ctx)
    return next(id, ctx)
  },
})
const { musicCatalog } = await import('../src/modules/musicCatalog.ts')
const {
  ALL_SOURCES,
  MUSIC_SOURCE_KEY,
  musicSourceOptions,
  pickMusicSources,
  resolveMusicSources,
} = await import('../web/src/music/sources.ts')
const { createDiscovery } = await import('../web/src/music/discovery.ts')
const { fetchKwtingAlbum, isKwtingMeta, kwtingAlbumId } = await import('../web/src/music/kwting.ts')
const { invokePlugin } = await import('../web/src/music/runtime.ts')
const { kuwoMobiUrl, kuwoPreview, relayKuwoDirect } = await import('../web/src/music/relay.ts')
const { songs, mergeTracks, mediaUrl, identity } = await import('../web/src/music/tracks.ts')
const {
  audiobookAlbumKey,
  audiobookProgressKey,
  audiobookTrack,
  findAudiobookChapter,
  rawChapterId,
  readAlbumProgress,
  readChapterPosition,
  saveAudiobookProgress,
} = await import('../web/src/music/progress.ts')
const { default: music, allowed } = await import('../src/modules/music.ts')
const { retryDeadline, mergeCooldown } = await import('../src/lib/musicCooldown.ts')
const { limitedSourcesMessage, isRateLimitedError } = await import('../web/src/music/errors.ts')
const { issueSession } = await import('../src/lib/auth.ts')
hook.deregister()

const engine = await newQuickJSWASMModuleFromVariant(variant)
const emptyLibraries = { cryptoJs: '', bigInt: '' }
const realLibraries = {
  cryptoJs: readFileSync(new URL('../node_modules/crypto-js/crypto-js.js', import.meta.url), 'utf8'),
  bigInt: readFileSync(new URL('../node_modules/big-integer/BigInteger.js', import.meta.url), 'utf8'),
}
const invoke = (code, method = 'go', args = [], relay = async () => ({ status: 200 }), libraries = emptyLibraries) =>
  invokePlugin(engine, libraries, code, method, args, relay)

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)
const HASH_C = 'c'.repeat(64)

test('音乐源目录只接受带校验 hash 的用户导入项，并忽略旧内置项', () => {
  assert.deepEqual(musicCatalog(), [])
  assert.deepEqual(musicCatalog('not json'), [])
  assert.deepEqual(musicCatalog(JSON.stringify({ id: 'x' })), [])

  const longName = '名'.repeat(60)
  const raw = JSON.stringify([
    { id: 'kw', name: '酷我', hash: HASH_A },
    { id: 'qq', name: 'QQ', hash: HASH_B, custom: false },
    { id: 'Bad Id', name: 'bad', hash: HASH_A, custom: true },
    { id: 'short', name: 'bad hash', hash: 'abc', custom: true },
    { id: 'upperhash', name: 'bad hash', hash: HASH_A.toUpperCase(), custom: true },
    {
      id: 'wy',
      name: '  网易云  ',
      hash: HASH_B,
      custom: true,
      authHost: 'music.163.com',
      ignored: true,
    },
    { id: 'fm', name: '   ', hash: HASH_C, custom: true },
    { id: 'long', name: longName, hash: HASH_A, custom: true },
    { id: 'extra', hash: HASH_B, custom: true, authHost: '' },
  ])
  assert.deepEqual(musicCatalog(raw), [
    { id: 'wy', name: '网易云', hash: HASH_B, custom: true, authHost: 'music.163.com' },
    { id: 'fm', name: 'fm', hash: HASH_C, custom: true },
    { id: 'long', name: '名'.repeat(48), hash: HASH_A, custom: true },
    { id: 'extra', name: 'extra', hash: HASH_B, custom: true },
  ])
  assert.deepEqual(
    musicCatalog(raw, 'extra,wy').map((p) => p.id),
    ['extra', 'wy', 'fm', 'long'],
  )
  assert.deepEqual(
    musicCatalog(raw, 'missing').map((p) => p.id),
    ['wy', 'fm', 'long', 'extra'],
  )
})

test('音乐源启用和默认选择支持空列表、全禁用与失效回退提示', () => {
  const sources = [
    { id: 'kw', name: '酷我' },
    { id: 'qq', name: 'QQ 音乐' },
    { id: 'wy', name: '网易云' },
  ]
  assert.equal(MUSIC_SOURCE_KEY, 'music.source')
  assert.equal(ALL_SOURCES, 'all')

  assert.deepEqual(resolveMusicSources(sources, null, 'wy'), {
    sources: [],
    source: ALL_SOURCES,
    notice: '',
    fallback: false,
  })
  assert.deepEqual(resolveMusicSources(sources, {}, undefined).sources, sources)

  const allEnabled = resolveMusicSources(sources, { music_sources: undefined, music_default: 'wy' }, null)
  assert.deepEqual(allEnabled.sources.map((p) => p.id), ['kw', 'qq', 'wy'])
  assert.equal(allEnabled.source, 'wy')
  assert.equal(allEnabled.notice, '')
  assert.equal(allEnabled.fallback, false)

  const selected = resolveMusicSources(sources, { music_sources: 'wy, qq,,unknown', music_default: 'wy' }, 'qq')
  assert.deepEqual(selected.sources.map((p) => p.id), ['qq', 'wy'])
  assert.equal(selected.source, 'qq')
  assert.equal(selected.fallback, false)

  assert.equal(resolveMusicSources(sources, { music_sources: 'wy,qq', music_default: 'wy' }, 'all').source, ALL_SOURCES)
  assert.equal(resolveMusicSources(sources, { music_sources: 'wy,qq', music_default: 'wy' }, '  ').source, 'wy')

  const fallback = resolveMusicSources(sources, { music_sources: 'wy,qq', music_default: 'qq' }, 'kw')
  assert.equal(fallback.source, 'qq')
  assert.equal(fallback.fallback, true)
  assert.equal(fallback.notice, '所选音源「酷我」不可用，已切换到「QQ 音乐」')

  const unknown = resolveMusicSources(sources, { music_sources: 'wy', music_default: 'wy' }, 'gone')
  assert.equal(unknown.source, 'wy')
  assert.equal(unknown.fallback, true)
  assert.match(unknown.notice, /gone/)

  const missingDefault = resolveMusicSources(sources, { music_sources: 'qq,wy', music_default: 'kw' }, 'qq')
  assert.equal(missingDefault.source, 'qq')
  assert.equal(missingDefault.fallback, false)

  const empty = resolveMusicSources(sources, { music_sources: '', music_default: 'wy' }, 'wy')
  assert.deepEqual(empty, { sources: [], source: ALL_SOURCES, notice: '', fallback: false })
  const none = resolveMusicSources(sources, { music_sources: 'kw', music_default: 'kw' }, 'kw')
  assert.equal(none.sources[0].id, 'kw')
  const allDisabled = resolveMusicSources(sources, { music_sources: 'gone' }, 'wy')
  assert.deepEqual(allDisabled.sources, [])
  assert.equal(allDisabled.source, ALL_SOURCES)
  assert.equal(allDisabled.fallback, false)

  assert.deepEqual(musicSourceOptions([]), [])
  assert.deepEqual(musicSourceOptions(selected.sources), [
    { value: ALL_SOURCES, label: '全部音源' },
    { value: 'qq', label: 'QQ 音乐' },
    { value: 'wy', label: '网易云' },
  ])
  assert.equal(pickMusicSources(selected.sources, ALL_SOURCES), selected.sources)
  assert.deepEqual(pickMusicSources(selected.sources, 'wy').map((p) => p.id), ['wy'])
  assert.deepEqual(pickMusicSources(selected.sources, 'missing'), [])
  assert.deepEqual(pickMusicSources([], ALL_SOURCES), [])
})

test('播放地址只允许公网 HTTPS，歌曲解析与聚合保留来源和必要字段', () => {
  assert.equal(
    mediaUrl(' https://m7.music.126.net/a/b.mp3?vuutv=1#part '),
    'https://m7.music.126.net/a/b.mp3?vuutv=1#part',
  )
  assert.equal(mediaUrl('http://cdn5.lizhi.fm/audio/2024/01/02/1_hd.mp3'), 'https://cdn5.lizhi.fm/audio/2024/01/02/1_hd.mp3')
  for (const value of [
    null,
    undefined,
    123,
    {},
    '',
    '   ',
    'javascript:void(0)',
    'ftp://example.com/a.mp3',
    'data:audio/mpeg;base64,AAAA',
    'https://localhost/a.mp3',
    'https://foo.localhost/a.mp3',
    'https://127.0.0.1/a.mp3',
    'https://10.0.0.1/a.mp3',
    'https://172.16.0.1/a.mp3',
    'https://192.168.1.1/a.mp3',
    'https://[::1]/a.mp3',
    'https://[fe80::1]/a.mp3',
    'https://user:pass@example.com/a.mp3',
    'https://example.com:8443/a.mp3',
    '//example.com/a.mp3',
    'https://example.com/' + 'a'.repeat(4080),
  ])
    assert.equal(mediaUrl(value), '', String(value))

  const items = [
    null,
    { id: 1, title: '' },
    { title: '缺 id' },
    {
      id: 0,
      title: '零号',
      artist: '',
      artwork: 'http://example.com/cover.jpg?x=1',
      duration: '12.5',
    },
  ]
  const list = songs('demo', items)
  assert.equal(list.length, 1)
  assert.deepEqual(list[0], {
    name: '零号',
    artist: '未知歌手',
    url: '',
    pic: 'https://example.com/cover.jpg?x=1',
    lrc: '',
    duration: 12.5,
    entries: [{ source: 'demo', item: items[3] }],
  })
  assert.equal(songs('demo', [{ id: 1, title: '无封面', artwork: 'http://127.0.0.1/a.jpg' }])[0].pic, '')
  assert.equal(identity(list[0]), 'demo:0')
  assert.equal(identity({ name: '无来源', artist: '', url: 'https://example.com/a.mp3', pic: '', lrc: '' }), 'https://example.com/a.mp3')

  const track = { id: 1, title: '晴 天', artist: '周杰伦', duration: 266 }
  const merged = mergeTracks([
    ...songs('kw', [track]),
    ...songs('qq', [
      { ...track, id: 2, title: '晴天', duration: 269, artwork: 'https://example.com/a.jpg' },
      { ...track, id: 3, artist: '另一位歌手' },
      { ...track, id: 4, title: '晴天 (Live)' },
      { ...track, id: 5, duration: 270 },
      { ...track, id: 6, title: '晴天', artist: '周杰伦', duration: 266 },
    ]),
    ...songs('kw', [
      { ...track, id: 7, title: '晴天' },
      { ...track, id: 8, title: '晴天', artist: '未知歌手', duration: 266 },
    ]),
  ])
  assert.equal(merged.length, 6)
  assert.deepEqual(merged[0].entries.map((e) => [e.source, e.item.id]), [['kw', 1], ['qq', 2]])
  assert.equal(merged[0].pic, 'https://example.com/a.jpg')
  assert.deepEqual(merged.map((t) => t.entries[0].item.id), [1, 3, 4, 5, 6, 8])
  assert.deepEqual(merged[3].entries.map((e) => [e.source, e.item.id]), [['qq', 5]])
  assert.deepEqual(merged[4].entries.map((e) => [e.source, e.item.id]), [['qq', 6], ['kw', 7]])
  assert.deepEqual(merged[5].entries.map((e) => [e.source, e.item.id]), [['kw', 8]])
})

function memoryStorage() {
  const values = new Map()
  return {
    values,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
  }
}

function audiobookSong(albumId, chapterId, index = 0, total = 30, source = 'ximalaya', field = 'albumId') {
  const item = {
    id: field === 'id' ? String(chapterId) : source + '_song_' + chapterId,
    title: '第' + chapterId + '集',
    [field]: String(albumId),
    index,
    total,
  }
  if (field !== 'id') item.songId = String(chapterId)
  return {
    name: '第' + chapterId + '集',
    artist: '主播',
    url: '',
    pic: 'https://example.com/cover.jpg',
    lrc: '',
    entries: [{ source, item }],
  }
}

test('听书进度按音源、专辑和章节隔离，并兼容旧键读取', () => {
  const store = memoryStorage()
  assert.equal(rawChapterId({ songId: ' kwting_song_12 ' }), '12')
  assert.equal(rawChapterId({ songId: '77', id: 'other' }), '77')
  assert.equal(rawChapterId({ id: ' kwting_song_88 ' }), '88')
  assert.equal(rawChapterId({ id: 'kwting_song_kwting_song_1' }), 'kwting_song_1')
  assert.equal(rawChapterId({}), '')

  assert.equal(audiobookProgressKey('src', 'a/b c', '1/2'), 'chapter.src:a%2Fb%20c:1%2F2')
  assert.equal(audiobookAlbumKey('src', 'a/b c'), 'music.audiobook.src:a%2Fb%20c')
  assert.equal(
    audiobookTrack({ name: '普通歌曲', artist: '歌手', url: 'https://example.com/a.mp3', pic: '', lrc: '' }),
    null,
  )
  assert.equal(audiobookTrack({ ...audiobookSong('1', '1'), name: 'x' }), null)
  const alternate = audiobookSong('100', '5001', 4, 30, 'new-source', '__bookId')
  const track = audiobookTrack(alternate)
  assert.equal(track.source, 'new-source')
  assert.equal(track.albumId, '100')
  assert.equal(track.chapterId, '5001')
  assert.equal(track.key, 'chapter.new-source:100:5001')
  assert.equal(track.albumKey, 'music.audiobook.new-source:100')
  assert.equal(track.legacyKey, 'chapter.new-source:new-source_song_5001')
  assert.equal(track.index, 4)
  assert.equal(track.total, 30)
  const noNumbers = audiobookTrack(audiobookSong('100', '5001', -1, 0, 'src', '__albumId'))
  assert.equal('index' in noNumbers, false)
  assert.equal('total' in noNumbers, false)

  const first = audiobookSong('100', '5001', 4, 30)
  const otherSource = audiobookSong('100', '5001', 4, 30, 'other')
  const otherBook = audiobookSong('200', '5001', 4, 30)
  assert.notEqual(audiobookTrack(first).key, audiobookTrack(otherSource).key)
  assert.notEqual(audiobookTrack(first).albumKey, audiobookTrack(otherBook).albumKey)

  assert.equal(saveAudiobookProgress(first, 12.34, { storage: store, now: 123 }), true)
  assert.equal(store.getItem('chapter.ximalaya:100:5001'), '12.34')
  assert.equal(readChapterPosition(first, store), 12.34)
  assert.equal(readChapterPosition(otherSource, store), 0)
  assert.equal(readChapterPosition(otherBook, store), 0)
  const record = readAlbumProgress('100', store, 'ximalaya')
  assert.deepEqual(record, {
    source: 'ximalaya',
    albumId: '100',
    chapterId: '5001',
    position: 12.34,
    updatedAt: 123,
    name: '第5001集',
    artist: '主播',
    artwork: 'https://example.com/cover.jpg',
    index: 4,
    total: 30,
  })
  assert.equal(readAlbumProgress('200', store, 'ximalaya'), null)
  assert.equal(readAlbumProgress('100', store), null)
  assert.equal(readAlbumProgress('100', store, 'other'), null)
  assert.equal(readAlbumProgress('', store, 'ximalaya'), null)
  assert.equal(readAlbumProgress('100', store, ' '), null)

  assert.equal(saveAudiobookProgress(first, -9, { storage: store, now: 200 }), true)
  assert.equal(readChapterPosition(first, store), 0)
  assert.equal(readAlbumProgress('100', store, 'ximalaya').updatedAt, 200)

  assert.equal(saveAudiobookProgress(first, 99, { storage: store, ended: true }), true)
  assert.equal(readChapterPosition(first, store), 0)
  assert.equal(readAlbumProgress('100', store, 'ximalaya').position, 0)

  store.setItem('chapter.ximalaya:100:5001', '7.25')
  store.setItem('chapter.ximalaya:ximalaya_song_5001', '8.5')
  assert.equal(readChapterPosition(first, store), 7.25)
  store.setItem('chapter.ximalaya:100:5001', '')
  assert.equal(readChapterPosition(first, store), 8.5)

  const legacyStore = memoryStorage()
  legacyStore.setItem('chapter.ximalaya:ximalaya_song_5001', '7.25')
  assert.equal(readChapterPosition(first, legacyStore), 7.25)
  assert.equal(saveAudiobookProgress(first, 8.5, { storage: legacyStore }), true)
  assert.equal(legacyStore.getItem('chapter.ximalaya:100:5001'), '8.5')
  assert.equal(legacyStore.getItem('chapter.ximalaya:ximalaya_song_5001'), '7.25')
  legacyStore.setItem('chapter.ximalaya:100:5001', '-1')
  assert.equal(readChapterPosition(first, legacyStore), 7.25)

  assert.equal(
    saveAudiobookProgress({ name: '普通歌曲', artist: '歌手', url: 'https://example.com/a.mp3', pic: '', lrc: '' }, 3, {
      storage: store,
    }),
    false,
  )
  const brokenStore = {
    getItem: () => null,
    setItem: () => {
      throw Error('quota')
    },
  }
  assert.equal(saveAudiobookProgress(first, 1, { storage: brokenStore }), false)

  store.setItem('music.audiobook.ximalaya:100', JSON.stringify({ ...record, source: 'other' }))
  assert.equal(readAlbumProgress('100', store, 'ximalaya'), null)
  store.setItem('music.audiobook.ximalaya:100', '{broken')
  assert.equal(readAlbumProgress('100', store, 'ximalaya'), null)
  store.setItem(
    'music.audiobook.ximalaya:100',
    JSON.stringify({ ...record, chapterId: '', position: 1 }),
  )
  assert.equal(readAlbumProgress('100', store, 'ximalaya'), null)
})

test('继续收听按音源和章节定位并保留精确秒数', () => {
  const store = memoryStorage()
  const chapter = {
    name: '大苍守夜人-1895章 你老不是正常人',
    artist: '主播',
    url: '',
    pic: 'https://example.com/cover.jpg',
    lrc: '',
    entries: [
      {
        source: 'kws',
        item: {
          id: 'kwting_song_1895',
          title: '大苍守夜人-1895章 你老不是正常人',
          albumId: '41234172',
          index: 1894,
          total: 1925,
        },
      },
    ],
  }
  assert.equal(saveAudiobookProgress(chapter, 83.6, { storage: store, now: 456 }), true)
  const progress = readAlbumProgress('41234172', store, 'kws')
  assert.equal(progress.chapterId, '1895')
  assert.equal(progress.position, 83.6)
  assert.equal(progress.index, 1894)
  assert.equal(progress.total, 1925)
  const rows = [audiobookSong('41234172', '1', 0, 1925, 'kws'), chapter]
  assert.equal(findAudiobookChapter(rows, 'kws', '1895'), 1)
  assert.equal(findAudiobookChapter(rows, 'other', '1895'), -1)
  assert.equal(findAudiobookChapter(rows, 'kws', '1896'), -1)
  assert.equal(findAudiobookChapter(rows, '', '1895'), -1)
  assert.equal(findAudiobookChapter(rows, 'kws', ''), -1)
})

test('听书详情接入内联分页跳转、显式秒数续播与离页保存', () => {
  const nav = readFileSync(new URL('../web/src/components/PageNav.vue', import.meta.url), 'utf8')
  assert.match(nav, /jumpable\?: boolean/)
  assert.match(nav, /parsePageJump/)
  assert.doesNotMatch(nav, /\bpattern=/)
  assert.doesNotMatch(nav, /跳至/)
  assert.match(nav, /class="pg-page"/)
  assert.match(nav, /class="pg-inline"/)
  assert.match(nav, /finishJump\('enter'\)/)
  assert.match(nav, /finishJump\('blur'\)/)
  assert.match(nav, /@keydown\.esc\.prevent\.stop="cancelJump"/)
  const view = readFileSync(new URL('../web/src/views/MusicView.vue', import.meta.url), 'utf8')
  assert.match(view, /:jumpable="isBook"/)
  assert.match(view, /继续收听/)
  assert.match(view, /enqueue\(results\.value, found, progress\.position\)/)
  assert.match(view, /onUnmounted\(\(\) => \{\s*flushMusicProgress\(\)/)
  const player = readFileSync(new URL('../web/src/music/player.ts', import.meta.url), 'utf8')
  assert.match(player, /export function enqueue\(rows: Song\[\], i: number, position\?: number\)/)
  assert.match(player, /resolveTrack\(list\.value\[idx\], 0, position\)/)
})

test('音源能力探测、列表缓存、分页与详情路由兼容新旧插件协议', async () => {
  const calls = []
  const rawMeta = {
    methods: ['search', 7, 'getTopLists', 'getMusicSheetInfo'],
    searchTypes: ['music', 3, 'album'],
    defaultSearchType: 'music',
    name: '测试源',
    platform: 'demo',
    qualities: ['64k', null, '128k'],
    extra: 'ignored',
  }
  const d = createDiscovery(async (id, method, ...args) => {
    calls.push([id, method, ...args])
    if (method === '__meta') return rawMeta
    throw Error('unexpected')
  })
  const [meta1, meta2] = await Promise.all([d.describe('a'), d.describe('a')])
  assert.deepEqual(meta1, {
    methods: ['search', 'getTopLists', 'getMusicSheetInfo'],
    searchTypes: ['music', 'album'],
    defaultSearchType: 'music',
    name: '测试源',
    platform: 'demo',
    qualities: ['64k', '128k'],
  })
  assert.equal(meta1, meta2)
  assert.equal(calls.length, 1)
  assert.equal(await d.describe('a'), meta1)
  assert.equal(calls.length, 1)

  for (const [label, value] of [
    ['null', null],
    ['empty', { methods: [] }],
    ['object', {}],
  ]) {
    const blank = createDiscovery(async () => value)
    assert.equal(await blank.describe(label), null)
  }
  const listMeta = createDiscovery(async () => ({ methods: ['run'], searchTypes: 'music', qualities: null }))
  assert.deepEqual(await listMeta.describe('b'), {
    methods: ['run'],
    searchTypes: [],
    defaultSearchType: '',
    name: '',
    platform: '',
    qualities: [],
  })

  for (const error of [
    Object.assign(Error('unsupported'), { code: 'unsupported' }),
    Error('接口不支持'),
  ]) {
    let count = 0
    const unsupported = createDiscovery(async () => {
      count++
      throw error
    })
    assert.equal(await unsupported.describe('c'), null)
    assert.equal(await unsupported.describe('c'), null)
    assert.equal(count, 1)
  }

  let attempts = 0
  const transient = createDiscovery(async (id, method) => {
    attempts++
    if (attempts === 1) throw Error('网络错误')
    return { methods: ['search'], name: id }
  })
  await assert.rejects(transient.describe('d'), /网络错误/)
  assert.equal((await transient.describe('d')).name, 'd')
  assert.equal(attempts, 2)

  const topRows = [
    {
      title: '组',
      data: [
        { id: 1, title: 'A', extra: 'kept' },
        { id: 2, title: '' },
        { id: '1', title: '重复' },
        { title: '无 id' },
        { id: 0, title: '零' },
      ],
    },
    { data: [null, { id: '3', title: 'C' }] },
  ]
  const calls2 = []
  const top = createDiscovery(async (id, method, ...args) => {
    calls2.push([id, method, ...args])
    if (method === '__meta') return { methods: ['getTopLists', 'getTopListDetail'] }
    if (method === 'getTopLists') return topRows
    if (method === 'getTopListDetail') return { musicList: [args[0]] }
    throw Error('unexpected')
  })
  const tabs = await top.load('t', true)
  assert.deepEqual(
    tabs.map((t) => [t.id, t.title, t.provider, t._top, t.extra]),
    [
      [1, 'A', 't', true, 'kept'],
      [0, '零', 't', true, undefined],
      ['3', 'C', 't', true, undefined],
    ],
  )
  assert.equal((await top.load('t', true)).length, 3)
  assert.equal(calls2.length, 2)
  assert.equal(await top.detail(tabs[0], false, 1) !== null, true)
  assert.deepEqual(calls2.at(-1), ['t', 'getTopListDetail', { id: 1, title: 'A', extra: 'kept' }, 1])

  const noTop = createDiscovery(async (id, method) => {
    if (method === '__meta') return { methods: ['search'] }
    throw Error('unexpected')
  })
  await assert.rejects(
    () => noTop.fetchTiles('x', true),
    (e) => e.code === 'unsupported' && e.message === '该音源不支持榜单',
  )
  await assert.rejects(
    () => noTop.fetchTiles('x', false),
    (e) => e.code === 'unsupported' && e.message === '该音源不支持推荐或榜单',
  )

  const recommendCalls = []
  const recommend = createDiscovery(async (id, method, ...args) => {
    recommendCalls.push([id, method, ...args])
    if (method === '__meta') return { methods: ['getRecommendSheetsByTag'] }
    if (method === 'getRecommendSheetsByTag') {
      return args[1] === 2 ? { data: [{ id: 'p2', title: '第二页' }], isEnd: true } : { data: [{ id: 'p1', title: '第一页', cover: 'x' }], isEnd: false }
    }
    throw Error('unexpected')
  })
  const page1 = await recommend.fetchTiles('r', false, 1)
  assert.deepEqual(page1.map((t) => [t.id, t.provider, '_top' in t, t.cover]), [['p1', 'r', false, 'x']])
  assert.equal(recommend.subsequent.get(page1), 2)
  const page2 = await recommend.fetchTiles('r', false, 2)
  assert.equal(recommend.subsequent.has(page2), false)
  assert.deepEqual(recommendCalls[1], ['r', 'getRecommendSheetsByTag', {}, 1])

  const fallback = createDiscovery(async (id, method, ...args) => {
    if (method === '__meta') return { methods: ['getTopLists'] }
    if (method === 'getTopLists') return [{ data: [{ id: 'f1', title: '榜单' }] }]
    throw Error('unexpected')
  })
  const fallbackTiles = await fallback.fetchTiles('f', false)
  assert.deepEqual(fallbackTiles.map((t) => [t.id, t._top]), [['f1', true]])
  assert.equal(fallback.subsequent.has(fallbackTiles), false)

  const legacyCalls = []
  const legacy = createDiscovery(async (id, method, ...args) => {
    legacyCalls.push([id, method, ...args])
    if (method === '__meta') throw Object.assign(Error('unsupported'), { code: 'unsupported' })
    if (method === 'getTopLists') return [{ data: [{ id: 'l1', title: '旧榜' }] }]
    if (method === 'getRecommendSheetsByTag') return [{ id: 'l2', title: '旧推荐' }]
    throw Error('unexpected')
  })
  const legacyTop = await legacy.fetchTiles('old', true)
  assert.deepEqual(legacyTop.map((t) => [t.id, t._top]), [['l1', true]])
  const legacyList = await legacy.fetchTiles('old', false, 3)
  assert.deepEqual(legacyList.map((t) => [t.id, t.provider, '_top' in t]), [['l2', 'old', false]])
  assert.equal(legacy.subsequent.get(legacyList), 4)
  assert.deepEqual(legacyCalls[2], ['old', 'getRecommendSheetsByTag', {}, 3])

  let loadCount = 0
  const loader = createDiscovery(async (id, method) => {
    if (method === '__meta') throw Object.assign(Error('unsupported'), { code: 'unsupported' })
    loadCount++
    return { data: loadCount === 1 ? [] : [{ id: 'n' + loadCount, title: '行' }] }
  })
  const [empty1, empty2] = await Promise.all([loader.load('s', false), loader.load('s', false)])
  assert.deepEqual(empty1, [])
  assert.equal(empty1, empty2)
  assert.equal(loadCount, 1)
  const nonEmpty = await loader.load('s', false)
  assert.equal(nonEmpty[0].id, 'n2')
  assert.equal(loadCount, 2)
  assert.equal(await loader.load('s', false), nonEmpty)
  assert.equal(await loader.load('s', true) !== null, true)
  assert.equal(loadCount, 3)

  let failCount = 0
  const retry = createDiscovery(async (id, method) => {
    if (method === '__meta') throw Object.assign(Error('unsupported'), { code: 'unsupported' })
    failCount++
    if (failCount === 1) throw Error('failed')
    return { data: [{ id: 1, title: 'ok' }] }
  })
  await assert.rejects(() => retry.load('x', false), /failed/)
  assert.equal((await retry.load('x', false))[0].provider, 'x')
  assert.equal((await Promise.all([retry.load('x', false), retry.load('x', false)]))[0][0].provider, 'x')
  assert.equal(failCount, 2)
})

test('详情加载按插件能力选择方法，剥离列表标记并按顺序回退', async () => {
  const calls = []
  const asset = createDiscovery(async (id, method, ...args) => {
    calls.push([id, method, ...args])
    if (method === '__meta') return { methods: ['getTopLists', 'getTopListDetail', 'getMusicSheetInfo', 'getAlbumInfo'] }
    if (method === 'getTopListDetail') return { method: 'top', args }
    if (method === 'getAlbumInfo') return { method: 'album', args }
    if (method === 'getMusicSheetInfo') return { method: 'sheet', args }
    throw Error('unexpected')
  })
  const tile = { id: '42', title: '同名', provider: 's', _top: false, extra: 1 }
  assert.equal((await asset.detail(tile, false, 2)).method, 'sheet')
  assert.deepEqual(calls.at(-1), ['s', 'getMusicSheetInfo', { id: '42', title: '同名', extra: 1 }, 2])
  assert.equal((await asset.detail({ ...tile, _top: true }, false, 1)).method, 'top')
  assert.deepEqual(calls.at(-1), ['s', 'getTopListDetail', { id: '42', title: '同名', extra: 1 }, 1])
  const noTopDetail = createDiscovery(async (id, method) => {
    if (method === '__meta') return { methods: ['getMusicSheetInfo'] }
    throw Error('unexpected')
  })
  await assert.rejects(
    () => noTopDetail.detail({ ...tile, _top: true }, true, 1),
    (e) => e.code === 'unsupported' && e.message === '该音源不支持榜单详情',
  )

  let mode = 'null-then-ok'
  const orderCalls = []
  const ordered = createDiscovery(async (id, method, ...args) => {
    if (method === '__meta') return { methods: ['getAlbumInfo', 'getMusicSheetInfo'] }
    orderCalls.push(method)
    if (method === 'getMusicSheetInfo') {
      if (mode === 'throw-then-ok' || mode === 'throw-then-fail' || mode === 'both-fail')
        throw Object.assign(Error(mode === 'throw-then-ok' ? 'sheet failed' : 'first failed'), {
          code: mode === 'throw-then-ok' ? 'sheet' : 'first',
        })
      if (mode === 'null-then-ok' || mode === 'both-null') return null
    }
    if (method === 'getAlbumInfo') {
      if (mode === 'both-null') return null
      if (mode === 'throw-then-fail' || mode === 'both-fail') throw Object.assign(Error('album failed'), { code: 'second' })
    }
    return { source: method, arg: args[0] }
  })
  const both = await ordered.detail(tile, false, 1)
  assert.equal(both.source, 'getAlbumInfo')
  assert.deepEqual(orderCalls, ['getMusicSheetInfo', 'getAlbumInfo'])
  assert.deepEqual(both.arg, { id: '42', title: '同名', extra: 1 })
  mode = 'both-null'
  await assert.rejects(() => ordered.detail(tile, false, 1), /列表加载失败/)
  mode = 'throw-then-ok'
  assert.equal((await ordered.detail(tile, false, 1)).source, 'getAlbumInfo')
  mode = 'throw-then-fail'
  await assert.rejects(() => ordered.detail(tile, false, 1), (e) => e.code === 'first' && e.message === 'first failed')
  mode = 'both-fail'
  await assert.rejects(() => ordered.detail(tile, false, 1), (e) => e.code === 'first' && e.message === 'first failed')

  const onlySheet = createDiscovery(async (id, method, ...args) => {
    if (method === '__meta') return { methods: ['getMusicSheetInfo'] }
    return { method, args }
  })
  assert.equal((await onlySheet.detail(tile, false, 1)).method, 'getMusicSheetInfo')
  const none = createDiscovery(async (id, method) => {
    if (method === '__meta') return { methods: ['search'] }
    throw Error('unexpected')
  })
  await assert.rejects(
    () => none.detail(tile, false, 1),
    (e) => e.code === 'unsupported' && e.message === '该音源不支持专辑详情',
  )

  const legacyCalls = []
  const legacy = createDiscovery(async (id, method, ...args) => {
    legacyCalls.push([id, method, ...args])
    if (method === '__meta') throw Object.assign(Error('unsupported'), { code: 'unsupported' })
    return { method, args }
  })
  assert.equal((await legacy.detail(tile, true, 3)).method, 'getTopListDetail')
  assert.equal((await legacy.detail(tile, false, 4)).method, 'getMusicSheetInfo')
  assert.deepEqual(legacyCalls[1], ['s', 'getTopListDetail', { id: '42', title: '同名', extra: 1 }, 3])
  assert.deepEqual(legacyCalls[2], ['s', 'getMusicSheetInfo', { id: '42', title: '同名', extra: 1 }, 4])
})

test('插件沙箱只暴露必要内置对象，并把 axios/fetch 请求转成受控描述', async () => {
  const sandbox = await invoke(`module.exports.go=()=>[
    typeof window,typeof document,typeof process,typeof localStorage,typeof XMLHttpRequest,
    typeof fetch,typeof location,typeof require('axios').get,typeof require('qs').stringify,
    typeof atob,typeof btoa,typeof TextEncoder,typeof TextDecoder,typeof URL,
    typeof URLSearchParams,typeof setTimeout
  ]`)
  assert.deepEqual(sandbox, [
    'undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'function', 'undefined',
    'function', 'function', 'function', 'function', 'function', 'function', 'function', 'function', 'function',
  ])
  await assert.rejects(() => invoke(`module.exports.go=()=>require('fs')`), /unsupported module: fs/)

  const seen = []
  const relay = async (request) => {
    seen.push(request)
    return {
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'application/json' },
      text: '{"ok":true}',
    }
  }
  const result = await invoke(
    `module.exports.go=async()=>{
      const axios=require('axios')
      const r=await axios({url:'https://x.test/a',method:'post',params:{q:'中 文',tags:['a','b'],skip:undefined,empty:null},headers:{'X-Test':'1'},data:{n:1}})
      return {data:r.data,status:r.status,headers:r.headers,hasConfig:typeof r.config==='object'}
    }`,
    'go',
    [],
    relay,
  )
  assert.deepEqual(seen, [
    {
      url: 'https://x.test/a?q=%E4%B8%AD%20%E6%96%87&tags=a&tags=b',
      method: 'POST',
      body: '{"n":1}',
      headers: { 'x-test': '1' },
      responseType: 'text',
    },
  ])
  assert.deepEqual(result, {
    data: { ok: true },
    status: 200,
    headers: { 'content-type': 'application/json' },
    hasConfig: true,
  })

  const binarySeen = []
  const binaryResult = await invoke(
    `module.exports.go=async()=>{
      const axios=require('axios')
      const text=await axios.get('https://x.test/json',{responseType:'text'})
      const bin=await axios.get('https://x.test/file',{responseType:'arraybuffer'})
      let caught=null
      try{await axios.get('https://x.test/deny')}catch(e){caught=[e.isAxiosError,e.response&&e.response.status,e.response&&e.response.data&&e.response.data.err]}
      const soft=await axios.get('https://x.test/redirect',{validateStatus:null})
      return {text:text.data,bin:Array.from(bin.data),caught,soft:[soft.status,soft.headers.location,soft.data]}
    }`,
    'go',
    [],
    async (request) => {
      binarySeen.push(request)
      if (request.url.endsWith('/json')) return { status: 200, headers: { 'content-type': 'application/json' }, text: '{"a":1}' }
      if (request.url.endsWith('/file')) return { status: 200, headers: { 'content-type': 'application/octet-stream' }, base64: 'AQID' }
      if (request.url.endsWith('/deny')) return { status: 403, headers: { 'content-type': 'application/json' }, text: '{"err":"no"}' }
      return { status: 302, headers: { location: 'https://m7.music.126.net/x.mp3', 'content-type': 'text/plain' }, text: 'moved' }
    },
  )
  assert.deepEqual(binaryResult, {
    text: '{"a":1}',
    bin: [1, 2, 3],
    caught: [true, 403, 'no'],
    soft: [302, 'https://m7.music.126.net/x.mp3', 'moved'],
  })
  assert.equal(binarySeen[1].responseType, 'arraybuffer')
  assert.equal(binarySeen[0].responseType, 'text')
  assert.equal(binarySeen[0].method, 'GET')
  assert.equal(binarySeen[0].body, '')

  const fetchSeen = []
  const fetchResult = await invoke(
    `module.exports.go=async()=>{
      const r=await fetch('https://x.test/api',{method:'POST',headers:{'X-Foo':'bar'},body:'hello'})
      const hdr=r.headers.get('x-out')
      const t=await r.text()
      const b=await fetch('https://x.test/a.mp3')
      const ab=await b.arrayBuffer()
      const c=await fetch('https://x.test/raw',{headers:{Range:'bytes=0-1'}})
      return {status:r.status,ok:r.ok,hdr,t,bin:Array.from(new Uint8Array(ab)),rangeLen:(await c.arrayBuffer()).byteLength}
    }`,
    'go',
    [],
    async (request) => {
      fetchSeen.push(request)
      if (request.url.endsWith('/api')) {
        return { status: 201, statusText: 'Created', headers: { 'x-out': 'yes', 'content-type': 'text/plain' }, text: 'hello back' }
      }
      if (request.url.endsWith('.mp3')) return { status: 200, headers: { 'content-type': 'audio/mpeg' }, base64: 'AQID' }
      return { status: 200, headers: {}, base64: 'BAUG' }
    },
  )
  assert.deepEqual(fetchResult, {
    status: 201,
    ok: true,
    hdr: 'yes',
    t: 'hello back',
    bin: [1, 2, 3],
    rangeLen: 3,
  })
  assert.deepEqual(fetchSeen[0], {
    url: 'https://x.test/api',
    method: 'POST',
    body: 'hello',
    headers: { 'x-foo': 'bar' },
    responseType: 'text',
  })
  assert.deepEqual(fetchSeen[1], {
    url: 'https://x.test/a.mp3',
    method: 'GET',
    body: '',
    headers: {},
    responseType: 'arraybuffer',
  })
  assert.deepEqual(fetchSeen[2], {
    url: 'https://x.test/raw',
    method: 'GET',
    body: '',
    headers: { range: 'bytes=0-1' },
    responseType: 'arraybuffer',
  })
})

test('插件定时器按到期顺序执行、可取消且异常能回传', async () => {
  const order = await invoke(
    `module.exports.go=async()=>{
      const log=[]
      const cancelled=setTimeout(()=>log.push('bad'),5)
      clearTimeout(cancelled)
      const id=setTimeout((a,b)=>log.push(a+b),10,'x',2)
      await new Promise((resolve)=>setTimeout(()=>{log.push('end');resolve()},25))
      return [log,typeof id==='number'&&id>0]
    }`,
  )
  assert.deepEqual(order, [['x2', 'end'], true])

  await assert.rejects(
    () =>
      invoke(
        `module.exports.go=async()=>{
          await new Promise(()=>{setTimeout(()=>{throw Object.assign(Error('定时器出错'),{code:'auth'})},1)})
        }`,
      ),
    (e) => e.code === 'auth' && e.message === '定时器出错',
  )

  const started = performance.now()
  await assert.rejects(
    () => invoke(`module.exports.go=async()=>{await new Promise(()=>{})}`),
    /音源未返回数据/,
  )
  assert.ok(performance.now() - started < 2000)
})

test('插件能力元数据、错误码与运行限制', async (t) => {
  const meta = await invoke(
    `module.exports={
      name:'测试源',platform:'test',defaultSearchType:'music',
      supportedSearchType:'["music","album",3]',supportedQualities:['64k',128],
      search(){return []},getTopLists(){return []},notFn:42
    }`,
    '__meta',
  )
  assert.deepEqual(meta, {
    methods: ['search', 'getTopLists'],
    searchTypes: ['music', 'album'],
    defaultSearchType: 'music',
    name: '测试源',
    platform: 'test',
    qualities: ['64k'],
  })
  assert.deepEqual(
    await invoke(
      `module.exports={name:123,platform:null,defaultSearchType:5,supportedSearchType:'oops',supportedQualities:{},run(){}}`,
      '__meta',
    ),
    { methods: ['run'], searchTypes: [], defaultSearchType: '', name: '', platform: '', qualities: [] },
  )
  await assert.rejects(
    () => invoke(`module.exports={name:'空'}`, '__meta'),
    (e) => e.code === 'unsupported' && e.message === '插件没有导出可用方法',
  )
  await assert.rejects(
    () => invoke(`module.exports=null`, '__meta'),
    (e) => e.code === 'unsupported' && e.message === '插件没有导出可用方法',
  )
  await assert.rejects(
    () => invoke(`module.exports={search(){return []}}`, 'getMediaSource'),
    (e) => e.code === 'unsupported' && e.message === '该音源不支持此功能',
  )
  await assert.rejects(
    () => invoke(`module.exports.go=async()=>{throw Object.assign(Error('需要登录'),{code:'auth'})}`),
    (e) => e.code === 'auth' && e.message === '需要登录',
  )
  await assert.rejects(() => invoke(`module.exports.go=()=>{throw 'boom'}`), /boom/)
  await assert.rejects(
    () => invoke(`module.exports.go=()=>{const a={};a.self=a;return a}`),
    /插件返回结果无法序列化/,
  )
  assert.equal(await invoke(`module.exports.go=()=>undefined`), null)

  let relayCalls = 0
  const timeoutRelay = async () => {
    relayCalls++
    throw Object.assign(Error('上游请求超时'), { code: 'timeout' })
  }
  const caught = await invoke(
    `module.exports.go=async()=>{try{await require('axios').get('https://x.test/a')}catch(e){return [e.message,e.code]}}`,
    'go',
    [],
    timeoutRelay,
  )
  assert.deepEqual(caught, ['上游请求超时', 'timeout'])
  await assert.rejects(
    () => invoke(`module.exports.go=()=>require('axios').get('https://x.test/a')`, 'go', [], timeoutRelay),
    (e) => e.code === 'timeout' && e.message === '上游请求超时',
  )
  assert.equal(relayCalls, 2)

  let badUrlCalls = 0
  await assert.rejects(
    () =>
      invoke(`module.exports.go=()=>fetch('https://x.test/'+'a'.repeat(4100))`, 'go', [], async () => {
        badUrlCalls++
        return { status: 200 }
      }),
    (e) => e.code === 'forbidden' && e.message === '请求地址无效',
  )
  assert.equal(badUrlCalls, 0)

  let limitCalls = 0
  await assert.rejects(
    () =>
      invoke(
        `module.exports.go=async()=>{for(let i=0;i<81;i++)await require('axios').get('https://x.test/'+i);return 'done'}`,
        'go',
        [],
        async () => {
          limitCalls++
          return { status: 200, headers: {}, text: 'ok' }
        },
      ),
    (e) => e.code === 'limit' && e.message === '插件请求过多',
  )
  assert.equal(limitCalls, 80)

  await assert.rejects(
    () => invoke(`module.exports.go=()=>{function f(){return f()}return f()}`),
    /stack/i,
  )
  await assert.rejects(
    () => invoke(`module.exports.go=()=>new Uint8Array(64*1024*1024).length`),
    /out of memory/i,
  )
  assert.equal(await invoke(`module.exports.go=()=>'still works'`), 'still works')

  let clock = 0
  t.mock.method(Date, 'now', () => {
    clock += 1000
    return clock
  })
  const started = performance.now()
  await assert.rejects(
    () => invoke(`module.exports.go=()=>{while(true){}}`),
    /interrupt|插件执行失败/i,
  )
  assert.ok(performance.now() - started < 5000)
})

test('真实 CryptoJS、big-integer、qs 与 Web API 在沙箱内可用', async () => {
  const expectedSha = createHash('sha256').update('hello 世界').digest('hex')
  const result = await invoke(
    `module.exports.go=()=>{
      const C=require('crypto-js')
      const sha=C.SHA256('hello 世界').toString(C.enc.Hex)
      const key=C.enc.Utf8.parse('1234567890123456'),iv=C.enc.Utf8.parse('6543210987654321')
      const cfg={iv:iv,mode:C.mode.CBC,padding:C.pad.Pkcs7}
      const cipher=C.AES.encrypt('secret 中文',key,cfg).toString()
      const plain=C.AES.decrypt(cipher,key,cfg).toString(C.enc.Utf8)
      const pass=C.AES.encrypt('x','pass').toString()
      const b64=C.enc.Base64.stringify(C.enc.Utf8.parse('中文abc'))
      const b64Plain=C.enc.Base64.parse(b64).toString(C.enc.Utf8)
      const big=require('big-integer')
      const qs=require('qs')
      const at=atob('5Lit5paH')
      const enc=new TextEncoder().encode('中文abc😀')
      const dec=new TextDecoder().decode(enc)
      const u=new URL('https://x.test/a?x=1#h')
      const v=new URL('/b?q=1','https://base.test/x/y')
      return {
        sha,plain,passOk:pass.length>0,b64,b64Plain,
        big:big('12345678901234567890').add(1).toString(),
        qsStr:qs.stringify({a:'x y',list:['1','2'],nested:{k:'v'}}),
        qsObj:qs.parse('a=1&a=2&b%5B%5D=x&b%5B%5D=y&x=hello+world'),
        atobCodes:Array.from(at).map(c=>c.charCodeAt(0)),
        btoa:btoa('abc'),encLen:enc.length,dec,
        url:[u.href,u.protocol,u.hostname,u.pathname,u.search,u.hash,u.origin,u.searchParams.get('x'),u.searchParams.toString()],
        rel:[v.href,v.hostname,v.pathname,v.search]
      }
    }`,
    'go',
    [],
    async () => ({ status: 200 }),
    realLibraries,
  )
  assert.equal(result.sha, expectedSha)
  assert.equal(result.plain, 'secret 中文')
  assert.equal(result.passOk, true)
  assert.equal(result.b64, '5Lit5paHYWJj')
  assert.equal(result.b64Plain, '中文abc')
  assert.equal(result.big, '12345678901234567891')
  assert.equal(result.qsStr, 'a=x%20y&list%5B0%5D=1&list%5B1%5D=2&nested%5Bk%5D=v')
  assert.deepEqual(result.qsObj, { a: ['1', '2'], b: ['x', 'y'], x: 'hello world' })
  assert.deepEqual(result.atobCodes, [228, 184, 173, 230, 150, 135])
  assert.equal(result.btoa, 'YWJj')
  assert.equal(result.encLen, 13)
  assert.equal(result.dec, '中文abc😀')
  assert.deepEqual(result.url, [
    'https://x.test/a?x=1#h',
    'https:',
    'x.test',
    '/a',
    '?x=1',
    '#h',
    'https://x.test',
    '1',
    'x=1',
  ])
  assert.deepEqual(result.rel, ['https://base.test/b?q=1', 'base.test', '/b', '?q=1'])
})

test('QQ 音乐 vkey 取链请求白名单只放行精确结构', () => {
  const ok = (url, method = 'GET', body = '') => assert.equal(allowed(new URL(url), method, body), true, `${method} ${url}`)
  const no = (url, method = 'GET', body = '') => assert.equal(allowed(new URL(url), method, body), false, `${method} ${url}`)
  const url = 'https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&platform=yqq&guid=39934da454bc4000&uin=0'
  const vkey = (patch = {}, remove = []) => {
    const body = {
      vkey: {
        module: 'vkey.GetVkeyServer',
        method: 'CgiGetVkey',
        param: {
          guid: '39934da454bc4000',
          songmid: ['000yNFYq3eC31z'],
          songtype: [0],
          uin: '0',
          loginflag: 0,
          platform: '11',
        },
      },
    }
    for (const [path, value] of Object.entries(patch)) {
      const keys = path.split('.')
      let target = body
      for (const key of keys.slice(0, -1)) target = target[key]
      if (value === undefined) delete target[keys.at(-1)]
      else target[keys.at(-1)] = value
    }
    for (const path of remove) {
      const keys = path.split('.')
      let target = body
      for (const key of keys.slice(0, -1)) target = target[key]
      delete target[keys.at(-1)]
    }
    return JSON.stringify(body)
  }
  ok(url, 'POST', vkey())
  ok(url, 'POST', vkey({ 'vkey.param.songmid': ['000yNFYq3eC31z', '0039MnYb0qxYhV'], 'vkey.param.songtype': [0, 0] }))
  no('http://u.y.qq.com/cgi-bin/musicu.fcg?format=json&platform=yqq&guid=39934da454bc4000&uin=0', 'POST', vkey())
  no(url, 'GET', '')
  no(url + '&extra=1', 'POST', vkey())
  no(url.replace('uin=0', 'uin=1'), 'POST', vkey())
  no(url.replace('platform=yqq', 'platform=other'), 'POST', vkey())
  no(url.replace('guid=39934da454bc4000', 'guid=zzzz'), 'POST', vkey())
  no(url + '&guid=39934da454bc4000', 'POST', vkey())
  no(url.replace('39934da454bc4000', '39934da454bc4001'), 'POST', vkey())
  no(url, 'POST', vkey({ 'vkey.module': 'vkey.Other' }))
  no(url, 'POST', vkey({ 'vkey.method': 'Other' }))
  no(url, 'POST', vkey({ 'vkey.extra': 1 }))
  no(url, 'POST', vkey({ extra: {} }))
  no(url, 'POST', vkey({ 'vkey.param.guid': '39934da454bc4001' }))
  no(url, 'POST', vkey({ 'vkey.param.uin': '1' }))
  no(url, 'POST', vkey({ 'vkey.param.loginflag': 1 }))
  no(url, 'POST', vkey({ 'vkey.param.platform': '20' }))
  no(url, 'POST', vkey({ 'vkey.param.extra': 1 }))
  no(url, 'POST', vkey({}, ['vkey.param.platform']))
  no(url, 'POST', vkey({ 'vkey.param.songmid': [] }))
  no(url, 'POST', vkey({ 'vkey.param.songmid': ['short'], 'vkey.param.songtype': [0] }))
  no(url, 'POST', vkey({ 'vkey.param.songmid': ['bad/mid-1234'], 'vkey.param.songtype': [0] }))
  no(url, 'POST', vkey({ 'vkey.param.songmid': Array.from({ length: 11 }, (_, i) => '000yNFYq3eC3' + i), 'vkey.param.songtype': Array(11).fill(0) }))
  no(url, 'POST', vkey({ 'vkey.param.songtype': [1] }))
  no(url, 'POST', vkey({ 'vkey.param.songtype': [] }))
  no(url, 'POST', vkey({ 'vkey.param.songmid': ['000yNFYq3eC31z', '0039MnYb0qxYhV'] }))
  no('https://u.y.qq.com/cgi-bin/musicu.fcg', 'POST', vkey())
})

test('音乐源请求白名单精确限制域名、路径、方法和查询结构', () => {
  const ok = (url, method = 'GET', body = '') => assert.equal(allowed(new URL(url), method, body), true, `${method} ${url}`)
  const no = (url, method = 'GET', body = '') => assert.equal(allowed(new URL(url), method, body), false, `${method} ${url}`)
  const weapi = 'params=' + 'A'.repeat(30) + '&encSecKey=' + 'a'.repeat(256)

  // 通用限制
  no('https://evil.example.com/x')
  no('https://www.ximalaya.com:8443/revision/search?core=track&kw=a&page=1')
  no('https://user@www.ximalaya.com/revision/search?core=track&kw=a&page=1')
  no('https://user:pass@www.ximalaya.com/revision/search?core=track&kw=a&page=1')
  no('https://www.ximalaya.com/revision/search?core=track&kw=a&page=1#frag')
  no('ftp://www.ximalaya.com/revision/search?core=track&kw=a&page=1')
  no('https://www.ximalaya.com/revision/play/tracks?trackIds=' + '1'.repeat(4100))
  no('https://www.ximalaya.com/revision/search?core=track&kw=a&page=1', 'GET', 'x')
  no('https://music.163.com/weapi/search/get', 'POST', '')
  no('https://www.ximalaya.com/revision/search?core=track&kw=a&page=1', 'PUT')
  no('https://www.ximalaya.com/revision/search?core=track&kw=a&page=1', 'DELETE')
  no('https://music.163.com/weapi/search/get', 'POST', 'a'.repeat(16385))
  no('https://www.ximalaya.com/revision/search?core=track&kw=a&kw=b&page=1')
  no('https://music.163.com/weapi/search/get', 'POST', weapi + '&extra=1')

  // 喜马拉雅
  ok('http://mobile.ximalaya.com/mobile/discovery/v2/rankingList/group?channel=and-a1&device=android&includeActivity=true&includeSpecial=true&scale=2&version=5.4.45')
  no('https://mobile.ximalaya.com/mobile/discovery/v2/rankingList/group?channel=and-a1&device=android&includeActivity=true&includeSpecial=true&scale=2&version=5.4.45')
  no('http://mobile.ximalaya.com/mobile/discovery/v2/rankingList/group?device=android&channel=and-a1&includeActivity=true&includeSpecial=true&scale=2&version=5.4.45')
  no('http://mobile.ximalaya.com/mobile/discovery/v2/rankingList/group?channel=and-a1&device=ios&includeActivity=true&includeSpecial=true&scale=2&version=5.4.45')
  ok('http://mobwsa.ximalaya.com/mobile/playlist/album/page?albumId=123&pageId=2')
  no('https://mobwsa.ximalaya.com/mobile/playlist/album/page?albumId=123&pageId=2')
  no('http://mobwsa.ximalaya.com/mobile/playlist/album/page?albumId=123')
  ok('https://www.ximalaya.com/revision/search?core=track&kw=三国&page=1')
  ok('https://www.ximalaya.com/revision/search?core=album&kw=a&page=12')
  no('https://www.ximalaya.com/revision/search?core=book&kw=a&page=1')
  no('https://www.ximalaya.com/revision/search?core=track&kw=&page=1')
  no('https://www.ximalaya.com/revision/search?core=track&kw=' + 'a'.repeat(201) + '&page=1')
  no('https://www.ximalaya.com/revision/search?core=track&kw=a%0Ab&page=1')
  no('https://www.ximalaya.com/revision/search?core=track&kw=a&page=abc')
  no('https://www.ximalaya.com/revision/search?core=track&kw=a&page=1&extra=1')
  ok('https://www.ximalaya.com/revision/category/queryCategoryPageAlbums?category=youshengshu&subtype=0&state=0_0_ranking:album:abc_1&page=1')
  no('https://www.ximalaya.com/revision/category/queryCategoryPageAlbums?category=bad&subtype=0&state=0_0_ranking:album:abc_1&page=1')
  no('https://www.ximalaya.com/revision/category/queryCategoryPageAlbums?category=youshengshu&subtype=1&state=0_0_ranking:album:abc_1&page=1')
  no('https://www.ximalaya.com/revision/category/queryCategoryPageAlbums?category=youshengshu&subtype=0&state=bad&page=1')
  ok('https://www.ximalaya.com/revision/play/tracks?trackIds=1,2,3')
  no('https://www.ximalaya.com/revision/play/tracks?trackIds=1,,2')
  no('https://www.ximalaya.com/revision/play/tracks?trackIds=' + Array.from({ length: 51 }, (_, i) => i + 1).join(','))
  no('https://www.ximalaya.com/revision/play/tracks?trackIds=abc')
  no('https://www.ximalaya.com/revision/other')
  ok('https://mpay.ximalaya.com/mobile/track/pay/123?device=pc&isBackend=false&_=123')
  no('http://mpay.ximalaya.com/mobile/track/pay/123?device=pc&isBackend=false&_=123')
  no('https://mpay.ximalaya.com/mobile/track/pay/123?device=h5&isBackend=false&_=123')
  no('https://mpay.ximalaya.com/mobile/track/pay/abc?device=pc&isBackend=false&_=123')
  ok('https://audiopay.cos.tx.xmcdn.com/storages/abc/def.m4a?buy_key=abc123&sign=deadbeef&token=123&timestamp=456&duration=789')
  ok('http://aod.cos.tx.xmcdn.com/download/1.0.0/storages/a/b.mp3')
  ok('https://audiofreepay.ali.xmcdn.com/storages/a/b.m4a')
  no('https://audiopay.cos.tx.xmcdn.com/storages/abc/def.m4a?buy_key=abc123&sign=deadbeef&token=123&timestamp=456')
  no('https://audiopay.cos.tx.xmcdn.com/storages/abc/def.m4a?buy_key=abc123&sign=deadbeef&token=123&timestamp=456&duration=789&extra=1')
  no('https://audiopay.cos.tx.xmcdn.com/storages/abc/def.m4a?buy_key=abc-123&sign=deadbeef&token=123&timestamp=456&duration=789')
  no('https://audiopay.cos.tx.xmcdn.com/storages/abc/def.m4a?buy_key=abc&sign=xyz&token=123&timestamp=456&duration=789')
  no('https://audiopay.cos.tx.xmcdn.com/other/abc.m4a')
  no('https://sub.audiopay.cos.tx.xmcdn.com/storages/abc/def.m4a')
  no('https://audiopay.cos.tx.xmcdn.com/storages/abc/def.m4a', 'POST', '{}')
  no('https://aod.cos.tx.xmcdn.com/storages/a.mp3', 'POST', '{}')

  // 番茄畅听
  ok('https://www.novelfm.com/')
  no('https://www.novelfm.com/x')
  no('https://www.novelfm.com/?a=1')
  no('http://www.novelfm.com/')
  ok('https://m.novelfm.com/music/12345')
  no('https://m.novelfm.com/music/abc')
  no('https://m.novelfm.com/music/123?x=1')
  ok('https://api.novelfm.com/novelfm/bookmall/tab_v2/v1/?aid=3040&update_version_code=123&tab_type=5')
  no('https://api.novelfm.com/novelfm/bookmall/tab_v2/v1/?aid=1&update_version_code=123&tab_type=5')
  no('https://api.novelfm.com/novelfm/bookmall/tab_v2/v1/?aid=3040&update_version_code=x&tab_type=5')
  no('https://api.novelfm.com/novelfm/bookmall/tab_v2/v1/?aid=3040&update_version_code=123&tab_type=0')
  no('https://api.novelfm.com/novelfm/bookmall/tab_v2/v1/?aid=3040&update_version_code=123&tab_type=51')
  no('https://api.novelfm.com/novelfm/bookmall/tab_v2/v1/?aid=3040&update_version_code=123&tab_type=5&extra=1')
  for (const host of ['api5-sinfonlinea.novelfm.com', 'api5-sinfonlineb.novelfm.com']) {
    ok(`https://${host}/novelfm/bookapi/detail/v1/?book_id=123&aid=3040&device_id=abc`)
    no(`https://${host}/novelfm/bookapi/detail/v1/?book_id=abc&aid=3040&device_id=abc`)
    ok(`https://${host}/novelfm/bookapi/detail/v1/?book_id=123&device_id=abc`)
    no(`https://${host}/novelfm/bookapi/detail/v1/?book_id=123&device_id=abc&extra=1`)
    no(`https://${host}/novelfm/bookapi/detail/v1/?book_id=123`)
    no(`https://${host}/novelfm/bookapi/detail/v1/?book_id=123&aid=1&device_id=abc`)
    no(`https://${host}/novelfm/bookapi/detail/v1/?book_id=123&aid=1&device_id=abc`)
    ok(`https://${host}/novelfm/bookmall/search/page/v1/?aid=3040&device_id=abc`, 'POST', '{"query":"平凡","limit":20,"offset":0,"search_entrance":"music","tab_type":2}')
    no(`https://${host}/novelfm/bookmall/search/page/v1/?aid=3040&device_id=abc`, 'POST', '{"query":"平凡","limit":0}')
    no(`https://${host}/novelfm/bookmall/search/page/v1/?aid=3040&device_id=abc`, 'POST', '{"query":"平凡","limit":101}')
    no(`https://${host}/novelfm/bookmall/search/page/v1/?aid=3040&device_id=abc`, 'POST', '{"query":"平凡","offset":-1}')
    no(`https://${host}/novelfm/bookmall/search/page/v1/?aid=3040&device_id=abc`, 'POST', '{"query":"' + 'a'.repeat(201) + '"}')
    no(`https://${host}/novelfm/bookmall/search/page/v1/?aid=3040&device_id=abc`, 'POST', '{"query":"x","extra":1}')
    no(`https://${host}/novelfm/bookmall/search/page/v1/?aid=3040&device_id=abc`, 'POST', '{"query":"x","search_id":"' + 'a'.repeat(2001) + '"}')
    no(`https://${host}/novelfm/bookmall/search/page/v1/?aid=3040&device_id=abc`, 'POST', '[]')
    no(`https://${host}/novelfm/bookmall/search/page/v1/?aid=3040&device_id=abc`, 'GET')
    ok(`https://${host}/novelfm/playerapi/video_model/mget/v1/?aid=3040&device_id=abc`, 'POST', '{"book_id":"123","item_ids":["1","2"],"source":"x","audio_type":1,"bgm_used":false}')
    no(`https://${host}/novelfm/playerapi/video_model/mget/v1/?aid=3040&device_id=abc`, 'POST', '{"book_id":"abc","item_ids":["1"]}')
    no(`https://${host}/novelfm/playerapi/video_model/mget/v1/?aid=3040&device_id=abc`, 'POST', '{"book_id":"123","item_ids":[]}')
    no(`https://${host}/novelfm/playerapi/video_model/mget/v1/?aid=3040&device_id=abc`, 'POST', '{"book_id":"123","item_ids":["1"],"extra":1}')
  }
  ok('https://api5-normal-sinfonlineb.fqnovel.com/reading/bookapi/directory/all_items/v?book_id=123&aid=3040&device_id=abc')
  no('https://api5-normal-sinfonlineb.fqnovel.com/reading/bookapi/directory/all_items/v?book_id=123')
  no('https://api5-normal-sinfonlineb.fqnovel.com/reading/bookapi/directory/all_items/v?book_id=123&device_id=abc&extra=1')
  no('https://api5-normal-sinfonlineb.fqnovel.com/reading/bookapi/directory/all_items/v?book_id=abc&aid=3040&device_id=abc')
  ok('https://v5-novelfm.novelfmvod.com/path/to/file.m4a?a=x&ch=abc&mime_type=audio%2Fmp4')
  ok('https://v5-abc-novelfm.novelfmvod.com/file.mp3')
  ok('http://v5-novelfm.novelfmvod.com/file.mp3')
  no('https://v5-novelfm.novelfmvod.com/path/to/file.m4a?extra=1')
  no('https://v5-novelfm.novelfmvod.com/path/to/file.m4a?a=' + 'a'.repeat(1001))
  no('https://v5-novelfm.novelfmvod.com/path/to/file.m4a?a=%E4%B8%AD')
  no('https://v5-novelfm.novelfmvod.com/path/a..b/file.m4a')
  no('https://v5-novelfm.novelfmvod.com/path/to/file.m4a', 'POST', '{}')
  no('https://v5.novelfmvod.com/file.mp3')
  no('https://v5-novelfm.novelfmvod.com.evil.example/file.mp3')

  // 荔枝 FM
  ok('https://m.lizhi.fm/vodapi/search/voice?deviceId=h5-abcdefgh&keywords=故事&page=1&receiptData=abc')
  no('http://m.lizhi.fm/vodapi/search/voice?deviceId=h5-abcdefgh&keywords=故事&page=1&receiptData=abc')
  no('https://m.lizhi.fm/vodapi/search/voice?deviceId=abcdefgh&keywords=故事&page=1&receiptData=abc')
  no('https://m.lizhi.fm/vodapi/search/voice?deviceId=h5-abcd&keywords=故事&page=1&receiptData=abc')
  no('https://m.lizhi.fm/vodapi/search/voice?deviceId=h5-abcdefgh&keywords=故事&page=0&receiptData=abc')
  no('https://m.lizhi.fm/vodapi/search/voice?deviceId=h5-abcdefgh&keywords=故事&page=101&receiptData=abc')
  no('https://m.lizhi.fm/vodapi/search/voice?deviceId=h5-abcdefgh&keywords=&page=1&receiptData=abc')
  no('https://m.lizhi.fm/vodapi/search/voice?deviceId=h5-abcdefgh&keywords=故事&page=1')
  no('https://m.lizhi.fm/vodapi/search/voice?deviceId=h5-abcdefgh&keywords=故事&page=1&receiptData=abc&extra=1')
  const homeQuery = new URLSearchParams({
    performanceId: '{"pageNo":1,"moduleNum":0,"position":0}',
    channelClassId: '90013',
    deviceId: 'h5-b6ef91a9-3dbb-c716-1fdd-43ba08851150',
    verCode: '156200',
    deviceType: 'Android 14',
  })
  const home = (patch = {}, remove = []) => {
    const query = new URLSearchParams(homeQuery)
    for (const [key, value] of Object.entries(patch)) query.set(key, value)
    for (const key of remove) query.delete(key)
    return 'https://m.lizhi.fm/vodapi/topic/getH5Home?' + query
  }
  ok(home())
  no('http://m.lizhi.fm/vodapi/topic/getH5Home?' + homeQuery)
  no(home({}, ['performanceId']))
  no(home({ performanceId: '{"pageNo":2,"moduleNum":0,"position":0}' }))
  no(home({ performanceId: '{"pageNo":1,"moduleNum":0,"position":1}' }))
  no(home({ channelClassId: '90014' }))
  no(home({ deviceId: 'abcdefgh' }))
  no(home({ deviceId: 'h5-abcd' }))
  no(home({ verCode: '156201' }))
  no(home({ deviceType: 'iOS' }))
  no(home() + '&extra=1')
  no(home() + '&deviceType=Android%2014')
  ok('https://m.lizhi.fm/vodapi/playsheet/data?id=5411616719504610881&page=1&count=30')
  ok('https://m.lizhi.fm/vodapi/playsheet/data?id=123&page=50&count=10')
  no('http://m.lizhi.fm/vodapi/playsheet/data?id=5411616719504610881&page=1&count=30')
  no('https://m.lizhi.fm/vodapi/playsheet/data?id=abc&page=1&count=30')
  no('https://m.lizhi.fm/vodapi/playsheet/data?id=123&page=0&count=30')
  no('https://m.lizhi.fm/vodapi/playsheet/data?id=123&page=51&count=30')
  no('https://m.lizhi.fm/vodapi/playsheet/data?id=123&page=1&count=0')
  no('https://m.lizhi.fm/vodapi/playsheet/data?id=123&page=1&count=31')
  no('https://m.lizhi.fm/vodapi/playsheet/data?id=123&page=1')
  no('https://m.lizhi.fm/vodapi/playsheet/data?id=123&page=1&count=30&extra=1')
  no('https://m.lizhi.fm/vodapi/playsheet/data?id=123&id=456&page=1&count=30')
  ok('https://m.lizhi.fm/vodapi/voice/info/12345')
  no('https://m.lizhi.fm/vodapi/voice/info/abc')
  no('https://m.lizhi.fm/vodapi/voice/info/12345?x=1')
  ok('https://m.lizhi.fm/vodapi/user/123?pageNo=1&pageSize=20')
  no('https://m.lizhi.fm/vodapi/user/123?pageNo=1')
  no('https://m.lizhi.fm/vodapi/user/abc?pageNo=1&pageSize=20')
  no('https://m.lizhi.fm/vodapi/other')
  ok('https://cdn5.lizhi.fm/audio/2024/01/02/123456_hd.mp3')
  ok('http://cdn5.lizhi.fm/audio/2024/01/02/123456_sd.m4a')
  no('https://cdn5.lizhi.fm/audio/2024/01/02/123456_hd.mp3?x=1')
  no('https://cdn5.lizhi.fm/audio/2024/01/02/123456_hd.m4a')
  no('https://cdn5.lizhi.fm/audio/2024/1/2/123456_hd.mp3')
  no('https://cdn5.lizhi.fm/other/123456_hd.mp3')

  // 猫耳 FM
  ok('https://www.missevan.com/sound/getsearch?s=猫耳&p=1&type=3&page_size=20')
  no('https://www.missevan.com/sound/getsearch?s=猫耳&p=1&type=2&page_size=20')
  no('https://www.missevan.com/sound/getsearch?s=猫耳&p=1&type=3')
  no('https://www.missevan.com/sound/getsearch?s=&p=1&type=3&page_size=20')
  no('http://www.missevan.com/sound/getsearch?s=猫耳&p=1&type=3&page_size=20')
  ok('https://www.missevan.com/sound/m/123')
  no('https://www.missevan.com/sound/m/abc')
  no('https://www.missevan.com/sound/m/123?x=1')
  ok('https://www.missevan.com/sound/getsound?soundid=123')
  no('https://www.missevan.com/sound/getsound?soundid=abc')
  ok('https://www.missevan.com/dramaapi/getdrama?drama_id=123')
  no('https://www.missevan.com/dramaapi/getdrama?drama_id=abc')
  ok('https://www.missevan.com/x/sound/hls.m3u8?sound_id=1&quality_id=64&expire_time=123&token=abcdef12')
  no('https://www.missevan.com/x/sound/hls.m3u8?sound_id=1&quality_id=32&expire_time=123&token=abcdef12')
  no('https://www.missevan.com/x/sound/hls.m3u8?sound_id=1&quality_id=64&expire_time=123&token=xyz')
  no('https://www.missevan.com/x/sound/hls.m3u8?sound_id=1&quality_id=64&expire_time=123&token=abcdef12&x=1')
  ok('https://www.missevan.com/12345/getusersound?page_size=20&p=1')
  no('https://www.missevan.com/abc/getusersound?page_size=20&p=1')
  no('https://www.missevan.com/12345/getusersound?page_size=20')
  ok('https://bvc-drm.bilivideo.com/cer/bilidrm_pub.key')
  no('http://bvc-drm.bilivideo.com/cer/bilidrm_pub.key')
  no('https://bvc-drm.bilivideo.com/cer/bilidrm_pub.key?x=1')
  ok('https://bvc-drm.bilivideo.com/bilidrm', 'POST', '{"spc":"abcd"}')
  no('https://bvc-drm.bilivideo.com/bilidrm', 'POST', '{"spc":"abc"}')
  no('https://bvc-drm.bilivideo.com/bilidrm', 'POST', '{"spc":"abcd","x":1}')
  no('https://bvc-drm.bilivideo.com/bilidrm', 'POST', '{"spc":"a b"}')
  no('https://bvc-drm.bilivideo.com/bilidrm', 'GET')
  no('https://bvc-drm.bilivideo.com/bilidrm?x=1', 'POST', '{"spc":"abcd"}')
  ok('https://sound-ali-cdn-cn.maoercdn.com/path/drm/file-128k.m4s?bvc=1&deadline=2&trid=abc')
  ok('http://sound-ali-cdn-cn.maoercdn.com/path/file.mp3')
  no('https://sound-ali-cdn-cn.maoercdn.com/path/file.mp4')
  no('https://sound-ali-cdn-cn.maoercdn.com/path/file.m4s?extra=1')
  no('https://sound-ali-cdn-cn.maoercdn.com/path/file.m4s?deadline=' + 'a'.repeat(4097))
  no('https://sound-ali-cdn-cn.maoercdn.com/path/file.m4s', 'POST', '{}')

  // 网易云电台
  for (const path of ['/weapi/search/get', '/weapi/dj/program/byradio', '/weapi/djradio/get/byuser']) {
    ok('https://music.163.com' + path, 'POST', weapi)
    no('http://music.163.com' + path, 'POST', weapi)
    no('https://music.163.com' + path + '?x=1', 'POST', weapi)
    no('https://music.163.com' + path, 'GET')
  }
  no('https://music.163.com/weapi/search/get', 'POST', 'params=' + 'A'.repeat(30) + '&encSecKey=' + 'a'.repeat(255))
  no('https://music.163.com/weapi/search/get', 'POST', 'params=' + 'A'.repeat(30) + '&encSecKey=' + 'A'.repeat(256))
  no('https://music.163.com/weapi/search/get', 'POST', 'params=short&encSecKey=' + 'a'.repeat(256))
  no('https://music.163.com/weapi/search/get', 'POST', 'params=' + '!'.repeat(30) + '&encSecKey=' + 'a'.repeat(256))
  no('https://music.163.com/weapi/other', 'POST', weapi)
  ok('https://music.163.com/api/song/enhance/player/url?ids=%5B123%5D&br=128000')
  ok('https://music.163.com/api/song/enhance/player/url?ids=%5B1%2C2%5D&br=999')
  no('https://music.163.com/api/song/enhance/player/url?ids=%5B%5D&br=128000')
  no('https://music.163.com/api/song/enhance/player/url?ids=123&br=128000')
  no('https://music.163.com/api/song/enhance/player/url?ids=%5B123%5D&br=abc')
  no('https://music.163.com/api/song/enhance/player/url?ids=%5B123%5D&br=128000&extra=1')
  no('https://music.163.com/api/song/enhance/player/url?ids=%5B123%5D&br=128000', 'POST', '{}')
  ok('https://music.163.com/api/song/lyric?id=123')
  ok('https://music.163.com/api/song/lyric?id=123&lv=-1&tv=0')
  no('https://music.163.com/api/song/lyric?id=123&lv=-2')
  no('https://music.163.com/api/song/lyric?id=123&extra=1')
  no('https://music.163.com/api/song/lyric?lv=-1')
  ok('https://music.163.com/song/media/outer/url?id=123.mp3')
  no('https://music.163.com/song/media/outer/url?id=123.m4a')
  no('https://music.163.com/song/media/outer/url?id=abc.mp3')
  ok('https://m7.music.126.net/20240101/a/b.mp3?vuutv=abc')
  ok('https://m8.music.126.net/a.m4a')
  ok('http://m9.music.126.net/a.flac')
  no('https://m.music.126.net/a.mp3')
  no('https://m7.music.126.net/a.mp4')
  no('https://m7.music.126.net/a.mp3?extra=1')
  no('https://m7.music.126.net/a.mp3?vuutv=' + 'a'.repeat(2001))
  no('https://m7.music.126.net/a.mp3?vuutv=%E4%B8%AD')
  no('https://m7.music.126.net/a.mp3', 'POST', '{}')
})

function makeEnv() {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE site_config(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL)')
  db.exec('CREATE TABLE music_source_data(id TEXT PRIMARY KEY,script TEXT,login TEXT)')
  const DB = {
    prepare(sql) {
      let values = []
      return {
        bind(...args) {
          values = args
          return this
        },
        first(key) {
          const row = db.prepare(sql).get(...values)
          return key ? row?.[key] : row
        },
        all() {
          return { results: db.prepare(sql).all(...values) }
        },
        run() {
          return db.prepare(sql).run(...values)
        },
      }
    },
    batch(stmts) {
      return stmts.map((stmt) => stmt.run())
    },
  }
  return { db, env: { DB, SESSION_SECRET: 'local-only-music-test' } }
}

function setConfig(db, key, value) {
  db.prepare(
    'INSERT INTO site_config (key,value,updated_at) VALUES (?,?,0) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
  ).run(key, value)
}

function configValue(db, key) {
  return db.prepare('SELECT value FROM site_config WHERE key=?').get(key)?.value
}

async function adminCookie(env, DB) {
  return 'moehub_session=' + (await issueSession(env, DB))
}

test('旧内置音乐源配置自动隐藏，保存时仅保留用户导入源', async (t) => {
  const { db, env } = makeEnv()
  t.after(() => db.close())
  setConfig(
    db,
    'music_plugins',
    JSON.stringify([
      { id: 'kw', name: '酷我', hash: HASH_A },
      { id: 'qq', name: 'QQ 音乐', hash: HASH_B, custom: false },
      {
        id: 'kept',
        name: '已导入',
        hash: HASH_A,
        custom: true,
        authHost: 'api.example.com',
      },
    ]),
  )
  setConfig(db, 'music_sources', 'kw,qq,kept')
  setConfig(db, 'music_default', 'kw')

  assert.equal((await music.request('/plugin/kw?v=' + HASH_A, {}, env)).status, 404)
  assert.equal((await music.request('/plugin/qq?v=' + HASH_B, {}, env)).status, 404)

  const script = 'module.exports={platform:"fresh",search(){return {data:[]}}}'
  const remote = 'https://music.example/plugins/fresh.js'
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    assert.equal(String(input), remote)
    assert.equal(init.redirect, 'error')
    assert.ok(init.signal instanceof AbortSignal)
    return new Response(script)
  })
  const cookie = await adminCookie(env, env.DB)
  const headers = { cookie, 'content-type': 'application/json' }
  assert.equal((await music.request('/admin/sources/kept', { method: 'PUT' }, env)).status, 401)
  assert.equal(
    (
      await music.request(
        '/admin/sources/fresh',
        { method: 'PUT', headers, body: JSON.stringify({ url: remote, name: ' 新源 ' }) },
        env,
      )
    ).status,
    200,
  )
  const plugins = JSON.parse(configValue(db, 'music_plugins'))
  assert.deepEqual(plugins.map((p) => [p.id, p.name, p.custom]), [
    ['kept', '已导入', true],
    ['fresh', '新源', true],
  ])
  assert.equal(configValue(db, 'music_sources'), 'kept,fresh')
  assert.equal(configValue(db, 'music_default'), '')
  const hash = plugins.find((p) => p.id === 'fresh').hash
  assert.equal(hash, createHash('sha256').update(script).digest('hex'))

  const served = await music.request('/plugin/fresh?v=' + hash, {}, env)
  assert.equal(served.status, 200)
  assert.equal(await served.text(), script)
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(served.headers.get('cache-control'), 'public,max-age=86400')
  for (const path of [
    '/plugin/fresh',
    '/plugin/fresh?v=' + HASH_A,
    '/plugin/fresh?v=' + hash.toUpperCase(),
    '/plugin/FRESH?v=' + hash,
  ])
    assert.equal((await music.request(path, {}, env)).status, 404, path)

  const removeLegacy = await music.request(
    '/admin/sources/kw',
    { method: 'DELETE', headers },
    env,
  )
  assert.equal(removeLegacy.status, 400)
  assert.equal((await removeLegacy.json()).error, '音源不存在')
  assert.equal(JSON.parse(configValue(db, 'music_plugins')).length, 2)

  const unchanged = await music.request(
    '/admin/sources/fresh',
    { method: 'PUT', headers, body: JSON.stringify({ script, name: '改名' }) },
    env,
  )
  assert.deepEqual(await unchanged.json(), { ok: true, unchanged: true })
  assert.equal(JSON.parse(configValue(db, 'music_plugins')).find((p) => p.id === 'fresh').name, '新源')
})

test('自定义音源默认启用，缺失脚本或全部停用时按状态返回', async () => {
  const { db, env } = makeEnv()
  const script = 'module.exports={search(){return {data:[]}}}'
  setConfig(db, 'music_plugins', JSON.stringify([{ id: 'solo', name: '独立源', hash: HASH_A, custom: true }]))
  db.prepare('INSERT INTO music_source_data (id,script,login) VALUES (?,?,NULL)').run('solo', script)
  const res = await music.request('/plugin/solo?v=' + HASH_A, {}, env)
  assert.equal(res.status, 200)
  assert.equal(await res.text(), script)

  setConfig(db, 'music_sources', 'kw,qq')
  assert.equal((await music.request('/plugin/solo?v=' + HASH_A, {}, env)).status, 404)
  setConfig(db, 'music_sources', '')
  assert.equal((await music.request('/plugin/solo?v=' + HASH_A, {}, env)).status, 404)
  db.prepare('DELETE FROM site_config WHERE key=?').run('music_sources')
  assert.equal((await music.request('/plugin/solo?v=' + HASH_A, {}, env)).status, 200)

  db.prepare('DELETE FROM music_source_data WHERE id=?').run('solo')
  const syncing = await music.request('/plugin/solo?v=' + HASH_A, {}, env)
  assert.equal(syncing.status, 503)
  assert.equal(syncing.headers.get('cache-control'), 'no-store')
  assert.equal(syncing.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(await syncing.json(), { error: '音源同步中，请稍后重试' })
  db.close()
})

test('音乐源后台校验脚本、登录配置、更新与移除', async (t) => {
  const { db, env } = makeEnv()
  t.after(() => db.close())
  const cookie = await adminCookie(env, env.DB)
  const headers = { cookie, 'content-type': 'application/json' }
  const send = (path, method = 'GET', body) =>
    music.request(
      path,
      {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      },
      env,
    )

  assert.equal((await music.request('/admin/sources/demo', { method: 'PUT' }, env)).status, 401)
  for (const id of ['Bad', 'bad id', 'bad.id'])
    assert.equal((await send('/admin/sources/' + encodeURIComponent(id), 'PUT', { script: 'x' })).status, 400)
  const badJson = await music.request(
    '/admin/sources/demo',
    { method: 'PUT', headers, body: 'not json' },
    env,
  )
  assert.equal(badJson.status, 400)
  assert.equal((await badJson.json()).error, '参数无效')
  for (const body of [[], null, 'x', {}, { script: '' }, { name: 'x' }]) {
    const res = await send('/admin/sources/demo', 'PUT', body)
    assert.equal(res.status, 400, JSON.stringify(body))
  }
  for (const script of [
    '<html><script>alert(1)</script></html>',
    'console.log("no exports")',
    'module.exports={}' + ' '.repeat(350000),
  ]) {
    const res = await send('/admin/sources/demo', 'PUT', { script })
    assert.equal(res.status, 400)
    assert.equal((await res.json()).error, '请使用不超过 350 KB 的 MusicFree CommonJS 插件')
  }

  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = String(input)
    if (url === 'https://music.example/plugins/demo.js') return new Response('module.exports={search(){return []}}')
    if (url === 'https://music.example/plugins/index.json')
      return Response.json({
        plugins: [
          { file: 'demo.js', name: 'Demo' },
          { url: 'https://cdn.example/other.js', platform: 'Other' },
          { url: 'http://insecure.example/x.js' },
        ],
      })
    if (url === 'https://music.example/plugins/list.json')
      return Response.json([{ url: 'sub/path/Sub.js', platform: 'Sub' }, 'ignored'])
    return new Response('missing', { status: 404 })
  })
  const sub = await send('/admin/subscription', 'POST', {
    url: 'https://music.example/plugins/index.json',
  })
  assert.equal(sub.status, 200)
  assert.deepEqual((await sub.json()).items, [
    { id: 'demo', name: 'Demo', url: 'https://music.example/plugins/demo.js' },
    { id: 'other', name: 'Other', url: 'https://cdn.example/other.js' },
  ])
  const listSub = await send('/admin/subscription', 'POST', {
    url: 'https://music.example/plugins/list.json',
  })
  assert.deepEqual((await listSub.json()).items, [
    { id: 'sub', name: 'Sub', url: 'https://music.example/plugins/sub/path/Sub.js' },
    { id: 'ignored', name: 'ignored', url: 'https://music.example/plugins/ignored' },
  ])
  for (const url of [
    'http://music.example/plugins/index.json',
    'https://127.0.0.1/plugins/index.json',
    'https://music.example:8443/plugins/index.json',
    'https://music.example/plugins/missing.json',
  ]) {
    const res = await send('/admin/subscription', 'POST', { url })
    assert.equal(res.status, 400, url)
  }

  const scriptV1 = 'module.exports={platform:"demo",search(){return {data:[]}}}'
  const put = await send('/admin/sources/demo', 'PUT', { script: scriptV1, name: ' 演示源 ' })
  assert.equal(put.status, 200)
  assert.deepEqual(await put.json(), { ok: true })
  let plugins = JSON.parse(configValue(db, 'music_plugins'))
  assert.deepEqual(
    plugins.map((p) => [p.id, p.name, p.custom, p.authHost]),
    [['demo', '演示源', true, undefined]],
  )
  const hashV1 = plugins[0].hash
  assert.equal(hashV1, createHash('sha256').update(scriptV1).digest('hex'))
  assert.equal(configValue(db, 'music_sources'), 'demo')
  assert.equal(configValue(db, 'music_default'), '')
  assert.equal(
    await (await music.request('/plugin/demo?v=' + hashV1, {}, env)).text(),
    scriptV1,
  )

  const invalidLogin = [
    'x',
    [],
    {},
    { host: 'api.example.com' },
    { host: 'api.example.com', cookie: '', token: '' },
    { host: 'https://api.example.com', cookie: 'sid=x' },
    { host: 'api.example.com/v1', cookie: 'sid=x' },
    { host: 'api.example.com:8443', cookie: 'sid=x' },
    { host: 'api.example.com?x=1', cookie: 'sid=x' },
    { host: 'api.example.com/', cookie: 'sid=x' },
    { host: '127.0.0.1', cookie: 'sid=x' },
    { host: 'localhost', cookie: 'sid=x' },
    { host: 'api.example.com', cookie: 123 },
    { host: 'api.example.com', cookie: 'a'.repeat(4097) },
    { host: 'api.example.com', cookie: 'sid=中' },
    { host: 'api.example.com', cookie: 'a\nb' },
    { host: 'api.example.com', token: 'a\nb' },
    { host: 'api.example.com', token: 'a'.repeat(4097) },
  ]
  for (const login of invalidLogin) {
    const res = await send('/admin/sources/demo', 'PUT', { login })
    assert.equal(res.status, 400, JSON.stringify(login))
    assert.equal((await res.json()).error, '请填写完整接口域名与有效 Cookie 或令牌')
  }

  const loginPut = await send('/admin/sources/demo', 'PUT', {
    login: { host: 'API.Example.com', cookie: 'sid=private', token: '' },
  })
  assert.equal(loginPut.status, 200)
  assert.equal(configValue(db, 'music_plugins').includes('sid=private'), false)
  plugins = JSON.parse(configValue(db, 'music_plugins'))
  assert.equal(plugins[0].authHost, 'api.example.com')
  assert.deepEqual(JSON.parse(db.prepare('SELECT login FROM music_source_data WHERE id=?').get('demo').login), {
    host: 'api.example.com',
    cookie: 'sid=private',
    token: '',
    hash: hashV1,
  })

  const tokenPut = await send('/admin/sources/demo', 'PUT', {
    login: { host: 'api.example.com', cookie: '', token: 'tok123' },
  })
  assert.equal(tokenPut.status, 200)
  assert.deepEqual(JSON.parse(db.prepare('SELECT login FROM music_source_data WHERE id=?').get('demo').login), {
    host: 'api.example.com',
    cookie: '',
    token: 'tok123',
    hash: hashV1,
  })

  const scriptV2 = scriptV1 + '\n// v2'
  const update = await send('/admin/sources/demo', 'PUT', { script: scriptV2, name: '演示源' })
  assert.equal(update.status, 200)
  plugins = JSON.parse(configValue(db, 'music_plugins'))
  const hashV2 = plugins[0].hash
  assert.notEqual(hashV2, hashV1)
  assert.equal('authHost' in plugins[0], false)
  assert.equal(db.prepare('SELECT login FROM music_source_data WHERE id=?').get('demo').login, null)
  assert.equal((await music.request('/plugin/demo?v=' + hashV1, {}, env)).status, 404)
  assert.equal(await (await music.request('/plugin/demo?v=' + hashV2, {}, env)).text(), scriptV2)

  await send('/admin/sources/demo', 'PUT', { login: { host: 'api.example.com', cookie: 'sid=x', token: '' } })
  const cleared = await send('/admin/sources/demo', 'PUT', { login: null })
  assert.equal(cleared.status, 200)
  assert.equal(db.prepare('SELECT login FROM music_source_data WHERE id=?').get('demo').login, null)
  assert.equal('authHost' in JSON.parse(configValue(db, 'music_plugins'))[0], false)

  const removed = await send('/admin/sources/demo', 'DELETE')
  assert.equal(removed.status, 200)
  assert.equal(configValue(db, 'music_plugins'), '[]')
  assert.equal(configValue(db, 'music_sources'), '')
  assert.equal(db.prepare('SELECT * FROM music_source_data WHERE id=?').get('demo'), undefined)
  assert.equal((await music.request('/plugin/demo?v=' + hashV2, {}, env)).status, 404)
  assert.equal((await send('/admin/sources/demo', 'DELETE')).status, 400)
})

function requestJson(body, extraHeaders = {}) {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body),
  }
}

const SEARCH_URL = 'https://www.ximalaya.com/revision/search?core=track&kw=abc&page=1'

test('音乐请求接口把 QQ 旧版音乐搜索转换为可用曲库接口并在失败时回退', async (t) => {
  const { db, env } = makeEnv()
  t.after(() => db.close())
  const calls = []
  let mode = 'ok'
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const href = String(input)
    calls.push({ href, init })
    if (href.startsWith('https://c.y.qq.com/soso/fcgi-bin/client_search_cp')) {
      if (mode === 'throw') throw Error('boom')
      if (mode === 'bad') return new Response('not json', { status: 200 })
      return Response.json({
        data: {
          song: {
            totalnum: 123,
            list: [{ mid: 'a', name: '一' }, { mid: 'b', name: '二' }, { mid: 'c', name: '三' }],
          },
        },
      })
    }
    return Response.json({ code: 0, req_1: { code: 2001, data: { body: { song: { list: [] } } } } })
  })
  const legacy = {
    url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
    method: 'POST',
    body: JSON.stringify({
      req_1: {
        module: 'music.search.SearchCgiService',
        method: 'DoSearchForQQMusicDesktop',
        param: { num_per_page: 2, page_num: 3, query: '周 杰伦', search_type: 0 },
      },
    }),
    headers: {},
  }
  const res = await music.request('/request', requestJson(legacy), env)
  assert.equal(res.status, 200)
  const payload = await res.json()
  assert.equal(payload.status, 200)
  const converted = JSON.parse(payload.text)
  assert.equal(converted.req_1.code, 0)
  assert.deepEqual(converted.req_1.data.body.song.list, [{ mid: 'a', name: '一' }, { mid: 'b', name: '二' }])
  assert.deepEqual(converted.req_1.data.meta, { perpage: 2, curpage: 3, totalnum: 123 })
  assert.equal(calls.length, 1)
  const target = new URL(calls[0].href)
  assert.equal(target.origin + target.pathname, 'https://c.y.qq.com/soso/fcgi-bin/client_search_cp')
  assert.equal(target.searchParams.get('w'), '周 杰伦')
  assert.equal(target.searchParams.get('p'), '3')
  assert.equal(target.searchParams.get('n'), '2')
  assert.equal(target.searchParams.get('format'), 'json')
  assert.equal(target.searchParams.get('cr'), '1')
  assert.equal(target.searchParams.get('new_json'), '1')
  assert.equal(calls[0].init.method, 'GET')
  assert.equal(calls[0].init.headers.get('referer'), 'https://y.qq.com/')

  calls.length = 0
  const album = {
    ...legacy,
    body: JSON.stringify({
      req_1: {
        module: 'music.search.SearchCgiService',
        method: 'DoSearchForQQMusicDesktop',
        param: { num_per_page: 20, page_num: 1, query: '周杰伦', search_type: 2 },
      },
    }),
  }
  const albumRes = await music.request('/request', requestJson(album), env)
  assert.equal(albumRes.status, 200)
  assert.equal(calls.length, 1)
  assert.ok(calls[0].href.startsWith('https://u.y.qq.com/cgi-bin/musicu.fcg'))

  for (const failure of ['throw', 'bad']) {
    calls.length = 0
    mode = failure
    const fallback = await music.request('/request', requestJson(legacy), env)
    assert.equal(fallback.status, 200)
    assert.equal(calls.length, 2)
    assert.ok(calls[0].href.startsWith('https://c.y.qq.com/soso/fcgi-bin/client_search_cp'))
    assert.ok(calls[1].href.startsWith('https://u.y.qq.com/cgi-bin/musicu.fcg'))
    assert.equal(JSON.parse((await fallback.json()).text).req_1.code, 2001)
  }
})

test('酷我直连取链只放行精确 mobi 请求并重试试听响应', async () => {
  const eligible = {
    url: 'https://nmobi.kuwo.cn/mobi.s?f=web&user=0&source=kwplayerhd_ar_4.3.0.8_tianbao_T1A_qirui.apk&type=convert_url_with_sign&rid=161633&br=128kmp3',
    method: 'GET',
    body: '',
    headers: { 'user-agent': 'UA', referer: 'https://www.kuwo.cn/' },
    responseType: 'text',
  }
  const canonical = new URL(eligible.url).href
  assert.equal(kuwoMobiUrl(eligible), canonical)
  assert.equal(kuwoMobiUrl({ ...eligible, method: 'POST' }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, body: 'x' }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, responseType: 'arraybuffer' }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, headers: { cookie: 'a' } }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, url: eligible.url.replace('nmobi.kuwo.cn', 'nmobi.kuwo.cn.evil.com') }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, url: eligible.url.replace('https:', 'http:') }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, url: eligible.url.replace(':443', '') + '#x' }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, url: 'https://nmobi.kuwo.cn:8443/mobi.s?' + new URL(eligible.url).searchParams }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, url: eligible.url.replace('/mobi.s', '/other') }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, url: eligible.url.replace('br=128kmp3', 'br=128kmp3&x=1') }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, url: eligible.url.replace('br=128kmp3', 'br=128kmp3&br=128kmp3') }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, url: eligible.url.replace('rid=161633', 'rid=abc') }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, url: eligible.url.replace('f=web', 'f=app') }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, url: eligible.url.replace('user=0', 'user=1') }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, url: eligible.url.replace('convert_url_with_sign', 'other') }), '')
  assert.equal(kuwoMobiUrl({ ...eligible, url: eligible.url.replace('br=128kmp3', 'br=128%0A') }), '')

  const normal = '{"code":200,"data":{"bitrate":128,"duration":164,"format":"mp3","url":"x"}}'
  const preview = '{"code":200,"data":{"bitrate":1,"duration":12,"format":"aac","url":"y"}}'
  assert.equal(kuwoPreview(normal), false)
  assert.equal(kuwoPreview('{"code":200,"data":{"bitrate":24000,"duration":164,"format":"mgg"}}'), false)
  assert.equal(kuwoPreview(preview), true)
  assert.equal(kuwoPreview('{"code":407,"data":null}'), false)
  assert.equal(kuwoPreview('not json'), false)
  assert.equal(kuwoPreview('{"code":200,"data":{}}'), true)

  const inits = []
  const res = await relayKuwoDirect(eligible, async (input, init) => {
    inits.push({ input, init })
    if (inits.length === 1)
      return new Response(preview, { status: 200, headers: { 'content-type': 'application/json' } })
    return new Response(normal, { status: 200, headers: { 'content-type': 'application/json' } })
  })
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-type'], 'application/json')
  assert.equal(res.text, normal)
  assert.equal(inits.length, 2)
  assert.equal(String(inits[0].input), canonical)
  assert.equal(inits[0].init.headers, undefined)
  assert.equal(inits[0].init.method, 'GET')
  assert.equal(inits[0].init.credentials, 'omit')
  assert.equal(inits[0].init.cache, 'no-store')
  assert.equal(inits[0].init.redirect, 'error')
  assert.equal(inits[0].init.referrerPolicy, 'no-referrer')
  assert.ok(inits[0].init.signal instanceof AbortSignal)

  let previewCalls = 0
  const allPreview = await relayKuwoDirect(eligible, async () => {
    previewCalls++
    return new Response(preview, { status: 200 })
  })
  assert.equal(previewCalls, 4)
  assert.equal(allPreview.text, preview)

  let blockedCalls = 0
  assert.equal(
    await relayKuwoDirect({ ...eligible, headers: { cookie: 'x' } }, async () => {
      blockedCalls++
      return new Response(normal)
    }),
    null,
  )
  assert.equal(blockedCalls, 0)

  let failCalls = 0
  assert.equal(
    await relayKuwoDirect(eligible, async () => {
      failCalls++
      return new Response('bad', { status: 407 })
    }),
    null,
  )
  assert.equal(failCalls, 1)
  assert.equal(
    await relayKuwoDirect(eligible, async () => {
      throw Error('cors')
    }),
    null,
  )
})

test('音乐请求接口校验来源、参数、白名单，并只转发安全请求头', async (t) => {
  const { db, env } = makeEnv()
  t.after(() => db.close())
  const base = { url: SEARCH_URL, method: 'GET', body: '', headers: {} }

  assert.equal(
    (await music.request('/request', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' }, env)).status,
    403,
  )
  assert.equal(
    (await music.request('/request', requestJson(base, { origin: 'https://evil.example' }), env)).status,
    403,
  )
  assert.equal(
    (await music.request('/request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(24577) }, env)).status,
    400,
  )
  for (const raw of ['{', 'null', '[]', '123'])
    assert.equal(
      (await music.request('/request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw }, env)).status,
      400,
    )
  const invalidBodies = [
    {},
    { ...base, url: 1 },
    { ...base, method: 1 },
    { ...base, method: 'PUT' },
    { ...base, method: 'DELETE' },
    { ...base, body: 123 },
    { ...base, body: 'a'.repeat(16385) },
    { ...base, responseType: 'blob' },
    { ...base, responseType: 123 },
    { ...base, headers: [] },
    { ...base, headers: 'x' },
    { ...base, headers: null },
    { ...base, headers: Object.fromEntries(Array.from({ length: 65 }, (_, i) => ['x' + i, '1'])) },
    { ...base, url: 'not a url' },
  ]
  for (const body of invalidBodies) {
    const res = await music.request('/request', requestJson(body), env)
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 120))
    assert.equal((await res.json()).code, 'bad_request')
  }
  const blocked = await music.request('/request', requestJson({ ...base, url: 'https://evil.example/x' }), env)
  assert.equal(blocked.status, 403)
  assert.deepEqual(await blocked.json(), { error: '该请求不在音乐源白名单内', code: 'forbidden' })
  assert.equal(blocked.headers.get('cache-control'), 'no-store')
  assert.equal(blocked.headers.get('x-content-type-options'), 'nosniff')

  const calls = []
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    calls.push({ input, init })
    return new Response('{"secret":true}', {
      status: 200,
      statusText: 'OK',
      headers: {
        'content-type': 'application/json',
        'x-secret': 'hide',
        'set-cookie': 'bad=1',
        etag: 'abc',
      },
    })
  })
  const res = await music.request(
    '/request',
    requestJson(
      {
        ...base,
        headers: {
          'User-Agent': 'CustomUA',
          Accept: 'application/json',
          'Accept-Language': 'zh-CN',
          Range: 'bytes=0-1023',
          Referer: 'https://evil.example/',
          Cookie: 'sid=bad',
          Authorization: 'Bearer bad',
          'X-Forwarded-For': '1.2.3.4',
          'X-Argus': 'ignored',
          'X-Custom': 'ignored',
        },
      },
      { origin: 'http://localhost' },
    ),
    env,
  )
  assert.equal(res.status, 200)
  assert.equal(calls.length, 1)
  const sent = calls[0]
  assert.equal(String(sent.input), SEARCH_URL)
  assert.equal(sent.init.method, 'GET')
  assert.equal(sent.init.body, undefined)
  assert.equal(sent.init.redirect, 'manual')
  assert.ok(sent.init.signal instanceof AbortSignal)
  assert.equal(sent.init.headers.get('user-agent'), 'CustomUA')
  assert.equal(sent.init.headers.get('accept'), 'application/json')
  assert.equal(sent.init.headers.get('accept-language'), 'zh-CN')
  assert.equal(sent.init.headers.get('range'), 'bytes=0-1023')
  assert.equal(sent.init.headers.get('referer'), 'https://www.ximalaya.com/')
  for (const name of ['cookie', 'authorization', 'x-forwarded-for', 'x-argus', 'x-custom'])
    assert.equal(sent.init.headers.get(name), null, name)
  const payload = await res.json()
  assert.deepEqual(payload, {
    status: 200,
    statusText: 'OK',
    headers: {
      'content-type': 'application/json',
      etag: 'abc',
    },
    text: '{"secret":true}',
  })
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')

  calls.length = 0
  await music.request(
    '/request',
    requestJson({
      ...base,
      headers: { Range: 'bytes=0-', 'User-Agent': 'bad\nua', Accept: '中' },
    }),
    env,
  )
  assert.equal(calls[0].init.headers.get('range'), null)
  assert.equal(calls[0].init.headers.get('user-agent'), 'Mozilla/5.0')
  assert.equal(calls[0].init.headers.get('accept'), null)

  const refererCases = [
    [
      'https://m.lizhi.fm/vodapi/voice/info/123',
      'https://m.lizhi.fm/',
      null,
    ],
    [
      'https://www.missevan.com/sound/getsound?soundid=1',
      'https://www.missevan.com/',
      null,
    ],
    [
      'https://bvc-drm.bilivideo.com/cer/bilidrm_pub.key',
      'https://www.missevan.com/',
      null,
    ],
    [
      'https://music.163.com/api/song/lyric?id=1',
      'https://music.163.com/',
      'https://music.163.com',
    ],
    [
      'https://m7.music.126.net/a.mp3',
      'https://music.163.com/',
      null,
    ],
    [
      'https://api.novelfm.com/novelfm/bookmall/tab_v2/v1/?aid=3040&update_version_code=1&tab_type=2',
      'https://www.novelfm.com/',
      null,
    ],
  ]
  for (const [url, referer, origin] of refererCases) {
    calls.length = 0
    const r = await music.request('/request', requestJson({ ...base, url }), env)
    assert.equal(r.status, 200, url)
    assert.equal(calls[0].init.headers.get('referer'), referer, url)
    assert.equal(calls[0].init.headers.get('origin'), origin, url)
  }

  calls.length = 0
  const fqRes = await music.request(
    '/request',
    requestJson({
      ...base,
      url: 'https://api.novelfm.com/novelfm/bookmall/tab_v2/v1/?aid=3040&update_version_code=1&tab_type=2',
      headers: {
        'X-Argus': 'arg',
        'X-Ladon': 'lad',
        'X-Khronos': '123',
        'X-Ss-Req-Ticket': '456',
        'X-Ss-Stub': 'stub',
      },
    }),
    env,
  )
  assert.equal(fqRes.status, 200)
  for (const [name, value] of [
    ['x-argus', 'arg'],
    ['x-ladon', 'lad'],
    ['x-khronos', '123'],
    ['x-ss-req-ticket', '456'],
    ['x-ss-stub', 'stub'],
  ])
    assert.equal(calls[0].init.headers.get(name), value)

  calls.length = 0
  const neteaseBody = 'params=' + 'A'.repeat(30) + '&encSecKey=' + 'b'.repeat(256)
  const netease = await music.request(
    '/request',
    requestJson({
      url: 'https://music.163.com/weapi/search/get',
      method: 'POST',
      body: neteaseBody,
      headers: {},
    }),
    env,
  )
  assert.equal(netease.status, 200)
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.body, neteaseBody)
  assert.equal(calls[0].init.headers.get('content-type'), 'application/x-www-form-urlencoded')
  assert.equal(calls[0].init.headers.get('origin'), 'https://music.163.com')

  calls.length = 0
  const fqPost = await music.request(
    '/request',
    requestJson({
      url: 'https://api5-sinfonlinea.novelfm.com/novelfm/bookmall/search/page/v1/?aid=3040&device_id=abc',
      method: 'POST',
      body: '{"query":"x"}',
      headers: { 'X-Argus': 'arg' },
    }),
    env,
  )
  assert.equal(fqPost.status, 200)
  assert.equal(calls[0].init.body, '{"query":"x"}')
  assert.equal(calls[0].init.headers.get('content-type'), 'application/json')
  assert.equal(calls[0].init.headers.get('x-argus'), 'arg')
  assert.equal(calls[0].init.headers.get('referer'), 'https://www.novelfm.com/')
})

test('音乐请求接口限制响应大小、处理超时与二进制截断', async (t) => {
  const { db, env } = makeEnv()
  t.after(() => db.close())
  let mode = 'timeout'
  let lastInit = null
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    lastInit = init
    if (mode === 'timeout') throw Object.assign(Error('aborted'), { name: 'TimeoutError' })
    if (mode === 'abort') throw Object.assign(Error('aborted'), { name: 'AbortError' })
    if (mode === 'network') throw Error('connect ECONNREFUSED')
    if (mode === 'large') return new Response('a'.repeat(1200001))
    if (mode === 'binary')
      return new Response(Uint8Array.from([1, 2, 3, 4]), {
        status: 206,
        statusText: 'Partial Content',
        headers: { 'content-type': 'audio/mpeg', 'x-secret': 'no' },
      })
    if (mode === 'truncate') return new Response(new Uint8Array(140000))
    return new Response('ok')
  })
  const body = {
    url: SEARCH_URL,
    method: 'GET',
    body: '',
    headers: {},
  }
  const timeout = await music.request('/request', requestJson(body), env)
  assert.equal(timeout.status, 502)
  assert.equal(timeout.headers.get('x-music-status'), 'timeout')
  assert.deepEqual(await timeout.json(), { error: '上游请求超时', code: 'timeout' })

  mode = 'abort'
  const abort = await music.request('/request', requestJson(body), env)
  assert.equal(abort.status, 502)
  assert.equal(abort.headers.get('x-music-status'), 'timeout')

  mode = 'network'
  const network = await music.request('/request', requestJson(body), env)
  assert.equal(network.status, 502)
  assert.equal(network.headers.get('x-music-status'), 'network')
  assert.deepEqual(await network.json(), { error: '上游请求失败', code: 'network' })

  mode = 'large'
  const large = await music.request('/request', requestJson(body), env)
  assert.equal(large.status, 502)
  assert.equal(large.headers.get('x-music-status'), 'too_large')
  assert.deepEqual(await large.json(), { error: '上游响应过大', code: 'too_large' })

  mode = 'binary'
  const binary = await music.request(
    '/request',
    requestJson({
      ...body,
      url: 'https://cdn5.lizhi.fm/audio/2024/01/02/123_hd.mp3',
      responseType: 'arraybuffer',
    }),
    env,
  )
  assert.equal(binary.status, 200)
  const binaryPayload = await binary.json()
  assert.equal(binaryPayload.status, 206)
  assert.equal(binaryPayload.statusText, 'Partial Content')
  assert.deepEqual(binaryPayload.headers, { 'content-type': 'audio/mpeg' })
  assert.equal(binaryPayload.base64, 'AQIDBA==')
  assert.equal('text' in binaryPayload, false)

  mode = 'truncate'
  const truncated = await music.request(
    '/request',
    requestJson({
      ...body,
      url: 'https://cdn5.lizhi.fm/audio/2024/01/02/123_hd.mp3',
      responseType: 'arraybuffer',
    }),
    env,
  )
  assert.equal(truncated.status, 200)
  const truncatedPayload = await truncated.json()
  assert.equal(Buffer.from(truncatedPayload.base64, 'base64').length, 131072)
  assert.ok(lastInit)
})

test('插件登录凭据只注入匹配的启用音源与其授权域名', async (t) => {
  const { db, env } = makeEnv()
  t.after(() => db.close())
  const cookie = await adminCookie(env, env.DB)
  const headers = { cookie, 'content-type': 'application/json' }
  const script = 'module.exports={platform:"login",search(){return {data:[]}}}'
  const put = await music.request(
    '/admin/sources/login-src',
    { method: 'PUT', headers, body: JSON.stringify({ script, name: '登录源' }) },
    env,
  )
  assert.equal(put.status, 200)
  const hash = JSON.parse(configValue(db, 'music_plugins'))[0].hash
  const login = await music.request(
    '/admin/sources/login-src',
    {
      method: 'PUT',
      headers,
      body: JSON.stringify({ login: { host: 'www.ximalaya.com', cookie: 'sid=private', token: 'tok123' } }),
    },
    env,
  )
  assert.equal(login.status, 200)

  let calls = 0
  let lastHeaders = null
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    calls++
    lastHeaders = init.headers
    return Response.json({ ok: true })
  })
  const requestBody = {
    url: SEARCH_URL,
    method: 'GET',
    body: '',
    headers: {},
    loginId: 'login-src',
    hash,
  }
  const injected = await music.request('/request', requestJson(requestBody), env)
  assert.equal(injected.status, 200)
  assert.equal(calls, 1)
  assert.equal(lastHeaders.get('cookie'), 'sid=private')
  assert.equal(lastHeaders.get('authorization'), 'Bearer tok123')
  assert.equal(lastHeaders.get('referer'), 'https://www.ximalaya.com/')

  calls = 0
  await music.request('/request', requestJson({ ...requestBody, loginId: undefined, hash: undefined }), env)
  assert.equal(calls, 1)
  assert.equal(lastHeaders.get('cookie'), null)
  assert.equal(lastHeaders.get('authorization'), null)

  const tokenLogin = await music.request(
    '/admin/sources/login-src',
    {
      method: 'PUT',
      headers,
      body: JSON.stringify({ login: { host: 'www.ximalaya.com', cookie: '', token: 'Bearer abc' } }),
    },
    env,
  )
  assert.equal(tokenLogin.status, 200)
  calls = 0
  const tokenOnly = await music.request('/request', requestJson(requestBody), env)
  assert.equal(tokenOnly.status, 200)
  assert.equal(lastHeaders.get('cookie'), null)
  assert.equal(lastHeaders.get('authorization'), 'Bearer abc')

  calls = 0
  const invalidRequests = [
    { ...requestBody, hash: undefined },
    { ...requestBody, loginId: undefined },
    { ...requestBody, loginId: 'LOGIN-SRC' },
    { ...requestBody, hash: 'abc' },
    { ...requestBody, hash: '0'.repeat(64) },
    { ...requestBody, loginId: 'ghost' },
    {
      ...requestBody,
      url: 'http://mobwsa.ximalaya.com/mobile/playlist/album/page?albumId=1&pageId=2',
    },
    {
      ...requestBody,
      url: 'https://m.lizhi.fm/vodapi/voice/info/123',
    },
  ]
  for (const invalid of invalidRequests) {
    const res = await music.request('/request', requestJson(invalid), env)
    assert.equal(res.status, 403, JSON.stringify(invalid))
    assert.deepEqual(await res.json(), { error: '登录凭据无效', code: 'forbidden' })
  }
  assert.equal(calls, 0)

  db.prepare('UPDATE music_source_data SET login=? WHERE id=?').run(
    JSON.stringify({ host: 'www.ximalaya.com', cookie: 'sid=private', token: '', hash: '0'.repeat(64) }),
    'login-src',
  )
  calls = 0
  assert.equal((await music.request('/request', requestJson(requestBody), env)).status, 403)
  assert.equal(calls, 0)

  db.prepare('UPDATE music_source_data SET login=NULL WHERE id=?').run('login-src')
  assert.equal((await music.request('/request', requestJson(requestBody), env)).status, 403)
  assert.equal(calls, 0)

  await music.request(
    '/admin/sources/login-src',
    {
      method: 'PUT',
      headers,
      body: JSON.stringify({ login: { host: 'www.ximalaya.com', cookie: 'sid=private', token: '' } }),
    },
    env,
  )
  setConfig(db, 'music_sources', '')
  calls = 0
  assert.equal((await music.request('/request', requestJson(requestBody), env)).status, 403)
  assert.equal(calls, 0)
})

test('导入版音源可以调用公开曲库，限制插件服务操作和域名',()=>{
  for (const id of ['kw','kwting','wy','tx','kg']) {
    const url = new URL('https://moro.cn.mt/api/'+id)
    assert.ok(allowed(url,'POST','{"action":"plan"}'))
    assert.ok(!allowed(url,'POST','{"action":"other"}'))
  }
  assert.ok(allowed(new URL('https://search.kuwo.cn/r.s?ft=music'),'GET',''))
  assert.ok(!allowed(new URL('https://search.kuwo.cn/admin'),'GET',''))
  assert.ok(!allowed(new URL('https://moro.cn.mt.example.com/api/kw'),'POST','{"action":"open"}'))
  assert.ok(allowed(new URL('https://interface3.music.163.com/eapi/cloudsearch/pc'),'POST','params=ABC123'))
  assert.ok(allowed(new URL('https://www.spacedj.cn/music/single?page=1'),'GET',''))
})

test('歌曲和听书按后台用途隔离，忽略另一分区的默认和历史选择', async () => {
  const { sourceKinds, resolveMusicSources } = await import('../web/src/music/sources.ts')
  const list = [{id:'kws',name:'酷我听书'}, {id:'dj',name:'SpaceDJ'}]
  assert.deepEqual(sourceKinds(list), {kws:'book',dj:'song'})
  const kinds = sourceKinds(list, '{"kws":"song","dj":"book"}')
  assert.deepEqual(kinds, {kws:'song',dj:'book'})
  const cfg = {music_sources:'kws,dj', music_default:'dj'}
  const songs = resolveMusicSources(list.filter(p => kinds[p.id] === 'song'), cfg, 'dj')
  assert.equal(songs.source, 'kws')
  assert.deepEqual(songs.sources, [list[0]])
})

test('SpaceDJ 分类参数和搜索受限时的榜单检索', async () => {
  assert.ok(allowed(new URL('https://www.spacedj.cn/music/single?page=1&style_name=Tech%20House%2F反拍House'),'GET',''))
  let attempts = 0
  const d = createDiscovery(async (id, method, ...args) => {
    if (method === 'search') { attempts++; throw Error('请求失败（403）') }
    if (method === '__meta') return {methods:['getTopLists','getTopListDetail']}
    if (method === 'getTopLists') return [{data:[{id:'single_all',title:'单曲'},{id:'cycle_all',title:'套曲'}]}]
    if (method === 'getTopListDetail') return {musicList:[{id:args[0].id,title:args[0].id === 'single_all' ? 'Hello World' : 'Other'}]}
    throw Error(method)
  })
  const r = await d.searchTracks('dj','helloworld','music')
  assert.equal(r.previewCount,2)
  assert.equal(r.data[0].id,'single_all')
  assert.equal((await d.searchTracks('dj','other','music')).data[0].id,'cycle_all')
  assert.equal(attempts,1)
  await assert.rejects(d.searchTracks('another','other','music'), /403/)
})

test('酷我听书专辑接口聚合全部页码、去重并按集数排序', async (t) => {
  const { db, env } = makeEnv()
  t.after(() => db.close())
  const makeRows = (tracks) =>
    tracks.map((track) => ({
      id: String(100000 + track),
      name: `第${track}集 &amp; 测试`,
      artist: '播讲者',
      duration: String(60 + track),
      track: String(track),
      pic120: 'http://img2.kuwo.cn/star/albumcover/120/a.png',
    }))
  const page0 = [...makeRows(Array.from({ length: 300 }, (_, i) => 300 - i)), makeRows([1])[0]]
  const page1 = makeRows([302, 301])
  const calls = []
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(String(input))
    calls.push({ url, init })
    const pn = url.searchParams.get('pn')
    return Response.json({
      songnum: '302',
      name: '大苍守夜人 &amp; 测试',
      artist: '旗子书屋',
      hts_img: 'http://img1.kuwo.cn/star/albumcover/240/a.png',
      musiclist: pn === '0' ? page0 : pn === '1' ? page1 : [],
    })
  })
  const res = await music.request('/kwting/album/990101', { method: 'GET' }, env)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'public, max-age=600')
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(calls.length, 2)
  assert.equal(calls[0].url.origin + calls[0].url.pathname, 'https://searchlist.kuwo.cn/r.s')
  for (const [key, value] of Object.entries({
    stype: 'albuminfo',
    albumid: '990101',
    show_copyright_off: '1',
    alflac: '1',
    vipver: '1',
    sortby: '1',
    newver: '1',
    mobi: '1',
    rn: '300',
  }))
    assert.equal(calls[0].url.searchParams.get(key), value)
  assert.deepEqual(calls.map((call) => call.url.searchParams.get('pn')).sort(), ['0', '1'])
  assert.equal(calls[0].init.redirect, 'manual')
  assert.equal(calls[0].init.headers.Referer, 'https://www.kuwo.cn/')
  assert.ok(calls[0].init.headers['User-Agent'].includes('Mozilla/5.0'))
  const data = await res.json()
  assert.equal(data.albumId, '990101')
  assert.equal(data.title, '大苍守夜人 & 测试')
  assert.equal(data.artist, '旗子书屋')
  assert.equal(data.artwork, 'https://img1.kuwo.cn/star/albumcover/500/a.png')
  assert.equal(data.total, 302)
  assert.equal(data.items.length, 302)
  assert.deepEqual(data.items[0], {
    id: 'kwting_song_100001',
    title: '第1集 & 测试',
    artist: '播讲者',
    duration: 61,
  })
  assert.deepEqual(data.items.at(-1), {
    id: 'kwting_song_100302',
    title: '第302集 & 测试',
    artist: '播讲者',
    duration: 362,
  })

  calls.length = 0
  const cached = await music.request('/kwting/album/990101', { method: 'GET' }, env)
  assert.equal(cached.status, 200)
  assert.equal(calls.length, 0)
  assert.equal((await cached.json()).items.length, 302)
})

test('酷我听书上游升降序翻转时自动补齐缺失章节', async (t) => {
  const { db, env } = makeEnv()
  t.after(() => db.close())
  const total = 605
  const makeRows = (tracks) =>
    tracks.map((track) => ({
      id: String(500000 + track),
      name: `大苍守夜人-${String(track).padStart(3, '0')}集`,
      artist: '旗子书屋',
      duration: '30',
      track: String(track),
      pic120: 'http://img3.kuwo.cn/star/albumcover/120/b.png',
    }))
  const ascending = (pn) => {
    const start = pn * 300 + 1
    const end = Math.min(total, start + 299)
    return makeRows(Array.from({ length: Math.max(0, end - start + 1) }, (_, i) => start + i))
  }
  const descending = (pn) => {
    const high = total - pn * 300
    const low = Math.max(1, high - 299)
    return makeRows(Array.from({ length: Math.max(0, high - low + 1) }, (_, i) => high - i))
  }
  const plans = {
    '0': [descending(0), descending(0), ascending(0)],
    '1': [descending(1)],
    '2': [ascending(2), ascending(2), ascending(2)],
  }
  const counts = new Map()
  const calls = []
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(String(input))
    const pn = url.searchParams.get('pn')
    calls.push(pn)
    const index = counts.get(pn) || 0
    counts.set(pn, index + 1)
    const plan = plans[pn] || []
    return Response.json({
      songnum: String(total),
      name: '大苍守夜人',
      artist: '旗子书屋',
      hts_img: 'http://img1.kuwo.cn/star/albumcover/240/b.png',
      musiclist: plan[Math.min(index, plan.length - 1)] || [],
    })
  })
  const res = await music.request('/kwting/album/990106', { method: 'GET' }, env)
  assert.equal(res.status, 200)
  const data = await res.json()
  assert.equal(data.total, 605)
  assert.equal(data.items.length, 605)
  assert.equal(new Set(data.items.map((item) => item.id)).size, 605)
  assert.equal(data.items[0].title, '大苍守夜人-001集')
  assert.equal(data.items.at(-1).title, '大苍守夜人-605集')
  assert.deepEqual(
    data.items.map((item) => Number(item.title.match(/(\d+)集/)[1])),
    Array.from({ length: 605 }, (_, i) => i + 1),
  )
  assert.ok(calls.length > 3)
  assert.ok((counts.get('0') || 0) >= 3)
  assert.ok((counts.get('2') || 0) >= 3)
})

test('酷我听书专辑接口校验参数、合并并发请求并区分失败状态', async (t) => {
  const { db, env } = makeEnv()
  t.after(() => db.close())
  const counts = new Map()
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  let markStarted
  const started = new Promise((resolve) => {
    markStarted = resolve
  })
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(String(input))
    const albumId = url.searchParams.get('albumid')
    counts.set(albumId, (counts.get(albumId) || 0) + 1)
    if (albumId === '990102') {
      markStarted()
      await gate
      return Response.json({
        songnum: '1',
        name: '并发专辑',
        artist: '作者',
        musiclist: [{ id: '9001', name: '001集', track: '1', duration: '30' }],
      })
    }
    if (albumId === '990104')
      return Response.json({ songnum: '0', name: '空专辑', musiclist: [] })
    if (albumId === '990105') throw new DOMException('timeout', 'TimeoutError')
    return new Response('upstream error', { status: 500 })
  })
  for (const id of ['abc', '12abc', '1234567890123456']) {
    const bad = await music.request('/kwting/album/' + id, { method: 'GET' }, env)
    assert.equal(bad.status, 400)
    assert.equal((await bad.json()).code, 'bad_request')
  }
  assert.equal(counts.size, 0)

  const first = music.request('/kwting/album/990102', { method: 'GET' }, env)
  const second = music.request('/kwting/album/990102', { method: 'GET' }, env)
  await started
  release()
  const [r1, r2] = await Promise.all([first, second])
  assert.equal(r1.status, 200)
  assert.equal(r2.status, 200)
  assert.equal((await r1.json()).items[0].id, 'kwting_song_9001')
  assert.equal((await r2.json()).total, 1)
  assert.equal(counts.get('990102'), 1)

  const failed = await music.request('/kwting/album/990103', { method: 'GET' }, env)
  assert.equal(failed.status, 502)
  assert.equal((await failed.json()).code, 'network')
  assert.equal(failed.headers.get('cache-control'), 'no-store')
  assert.equal(counts.get('990103'), 2)

  const empty = await music.request('/kwting/album/990104', { method: 'GET' }, env)
  assert.equal(empty.status, 404)
  assert.equal((await empty.json()).code, 'empty')

  const timeout = await music.request('/kwting/album/990105', { method: 'GET' }, env)
  assert.equal(timeout.status, 504)
  assert.equal((await timeout.json()).code, 'timeout')
  assert.equal(counts.get('990105'), 2)
})

test('听书详情优先使用全量章节接口并在失败时回退插件', async () => {
  assert.equal(isKwtingMeta({ platform: 'one-酷我听书', name: '' }), true)
  assert.equal(isKwtingMeta({ platform: 'demo', name: '音乐' }), false)
  assert.equal(kwtingAlbumId({ id: 'kwting_album_41234172' }), '41234172')
  assert.equal(kwtingAlbumId({ albumId: '41234172' }), '41234172')
  assert.equal(kwtingAlbumId({ id: 'kwting_album_bad' }), '')

  const loaded = []
  const pluginCalls = []
  const meta = {
    methods: ['search', 'getMusicSheetInfo', 'getAlbumInfo'],
    searchTypes: ['album'],
    defaultSearchType: 'album',
    name: '',
    platform: 'one-酷我听书',
    qualities: [],
  }
  const d = createDiscovery(
    async (id, method, ...args) => {
      pluginCalls.push([id, method, ...args])
      if (method === '__meta') return meta
      if (method === 'getMusicSheetInfo') return { musicList: [{ id: 'fallback', title: '旧章节' }], isEnd: true }
      throw Error(method)
    },
    {
      loadKwtingAlbum: async (albumId) => {
        loaded.push(albumId)
        return {
          albumId,
          title: '大苍守夜人',
          artist: '旗子书屋',
          artwork: 'https://img1.kuwo.cn/a.png',
          total: 2,
          items: [
            { id: 'kwting_song_101', title: '001集', artist: '旗子书屋', duration: 100 },
            { id: 'kwting_song_102', title: '002集', artist: '旗子书屋', duration: 110 },
          ],
        }
      },
    },
  )
  const tile = {
    id: 'kwting_album_41234172',
    albumId: '41234172',
    title: '大苍守夜人',
    artist: '旗子',
    provider: 'kws',
  }
  const result = await d.detail(tile, false, 1)
  assert.deepEqual(loaded, ['41234172'])
  assert.equal(pluginCalls.some((call) => call[1] === 'getMusicSheetInfo'), false)
  assert.equal(result.isEnd, true)
  assert.equal(result.total, 2)
  assert.deepEqual(result.musicList, [
    {
      id: 'kwting_song_101',
      title: '001集',
      artist: '旗子书屋',
      duration: 100,
      artwork: 'https://img1.kuwo.cn/a.png',
      albumId: '41234172',
    },
    {
      id: 'kwting_song_102',
      title: '002集',
      artist: '旗子书屋',
      duration: 110,
      artwork: 'https://img1.kuwo.cn/a.png',
      albumId: '41234172',
    },
  ])
  assert.equal(result.albumItem.id, 'kwting_album_41234172')
  assert.equal(result.sheetItem.worksNum, 2)
  const nextPage = await d.detail(tile, false, 2)
  assert.deepEqual(nextPage.musicList, [])
  assert.equal(nextPage.isEnd, true)

  const fallbackCalls = []
  const fallback = createDiscovery(
    async (id, method) => {
      fallbackCalls.push(method)
      if (method === '__meta') return meta
      if (method === 'getMusicSheetInfo') return { musicList: [{ id: 'plugin', title: '插件回退' }], isEnd: false }
      throw Error(method)
    },
    {
      loadKwtingAlbum: async () => {
        throw Error('全量接口不可用')
      },
    },
  )
  const fallbackResult = await fallback.detail(tile, false, 1)
  assert.equal(fallbackResult.musicList[0].id, 'plugin')
  assert.ok(fallbackCalls.includes('getMusicSheetInfo'))
})

test('听书客户端接口校验返回章节并复用缓存', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    calls++
    assert.equal(String(input), '/api/music/kwting/album/990201')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.headers.Accept, 'application/json')
    return Response.json({
      albumId: '990201',
      title: '测试有声书',
      artist: '播讲者',
      artwork: 'https://img1.kuwo.cn/a.png',
      total: 2,
      items: [
        { id: 'kwting_song_1', title: '001集', artist: '甲', duration: '61.4' },
        { id: 'invalid', title: '忽略', artist: '乙', duration: 1 },
        { id: 'kwting_song_2', title: '002集', artist: '', duration: 0 },
      ],
    })
  })
  const album = await fetchKwtingAlbum('990201')
  assert.deepEqual(album, {
    albumId: '990201',
    title: '测试有声书',
    artist: '播讲者',
    artwork: 'https://img1.kuwo.cn/a.png',
    total: 2,
    items: [
      { id: 'kwting_song_1', title: '001集', artist: '甲', duration: 61 },
      { id: 'kwting_song_2', title: '002集', artist: '', duration: 0 },
    ],
  })
  assert.equal(calls, 1)
  assert.equal(await fetchKwtingAlbum('990201'), album)
  assert.equal(calls, 1)
  await assert.rejects(fetchKwtingAlbum('bad'), /专辑标识无效/)
  assert.equal(calls, 1)
})


test('上游 429 限流后保持播放错误原因并阻止插件重复请求同一接口', async () => {
  const code = `module.exports={async getMediaSource(){
    const axios=require('axios');
    for(let i=0;i<3;i++){
      try{await axios.post('https://example.test/open?try='+i,{action:'open'})}catch(e){}
    }
    throw Error('后端返回异常')
  }}`
  let calls=0
  await assert.rejects(() => invoke(code, 'getMediaSource', [], async () => {
    calls++
    throw Object.assign(Error('上游音乐服务请求过于频繁，请稍后重试或切换音源'), {code:'rate_limited'})
  }), e => e.code === 'rate_limited' && /请求过于频繁/.test(e.message))
  assert.equal(calls, 1)
  await assert.rejects(() => invoke(
    `module.exports.getMediaSource=async()=>{try{await fetch('https://example.test/open')}catch(e){};return {url:''}}`,
    'getMediaSource', [], async () => ({status:429,text:'rate limited'})), e=>e.code==='rate_limited')

  // A catalog operation may still recover using another legitimate endpoint.
  const search = `module.exports={async search(){
    const axios=require('axios');
    try{await axios.get('https://example.test/open')}catch(e){}
    const res=await axios.get('https://catalog.test/search');return res.data
  }}`
  const result = await invoke(search, 'search', [], async (request) =>
    request.url.includes('example.test') ? {status:429, text:'rate limited'} : {status:200, text:'{"data":[{"id":"1"}]}'})
  assert.deepEqual(result, {data:[{id:'1'}]})
})

test('Moro 各音源与听书动作共享限流期限，其他官方接口仍可使用', async (t) => {
  const {db, env}=makeEnv()
  t.after(()=>db.close())
  let calls=0
  let time=Date.now()
  t.mock.method(Date,'now',()=>time)
  t.mock.method(globalThis,'fetch',async (input)=>{
    calls++
    if (String(input).includes('/api/wy') && calls===1)
      return new Response('upstream error page', {status:429, headers:{'Retry-After':'120'}})
    return Response.json({ok:true})
  })
  const body={url:'https://moro.cn.mt/api/wy',method:'POST',body:'{"action":"open"}',headers:{}}
  const first=await music.request('/request',requestJson(body),env)
  assert.equal(first.status,429)
  assert.equal(first.headers.get('Retry-After'),'120')
  assert.equal(first.headers.get('X-Music-Status'),'rate_limited')
  assert.equal((await first.json()).code,'rate_limited')
  const retry=await music.request('/request',requestJson(body),env)
  assert.equal(retry.status,429)
  assert.equal(calls,1)
  const other=await music.request('/request',requestJson({...body,url:'https://moro.cn.mt/api/tx'}),env)
  assert.equal(other.status,429)
  assert.equal(calls,1)
  const book=await music.request('/request',requestJson({...body,url:'https://moro.cn.mt/api/kwting',body:'{"action":"sheetsByTag","tagId":"","page":1}'}),env)
  assert.equal(book.status,429)
  assert.equal(calls,1)
  const official=await music.request('/request',requestJson({url:'https://search.kuwo.cn/r.s?all=fixture',method:'GET',body:'',headers:{}}),env)
  assert.equal(official.status,200)
  assert.equal(calls,2)
  const forbidden=await music.request('/request',requestJson({...body,url:'https://moro.cn.mt/api/unknown'}),env)
  assert.equal(forbidden.status,403)
  assert.equal(calls,2)
  time+=119000
  const stillLimited=await music.request('/request',requestJson(body),env)
  assert.equal(stillLimited.status,429);assert.equal(stillLimited.headers.get('Retry-After'),'1');assert.equal(calls,2)
  time+=1000
  assert.equal((await music.request('/request',requestJson(body),env)).status,200)
  assert.equal(calls,3)
})


test('真实限流不被插件改写的网络故障文案掩盖；音源及听书推荐均保留原因，合法官方回退照常工作', async()=>{
  const generic='无法连接后端服务，请检查网络后重试'
  const fixture = method => `module.exports={async ${method}(){
    const axios=require('axios')
    for(const endpoint of ['wy','kwting','tx']){
      try{await axios.post('https://moro.cn.mt/api/'+endpoint,{action:'open'})}catch(e){}
    }
    throw Error(${JSON.stringify(generic)})
  }}`
  for(const method of ['getMediaSource','getRecommendSheetsByTag']){
    let out=0
    await assert.rejects(()=>invoke(fixture(method),method,[],async()=>{out++;return {status:429,text:'rate limited'}}),
      e=>e.code==='rate_limited'&&/请求过于频繁/.test(e.message)&&!e.message.includes(generic))
    assert.equal(out,1,'common backend paths must not hammer the same upstream')
  }
  const bookSearch=`module.exports.search=async()=>{const axios=require('axios');
    try{await axios.post('https://moro.cn.mt/api/kwting',{action:'plan'})}catch(e){}
    const r=await axios.get('https://search.kuwo.cn/r.s?all=fixture');return r.data
  }`
  let attempts=0
  const result=await invoke(bookSearch,'search',[],async req=>{
    attempts++
    return req.url.includes('moro.cn.mt')?{status:429,text:'rate limited'}:{status:200,text:'{"data":[{"id":"fixture","title":"fixture"}]}'}
  })
  assert.deepEqual(result,{data:[{id:'fixture',title:'fixture'}]});assert.equal(attempts,2)
  const genuinelyEmpty=await invoke(bookSearch,'search',[],async req=>
    req.url.includes('moro.cn.mt')?{status:429,text:''}:{status:200,text:'{"data":[]}'})
  assert.deepEqual(genuinelyEmpty,{data:[]},'independent successful empty search remains empty')
  const mediaFallback=`module.exports.getMediaSource=async()=>{const axios=require('axios');
    try{await axios.post('https://moro.cn.mt/api/wy',{action:'open'})}catch(e){}
    return {url:'https://public-fixture.example.org/audio.mp3'}
  }`
  assert.deepEqual(await invoke(mediaFallback,'getMediaSource',[],async()=>({status:429,text:''})),{url:'https://public-fixture.example.org/audio.mp3'})
  await assert.rejects(()=>invoke(
    `module.exports.getRecommendSheetsByTag=async()=>{try{await fetch('https://moro.cn.mt/api/kwting')}catch(e){};return {data:[]}}`,
    'getRecommendSheetsByTag',[],async()=>({status:429,text:''})),e=>e.code==='rate_limited')
  await assert.rejects(()=>invoke(
    `module.exports.getRecommendSheetsByTag=async()=>{throw Error(${JSON.stringify(generic)})}`,
    'getRecommendSheetsByTag'),e=>e.code!=='rate_limited')
  await assert.rejects(()=>invoke(
    `module.exports.getMediaSource=async()=>{try{await fetch('https://example.org')}catch(e){};throw Error(${JSON.stringify(generic)})}`,
    'getMediaSource',[],async()=>{throw Object.assign(Error('上游请求超时'),{code:'timeout'})}),
    e=>e.code==='timeout'&&e.message==='上游请求超时')
})

test('共享限流期限使用 Retry-After 秒数或日期，浏览器合并不得缩短已有期限，UI 分别提示听书与限流',()=>{
  const now=Date.UTC(2026,11,22)
  assert.equal(retryDeadline('120',now),now+120000)
  assert.equal(retryDeadline(new Date(now+180000).toUTCString(),now),now+180000)
  assert.equal(retryDeadline(null,now),now+60000)
  assert.equal(mergeCooldown(now+120000,now+30000),now+120000)
  assert.equal(mergeCooldown(now+120000,now+180000),now+180000)
  assert.equal(mergeCooldown(now+120000,'invalid'),now+120000)
  assert.equal(isRateLimitedError({code:'rate_limited'}),true)
  assert.equal(isRateLimitedError({code:'network'}),false)
  assert.match(limitedSourcesMessage(['酷我听书'],'听书'),/酷我听书.*上游服务暂时限流/)
  assert.match(limitedSourcesMessage(['酷我听书'],'搜索',true),/已显示其余内容/)
})
