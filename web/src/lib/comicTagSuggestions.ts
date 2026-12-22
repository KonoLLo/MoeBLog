/** Small, original, provider-agnostic hints. No site dictionary, history or network.
 * The UI inserts ordinary text only; it does not claim a source's advanced
 * namespace syntax or invoke arbitrary source callbacks.
 */
const TAGS = [
  ['adventure','冒险'], ['animals','动物'], ['art','艺术'],
  ['comedy','喜剧'], ['cooking','美食'], ['daily life','日常'],
  ['fantasy','奇幻'], ['friendship','友情'], ['history','历史'],
  ['music','音乐'], ['mystery','悬疑'], ['nature','自然'],
  ['school life','校园'], ['science fiction','科幻'], ['sports','运动'],
  ['travel','旅行'], ['full color','全彩'], ['webtoon','条漫'],
] as const

export interface SearchTextSuggestion { value:string; label:string; detail:string }

export function comicTagSuggestions(input:string): SearchTextSuggestion[] {
  if (typeof input !== 'string' || input.length > 40 || /[\u0000-\u001f\u007f]/.test(input)) return []
  const match = input.match(/(?:^| )(\p{L}[\p{L}\p{N}-]*)$/u)
  if (!match) return []
  const token = match[1].normalize('NFC').toLocaleLowerCase()
  if (!token || (/^[a-z0-9-]+$/.test(token) && token.length < 2)) return []
  const base = input.slice(0,input.length-match[1].length)
  return TAGS.filter(([tag,zh]) => tag.startsWith(token) || zh.startsWith(token))
    .map(([label,detail]) => ({label,detail,value:base+label+' '}))
    .filter(item => item.value.length<=40 && item.value.trim()!==input.trim())
    .slice(0,6)
}
