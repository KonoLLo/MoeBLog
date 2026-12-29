// Only local, same-source Venera navigation. Data never becomes a URL or method name.
export type ExploreTarget = { kind?: 'search'; category: string; param: string | null }
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype
const keys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every(k => allowed.includes(k))
function text(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 256 && !!v.trim() && !/[\u0000-\u001f\u007f/\\%]/u.test(v) &&
    !/(?:https?|ftp|file|data|javascript|blob|mailto|ws|wss):/i.test(v)
}
export function exploreTarget(value: unknown): ExploreTarget | null {
  let page: unknown, category: unknown, param: unknown
  if (typeof value === 'string') {
    if (value.length > 525) return null
    const sep = value.indexOf(':')
    if (sep < 0) return null
    page = value.slice(0, sep)
    category = value.slice(sep + 1)
    if (page === 'category') {
      const parts = (category as string).split('@')
      if (parts.length > 2) return null
      category = parts[0]
      param = parts[1]
    }
  } else if (record(value)) {
    let attrs: Record<string, unknown>
    if ('page' in value) {
      if (!keys(value, ['page','attributes']) || !record(value.attributes)) return null
      page = value.page
      attrs = value.attributes
    } else {
      if (!keys(value, ['action','keyword','param'])) return null
      page = value.action
      attrs = { keyword: value.keyword, ...('param' in value ? {param:value.param} : {}) }
    }
    // A source may define its own filter grammar. Until options can be validated
    // against its declarations, only empty options are accepted.
    if ('options' in attrs && (!Array.isArray(attrs.options) || attrs.options.length !== 0)) return null
    if (page === 'search') {
      if (!keys(attrs, ['text','keyword','options']) || ('text' in attrs && 'keyword' in attrs)) return null
      category = attrs.text ?? attrs.keyword
    } else if (page === 'category') {
      if (!keys(attrs, ['category','keyword','param','options']) || ('category' in attrs && 'keyword' in attrs)) return null
      category = attrs.category ?? attrs.keyword
      param = attrs.param
    }
  } else return null
  if (!text(category) || category.startsWith('__')) return null
  if (page === 'search') return {kind:'search',category,param:null}
  if (page !== 'category' || (param != null && !text(param))) return null
  return {category,param:param == null ? null : param}
}
