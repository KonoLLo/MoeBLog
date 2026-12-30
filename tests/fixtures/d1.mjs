// 用测试自己的 SQLite 连接执行 D1 语句，整批成功才提交，失败时回滚。
export function mockD1(sql) {
  function prepare(query, args = []) {
    const all = () => {
      const results = sql.prepare(query).all(...args)
      const meta = sql.prepare('SELECT changes() AS changes, last_insert_rowid() AS last_row_id').get()
      return { results, meta }
    }
    return { bind: (...values) => prepare(query, values), all, run: all, first: () => all().results[0] ?? null }
  }

  async function batch(statements) {
    sql.exec('BEGIN')
    try {
      const results = statements.map(statement => statement.all())
      sql.exec('COMMIT')
      return results
    } catch (error) {
      sql.exec('ROLLBACK')
      throw error
    }
  }

  return { prepare, batch }
}
