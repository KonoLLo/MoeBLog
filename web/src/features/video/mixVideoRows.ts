/** 首页交替展示两个来源。追加 Emby 下一批时，已经翻过的页保持原顺序。 */
export function mixVideoRows<A, B>(local: A[], remote: B[]): (A | B)[] {
  if (!remote.length) return local
  const pairs = Math.min(4, local.length, remote.length)
  const rows: (A | B)[] = []
  for (let i = 0; i < pairs; i++) rows.push(local[i], remote[i])
  return [...rows, ...local.slice(pairs), ...remote.slice(pairs)]
}
