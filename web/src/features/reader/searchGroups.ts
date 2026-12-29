function normalize(value: string) {
  return typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ') : ''
}

export function searchTitle(value: string): string {
  return normalize(value).replace(/^《(.+)》$/, '$1').trim()
}

export function searchAuthor(value = '') {
  const name = normalize(value).replace(/^(?:作者|author)\s*:\s*/, '').replace(/\s+著$/, '')
  return /^(?:未知|不详|不詳|佚名|匿名|暂无|暫無|unknown|anonymous|n\/a|[-—]+)$/.test(name) ? '' : name
}

type Source = string | number

/** 仅折叠当前页，菜单可选已缓存的跨页结果。主卡片始终沿用本页最先到达的原始对象。 */
export function groupResults<T>(items: readonly T[], options: {
  enabled: boolean
  title: (item: T) => string
  source: (item: T) => Source
  edition: (item: T) => string
  namedResults: (title: string) => readonly T[]
}) {
  const { enabled, title, source, edition, namedResults } = options
  const rows: { item: T; versions: readonly T[] }[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const name = enabled && searchTitle(title(item))
    if (!name) {
      rows.push({ item, versions: [item] })
      continue
    }
    const identity = edition(item)
    const key = JSON.stringify([name, identity])
    if (seen.has(key)) continue
    const versions = namedResults(title(item)).filter(other => edition(other) === identity)
    // 同一源有多个不同 ID 时，无法判定它们分别对应其他源的哪一个版本。
    if (versions.length < 2 || new Set(versions.map(source)).size !== versions.length) {
      rows.push({ item, versions: [item] })
      continue
    }
    seen.add(key)
    rows.push({ item, versions })
  }
  return rows
}
