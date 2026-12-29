const digits = '零一二三四五六七八九'
const units: Record<string, number> = { 十:10, 百:100, 千:1000, 万:10000 }

export function chapterNumber(text: string) {
  if (/^\d+$/.test(text)) return Number(text)
  let total = 0, group = 0, n = 0
  for (const char of text.replaceAll('〇','零').replaceAll('两','二')) {
    const unit = units[char]
    if (!unit) n = n * 10 + digits.indexOf(char)
    else {
      if (unit === 10000) {
        total += (group + n || 1) * unit
        group = 0
      } else group += (n || 1) * unit
      n = 0
    }
  }
  return total + group + n
}

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '')

export function searchChapters<T extends {name:string}>(list:T[], query:string) {
  const kw = normalize(query)
  if (!kw) return list
  const number = kw.match(/^(?:第)?(\d+)(?:章|话|回|节|集)?$/)
  if (number) {
    let numbered = false
    const exact = list.filter(item => {
      const title = normalize(item.name || '')
      const match = title.match(/第?(\d+|[零〇一二两三四五六七八九十百千万]+)[章话回节集]/) ||
        title.match(/^(\d+)(?!\d)/)
      if (match) numbered = true
      return match && chapterNumber(match[1]) === Number(number[1])
    })
    if (numbered) return exact
  }
  return list.filter(item => normalize(item.name || '').includes(kw))
}
