import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { loadModule } from './load-module.mjs'

const { default: extra } = await loadModule('./src/modules/extra/index.ts')
const { default: monitor } = await loadModule('./src/modules/monitor/index.ts')
const { appendSample } = await loadModule('@/features/monitor/trend.ts')
const { sameVideoProgress } = await loadModule('@/features/video/videoHistory.ts')
const { useBookSearch } = await loadModule('@/features/book/useBookSearch.ts')

test('小说搜索只为展示的版本补封面，切换书源和离开结果页取消过期工作', async () => {
  const calls = []
  const nav = { stage: { value: 'results' }, searchScope: { abort() {} }, err: {} }
  const search = useBookSearch(nav, {
    fillMissingCovers(items, signal) { calls.push({ ids: items.map(b => b.srcIndex), signal }) },
  }, { resetCategory() {} })
  search.results.value = [0, 1, 2].map(srcIndex => ({ name: '夜航', author: '甲', srcIndex }))
  await Promise.resolve()
  assert.deepEqual(calls[0].ids, [0])
  search.resultSrcFilter.value = 2
  await Promise.resolve()
  assert.equal(calls[0].signal.aborted, true)
  assert.deepEqual(calls[1].ids, [2])
  search.resultSrcFilter.value = -1
  search.grouped.value = false
  await Promise.resolve()
  assert.deepEqual(calls[2].ids, [0, 1, 2])
  nav.stage.value = 'detail'
  search.results.value = []
  await Promise.resolve()
  assert.equal(calls[2].signal.aborted, true)
  assert.equal(calls.length, 3)
})

test('视频只合并完全相同的最新进度，回退、换集和补封面都正常写入', () => {
  const item = { site_name: '甲', video_id: '42', episode: '02', title: '夜航', position_sec: 20, duration_sec: 900 }
  assert.equal(sameVideoProgress({ ...item, at: 1 }, item), true)
  assert.equal(sameVideoProgress(undefined, item), false)
  for (const diff of [{ position_sec: 10 }, { episode: '03' }, { cover: 'cover' }, { duration_sec: 901 }, { site_name: '乙' }]) {
    assert.equal(sameVideoProgress(item, { ...item, ...diff }), false)
  }
})

// 用内存 SQLite 执行路由实际生成的 SQL，同时记录 D1 语句和 KV 访问。
function fixture(t, migration) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(readFileSync(new URL('../migrations/' + migration, import.meta.url), 'utf8'))
  const sql = [], kv = []
  const env = {
    DB: {
      prepare(query) {
        const statement = db.prepare(query)
        let values = []
        return {
          bind(...args) { values = args; return this },
          all() { sql.push(query); return { results: statement.all(...values) } },
        }
      },
      batch(queries) { return queries.map(q => q.all()) },
    },
    CACHE: { get(key) { kv.push(key) }, put(key) { kv.push(key) } },
  }
  async function get(app, url) {
    const response = await app.request(url, {}, env, { waitUntil() {} })
    assert.equal(response.status, 200)
    return response.json()
  }
  return { db, sql, kv, get }
}

test('相册首屏缓存计数，追加图片不读写 KV、不再统计，旧客户端仍能取得目录', async t => {
  const { db, sql, kv, get } = fixture(t, '0003_anime_albums.sql')
  db.exec(`CREATE TABLE images(id INTEGER PRIMARY KEY, url TEXT, thumb_url TEXT, mime TEXT, size INTEGER);
    INSERT INTO images(id) VALUES(1);
    WITH RECURSIVE rows(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM rows WHERE n < 124)
    INSERT INTO albums(name, image_id, created_at) SELECT 'test', 1, n FROM rows;`)
  const first = await get(extra, '/albums?name=test')
  assert.deepEqual(first.folders, [{ name: 'test', n: 124 }])
  assert.equal(first.images.length, 120)
  assert.equal(first.more, true)
  assert.equal(kv.length, 2)
  sql.length = kv.length = 0
  const url = '/albums?name=test&before=' + first.images.at(-1).id
  const next = await get(extra, url + '&folders=0')
  assert.equal(sql.length, 1)
  assert.doesNotMatch(sql[0], /GROUP BY/)
  assert.deepEqual(next.images.map(r => r.id), [4, 3, 2, 1])
  assert.equal(next.more, false)
  assert.equal(next.folders, undefined)
  assert.deepEqual((await get(extra, url)).folders, first.folders)
  assert.deepEqual(kv, [])
})

test('节点连续上报时增量结果与重新读趋势一致，漏报、跨版本时回退', async t => {
  const { db, get } = fixture(t, '0005_monitor.sql')
  db.exec(`ALTER TABLE monitor_nodes ADD COLUMN interval_sec INTEGER DEFAULT 60;
    INSERT INTO monitor_nodes(name,token,created_at) VALUES ('test','unused',0);`)
  const now = 1800000000
  t.mock.method(Date, 'now', () => now * 1000)
  const add = db.prepare('INSERT INTO monitor_records(node_id,ts,cpu) VALUES(1,?,?)')
  const update = db.prepare('UPDATE monitor_nodes SET last_seen=? WHERE id=1')
  for (let ts = now - 86400; ts < now; ts += 60) add.run(ts, 12)
  const ranges = [1, 6, 24]
  const history = hours => get(monitor, '/records?id=1&hours=' + hours)
  const snapshots = await Promise.all(ranges.map(history))
  add.run(now, 14)
  update.run(now)
  const { nodes: [sample], sampledAt } = await get(monitor, '/nodes')
  assert.equal(sample.previous_ts, now - 60)
  assert.equal(sample.ts, now)
  for (const [i, hours] of ranges.entries()) {
    const { records, step } = snapshots[i]
    const next = appendSample(records, sample, sampledAt, hours, step)
    const points = rows => rows.map(r => [r.ts, r.cpu])
    assert.deepEqual(points(next), points((await history(hours)).records))
    assert.equal(appendSample(next, sample, sampledAt, hours, step), next)
    assert.equal(appendSample(records.slice(0, -1), sample, sampledAt, hours, step), undefined)
    assert.equal(appendSample(records, sample, sampledAt, hours, 0), undefined)
  }
})

test('趋势滑窗淘汰过期记录，同一个时间桶只保留最后一条', () => {
  const sample = { ts: 90035, previous_ts: 90005 }
  assert.deepEqual(appendSample([{ ts: 3634 }, { ts: 3635 }, { ts: 90005 }], sample, 90035, 24, 45),
    [{ ts: 3635 }, sample])
})
