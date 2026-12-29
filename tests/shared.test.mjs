import assert from 'node:assert/strict'
import test from 'node:test'
import { reactive } from 'vue'
import { loadModule } from './load-module.mjs'

const { mediaBookmark } = await loadModule('@shared/media/mediaShelf.ts')
const { albumImageIds, updateAlbumSelection, GALLERY_ALBUM_BATCH_LIMIT } = await loadModule('@shared/image/galleryAlbumBatch.ts')
const { imageDimensions, validThumbnail } = await loadModule('@shared/image/imageThumbnail.ts')
const { sniffImageMime } = await loadModule('@shared/image/sniffImageMime.ts')
const { sanitizeMetingValue } = await loadModule('@shared/media/metingConfig.ts')

test('书架同步保留用户标记，排除本地数据，只有漫画能携带图片书签', () => {
  const picture = { chapter: 'c1', label: '扉页', page: 0 }
  const item = reactive({
    source: 's1', id: 'b1', title: '夜航', pinned: true, tags: ['旅途', 42],
    pictures: [{ ...picture, cache: 'local' }], scanError: '离线', sourceConfig: { rules: [] },
  })
  const common = {
    source: 's1', id: 'b1', title: '夜航', sub: '', pinned: true, finished: false, later: false,
    tags: ['旅途'],
  }
  const payload = kind => JSON.parse(JSON.stringify(mediaBookmark(kind, item)))
  assert.deepEqual(payload('book'), common)
  assert.deepEqual(payload('comic'), { ...common, pictures: [picture] })
  item.pictures[0].page = -1
  assert.equal(mediaBookmark('comic', item), null)
})

test('相册跨页选择按 ID 去重，超限时保留原选择', () => {
  const selected = updateAlbumSelection([4, 2], [2, 5], true)
  assert.deepEqual(selected, [4, 2, 5])
  assert.deepEqual(updateAlbumSelection(selected, [2], false), [4, 5])
  const full = Array.from({ length: GALLERY_ALBUM_BATCH_LIMIT }, (_, i) => i + 1)
  assert.equal(updateAlbumSelection(full, [full.length + 1], true), null)
  assert.equal(full.length, GALLERY_ALBUM_BATCH_LIMIT)
  assert.deepEqual(albumImageIds([4, 2, 4]), [4, 2])
  assert.equal(albumImageIds([4, 0]), null)
})

test('WebP 原图可识别尺寸，缩略图必须完整且边长不超限', () => {
  // 两张本地合成的纯白无损 WebP，分别为 3×2 和 481×2。
  const small = Uint8Array.from(Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAkAAAAfQ//73v/+BiOh/AAA=', 'base64'))
  const large = Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAv4EEAAAfQ//73v/+BiOh/AAA=', 'base64')
  assert.equal(sniffImageMime(small.buffer), 'image/webp')
  assert.deepEqual(validThumbnail(small), { mime: 'image/webp', width: 3, height: 2 })
  assert.deepEqual(imageDimensions(large), { mime: 'image/webp', width: 481, height: 2 })
  assert.equal(validThumbnail(large), null)
  assert.equal(validThumbnail(small.subarray(0, -1)), null)
})

test('Meting 地址允许标准占位符，拒绝本地地址和重复参数', () => {
  const api = 'https://music.example.org/api?server=:server&type=:type&id=:id'
  assert.equal(sanitizeMetingValue('music_api', api), api)
  assert.equal(sanitizeMetingValue('music_api', 'https://music.local/api'), null)
  assert.equal(sanitizeMetingValue('music_api', api + '&id=42'), null)
  assert.equal(sanitizeMetingValue('music_api', '  '), '')
})
