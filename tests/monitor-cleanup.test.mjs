import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

// 不跑 ANALYZE，覆盖新建 D1 库尚无查询统计时的查询计划。
test('监控清理按节点和时间走索引，保留七天边界并覆盖离线节点', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const source = readFileSync(new URL('../src/modules/monitor/index.ts', import.meta.url), 'utf8')
  const sql = source.match(/DELETE FROM monitor_records WHERE [^'`"]*ts < \?/i)?.[0]
  assert.ok(sql, '没有找到上报后的历史清理语句')
  db.exec(readFileSync(new URL('../migrations/0005_monitor.sql', import.meta.url), 'utf8'))
  db.exec(`
    INSERT INTO monitor_nodes (name, token, created_at, last_seen)
      VALUES ('online', 'a', 1, 999999), ('offline', 'b', 1, 1);
    WITH RECURSIVE minutes(n) AS (
      VALUES(0) UNION ALL SELECT n+1 FROM minutes WHERE n < 10080
    )
    INSERT INTO monitor_records (node_id, ts)
      SELECT id, 60*n FROM monitor_nodes CROSS JOIN minutes;
  `)
  const cutoff = 60
  const plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all(cutoff).map(row => row.detail).join('\n')
  assert.doesNotMatch(plan, /SCAN monitor_records/i)
  assert.match(plan, /SEARCH monitor_records .*node_id=\? AND ts<\?/i)
  const cleanup = db.prepare(sql)
  assert.equal(cleanup.run(cutoff).changes, 2)
  assert.equal(cleanup.run(cutoff).changes, 0)
  const rows = db.prepare('SELECT node_id, MIN(ts) AS oldest, COUNT(*) AS n FROM monitor_records GROUP BY node_id ORDER BY node_id').all()
  assert.deepEqual(rows.map(r => [r.node_id, r.oldest, r.n]), [[1, cutoff, 10080], [2, cutoff, 10080]])
})

test('七天趋势按时间桶取样，最新记录不被固定行数截断', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(readFileSync(new URL('../migrations/0005_monitor.sql', import.meta.url), 'utf8'))
  db.exec(`
    INSERT INTO monitor_nodes (name, token, created_at) VALUES ('node','a',1);
    WITH RECURSIVE minutes(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM minutes WHERE n < 10079)
    INSERT INTO monitor_records (node_id, ts) SELECT 1, 60*n FROM minutes;
  `)
  const source = readFileSync(new URL('../src/modules/monitor/index.ts', import.meta.url), 'utf8')
  const query = source.match(/`(SELECT ts, cpu,[\s\S]*?ORDER BY ts ASC)`/)?.[1]
  assert.ok(query)
  const rows = db.prepare(query).all(1, 1, 0, 0, Math.ceil(168*3600/2000))
  assert.ok(rows.length <= 2001)
  assert.ok(rows[0].ts <= 360)
  assert.equal(rows.at(-1).ts, 10079*60)
})
