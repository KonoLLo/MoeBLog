import { readVideoSetting, writeVideoSetting } from './videoHistory'

const KEY = 'moeblog.video.keywords'
const limit = 20
const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase()

export function readKeywords(): string[] {
  try {
    const data: unknown = JSON.parse(readVideoSetting(KEY) || '[]')
    if (Array.isArray(data)) return data.filter(v => typeof v === 'string' && v.trim() && v.length <= 40).slice(0, limit)
  } catch { /* 存储不可用时照常搜索。 */ }
  return []
}

export function updateKeywords(list: string[], keyword: string, remove = false) {
  const word = keyword.trim()
  const rest = list.filter(value => normalize(value) !== normalize(word))
  const next = remove || !word || word.length > 40 ? rest : [word, ...rest].slice(0, limit)
  writeVideoSetting(KEY, JSON.stringify(next))
  return next
}

export function suggestKeywords(list: string[], keyword: string) {
  const query = normalize(keyword)
  return list.filter(word => normalize(word).includes(query)).slice(0, 6)
}
