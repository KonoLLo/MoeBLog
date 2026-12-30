import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { Hono } from 'hono'
import { loadModule } from './load-module.mjs'
import { mockBucket } from './fixtures/maintenance.mjs'

const { archive, backupId, BackupError } = await loadModule('src/modules/maintenance/archive.ts')
const { BACKUP_ROOT } = await loadModule('src/lib/backupPath.ts')
const { default: img } = await loadModule('src/modules/img/index.ts')
const { backendFor } = await loadModule('src/modules/img/backends.ts')
const app = new Hono().route('/api/img', img)
const secret = () => randomBytes(32).toString('hex')
const data = { table: 'site_config', after: 0, next: null, rows: [['site_name','archive-plaintext-marker',1]] }
const manifest = (origin = 'manual', at = Date.now()) => ({
  version: 1, origin, at, id: backupId(at), modules: ['config'], counts: { config: 1 },
  pages: 1, bytes: 90, images: false, imageCount: 0,
})

// 只模拟 R2 对象操作，使用生产归档代码和真实 Web Crypto。list 默认不带自定义元数据。
async function fixture() {
  const { objects, bucket } = mockBucket()
  const env = { IMG_BUCKET: bucket, BACKUP_SECRET: secret() }
  return { objects, bucket, env, store: await archive(env) }
}

test('归档使用独立密钥和随机 IV，拒绝篡改、调换页、调换备份和清单损坏', async () => {
  const { objects, bucket, env, store } = await fixture()
  await assert.rejects(archive({ ...env, BACKUP_SECRET: 'not-a-key' }), BackupError)
  await assert.rejects(archive({ BACKUP_SECRET: secret() }), BackupError)
  await store.test()
  assert.equal(objects.size, 0)
  const a = manifest(), b = manifest()
  await store.savePage(a.id, 0, data)
  const first = [...objects.keys()][0]
  const original = objects.get(first)
  assert(first.startsWith(BACKUP_ROOT))
  assert.equal(original.body.includes('archive-plaintext-marker'), false)
  assert.match(original.httpMetadata.cacheControl, /no-store/)
  await store.savePage(a.id, 0, data)
  assert.notDeepEqual(objects.get(first).body, original.body)
  await store.savePage(a.id, 1, data)
  await store.savePage(b.id, 0, data)
  assert.deepEqual(await store.readPage(a.id, 0), data)
  for (const key of [...objects.keys()].filter(k => k !== first)) {
    await bucket.put(first, objects.get(key).body)
    await assert.rejects(store.readPage(a.id, 0), BackupError)
  }
  original.body[14] ^= 1
  await bucket.put(first, original.body)
  await assert.rejects(store.readPage(a.id, 0), BackupError)
  await store.publish(b)
  assert.deepEqual(await store.manifest(b.id), b)
  const other = await archive({ ...env, BACKUP_SECRET: secret() })
  assert.deepEqual((await other.list()).entries, [])
  await assert.rejects(other.manifest(b.id), BackupError)
  objects.get([...objects.keys()].find(k => k.includes('/index/'))).body[0] ^= 1
  await assert.rejects(store.manifest(b.id), BackupError)
})

test('月份路径原图与缩略图可补回，不覆盖现有照片，拒绝异常路径和对象调换', async () => {
  const { objects, bucket, store } = await fixture()
  const id = backupId(), paths = ['202612/photo-1.jpg', '202612/thumb_1.webp']
  for (const [i, path] of paths.entries()) {
    const original = randomBytes(100)
    await bucket.put(path, original)
    await store.image(id, 0, i, path, false)
    await bucket.delete(path)
    await store.image(id, 0, i, path, true)
    assert.deepEqual(objects.get(path).body, original)
    assert.equal(objects.get(path).httpMetadata.contentType, ['image/jpeg','image/webp'][i])
    await bucket.put(path, 'replacement')
    await store.image(id, 0, i, path, true)
    assert.equal(objects.get(path).body.toString(), 'replacement')
  }
  const [first, second] = [...objects.keys()].filter(k => k.startsWith(BACKUP_ROOT))
  assert(!first.includes('photo-1'))
  await bucket.put(first, objects.get(second).body)
  await bucket.delete(paths[0])
  await assert.rejects(store.image(id, 0, 0, paths[0], true), BackupError)
  assert(!objects.has(paths[0]))
  for (const path of ['202612/../a.jpg','202612/x.svg', BACKUP_ROOT + 'file.jpg','202612/other/a.jpg']) {
    await assert.rejects(store.image(id, 0, 0, path, true), BackupError)
  }
})

test('列表按密钥分区并分页，清理仅移除目标备份及过期自动副本，保留手动和其他站点数据', async () => {
  const { objects, bucket, env, store } = await fixture()
  const other = await archive({ ...env, BACKUP_SECRET: secret() })
  const manual = manifest()
  await bucket.put('202612/site.jpg', 'existing')
  await other.publish(manual)
  await other.savePage(manual.id, 0, data)
  await store.publish(manual)
  const auto = []
  for (let i = 1; i <= 31; i++) {
    const item = manifest(i <= 3 ? 'auto' : 'manual', manual.at - i)
    if (i <= 3) auto.push(item)
    await store.savePage(item.id, 0, data)
    await store.publish(item)
  }
  const first = await store.list()
  assert.equal(first.entries.length, 30)
  assert.equal(first.entries[0].id, manual.id)
  const last = await store.list(first.cursor)
  assert.equal(last.entries.length, 2)
  assert.equal(last.cursor, undefined)
  await store.prune(1)
  await assert.rejects(store.manifest(auto[1].id))
  await assert.rejects(store.readPage(auto[2].id, 0))
  assert.deepEqual(await store.manifest(auto[0].id), auto[0])
  assert.deepEqual(await store.manifest(manual.id), manual)
  await assert.rejects(store.remove('../'), BackupError)
  await store.remove(manual.id)
  await assert.rejects(store.manifest(manual.id))
  assert.deepEqual(await other.manifest(manual.id), manual)
  assert.deepEqual(await other.readPage(manual.id, 0), data)
  assert.equal(objects.get('202612/site.jpg').body.toString(), 'existing')
})

test('图床接口拒绝读取、写入或删除保留目录及编码变体，正常图片仍可访问', async () => {
  const { env, bucket, store, objects } = await fixture()
  const backend = backendFor(env, {}, 'r2')
  await store.publish(manifest())
  const path = [...objects.keys()][0]
  const preserved = objects.get(path)
  for (const key of [path, path.replace('__', '%5f%5f'), path.replace('__','%255f%255f')]) {
    const result = await app.request('/api/img/r2/' + key, {}, env)
    assert.equal(result.status, 404)
    await assert.rejects(backend.upload(key, new ArrayBuffer(8), 'image/png'))
    await assert.rejects(backend.remove(key))
  }
  assert.equal(objects.get(path), preserved)
  await bucket.put('202612/x.png', 'normal')
  const res = await app.request('/api/img/r2/202612/x.png', {}, env)
  assert.equal(res.status, 200)
  assert.equal(await res.text(), 'normal')
})
