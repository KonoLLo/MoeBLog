import { runSources } from '@/lib/mediaTasks'

export function isFeaturedChart(title: string) {
  return /排行|最热|最熱|热榜|熱榜|榜單|榜单|畅销|暢銷|[周季年月日週总總气氣票销銷藏读讀击擊荐薦分评評赏賞]榜|\brankings?\b/i.test(title)
}

const updates = /更新|上架|新着|updates/i
const recommendations = /推荐|推薦|精选|精選|全部/

// 只调整精选页的展示顺序和预览数量，保留原栏目供「查看全部」使用。
export function featuredPanels<Row extends { title: string; ranked: boolean; items: unknown[] }>(
  rows: readonly Row[],
): { row: Row; rail: boolean; items: Row['items'][number][] }[] {
  const split = rows.length === 2
  const reverse = split && !rows[0].ranked &&
    (rows[1].ranked || (updates.test(rows[0].title) && recommendations.test(rows[1].title)))
  const ordered = reverse ? [rows[1], rows[0]] : rows
  return ordered.map((row, index) => ({
    row,
    rail: split && index === 1,
    items: row.items.slice(0, split && index === 0 ? 3 : 6),
  }))
}

// 只对精选预览选栏，分类菜单仍使用书源声明的完整列表。
export function featuredOrder<T>(
  entries: T[],
  describe: (entry: T) => { title: string; ranked: boolean },
) {
  const pending = entries.map(entry => {
    const { title, ranked } = describe(entry)
    const priority = updates.test(title) ? 2 : recommendations.test(title) ? 1 : 0
    return { entry, ranked: ranked || isFeaturedChart(title), priority }
  })
  const regular = pending.filter(x => !x.ranked)
  const preferred = regular.findIndex(x => x.priority === 2)
  const main = preferred < 0 ? regular.findIndex(x => x.priority === 1) : preferred
  if (main > 0) regular.unshift(...regular.splice(main, 1))
  const charts = pending.filter(x => x.ranked)
  return { regular, charts }
}

export async function loadFeatured<T, Row extends { ranked: boolean }>(
  entries: T[], signal: AbortSignal,
  describe: (entry: T) => { title: string; ranked: boolean },
  load: (entry: T) => Promise<Row | null>,
  signature: (row: Row) => string,
  publish: (rows: Row[], added: Row) => void,
) {
  const { regular, charts } = featuredOrder(entries, describe)
  const order = [...regular, ...charts]
  const ready = new Map<T, Row>()
  const seen = new Set<string>()
  // 首选更新和榜单。栏目失败、为空或内容重复时，最多再补试两轮。
  for (let attempt = 0; attempt < 3 && ready.size < 2 && !signal.aborted; attempt++) {
    const rows = [...ready.values()]
    const choices = []
    if (!rows.some(row => !row.ranked) && regular.length) choices.push(regular.shift()!)
    if (!rows.some(row => row.ranked) && charts.length) choices.push(charts.shift()!)
    while (choices.length + rows.length < 2 && (regular.length || charts.length)) {
      choices.push(regular.shift() ?? charts.shift()!)
    }
    if (!choices.length) break
    await runSources(choices, signal, choice => load(choice.entry), (row, choice) => {
      if (!row) return
      const key = signature(row)
      if (seen.has(key)) return
      seen.add(key)
      const added = { ...row, ranked: choice.ranked }
      ready.set(choice.entry, added)
      publish(order.flatMap(({ entry }) => ready.get(entry) ?? []), added)
    })
  }
}
