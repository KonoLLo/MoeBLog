// 小说书源规则解析。规则支持 CSS 选择器（含 @css: 前缀）、「阅读」简写、JSON 路径、正则和整条 <js>，
// 不支持 XPath（边缘运行时没有原生实现）。请求支持 GET/POST 和书源自带的请求头，但没有 cookie 罐。

export interface BookSource {
  /** 服务端书源 ID，用于申请带源身份的转发密钥（代理据此注入配置） */
  sourceId?: number
  bookSourceUrl: string
  bookSourceName?: string
  name?: string
  /** 旧版书源把搜索地址放在顶层，不在 ruleSearch 里 */
  searchUrl?: string
  /** 分类列表：「分类名::地址」一行一个 */
  exploreUrl?: string
  /** 书源自带的请求头（JSON 字符串）。我们没有 cookie 罐，只透传、不保存 */
  header?: string
  ruleSearch?: {
    url?: string
    bookList?: string
    name?: string
    author?: string
    bookUrl?: string
    coverUrl?: string
  }
  /** 不少书源没单独配搜索，直接复用发现页的地址和规则 */
  ruleExplore?: {
    url?: string
    bookList?: string
    name?: string
    author?: string
    bookUrl?: string
    coverUrl?: string
  }
  ruleToc?: { chapterList?: string; chapterName?: string; chapterUrl?: string; reverse?: boolean; nextTocUrl?: string }
  ruleContent?: { content?: string; replaceRegex?: string; nextContentUrl?: string }
}

export interface BookItem {
  name: string
  author: string
  url: string
  cover: string
}

export interface Chapter {
  name: string
  url: string
}

/* ---------- 网络：走本站转发 ---------- */

const keyCache = new Map<string, { key: string; exp: number }>()

async function fetchKey(url: string, referer: string, sourceId?: number, sourceKey?: string): Promise<string> {
  const host = new URL(url).host
  const cacheKey = `${sourceId ?? ''}|${sourceKey ?? ''}|${host}`
  const cached = keyCache.get(cacheKey)
  if (cached && cached.exp > Date.now()) return cached.key

  const body: Record<string, unknown> = { base: url, referer: referer || '' }
  if (sourceId != null) body.sourceId = sourceId
  if (sourceKey) body.sourceKey = sourceKey
  const r = await fetch('/api/read/sign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const d = await r.json()
  if (!r.ok) throw new Error(d.error || '申请转发密钥失败')
  keyCache.set(cacheKey, { key: d.key, exp: Date.now() + (d.ttl - 60) * 1000 })
  return d.key
}

/** fetch 的 text() 永远按 UTF-8 解，不看响应头的 charset，源站是 GBK 就整页乱码 */
async function decodeBody(r: Response): Promise<string> {
  const buf = await r.arrayBuffer()
  const m = (r.headers.get('Content-Type') || '').match(/charset\s*=\s*["']?\s*([\w-]+)/i)
  try {
    return new TextDecoder(m ? m[1].toLowerCase() : 'utf-8').decode(buf)
  } catch {
    return new TextDecoder('utf-8').decode(buf)
  }
}

async function getText(
  url: string,
  referer: string,
  headers: Record<string, string> = {},
  sourceId?: number,
  sourceKey?: string,
): Promise<string> {
  return request(url, referer, { method: 'GET', headers }, sourceId, sourceKey)
}

interface ReqOptions {
  method: 'GET' | 'POST'
  body?: string
  headers: Record<string, string>
}

/** 书源的 header 字段是 JSON 字符串；`<js>` 写法的没法在浏览器里安全执行，直接忽略 */
function sourceHeaders(src: BookSource): Record<string, string> {
  const raw = String(src.header ?? '').trim()
  if (!raw || raw.startsWith('<js>') || raw.startsWith('@js:')) return {}
  try {
    const o = JSON.parse(raw)
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(o ?? {})) out[k.toLowerCase()] = String(v)
    return out
  } catch {
    return {}
  }
}

/**
 * 书源地址后面挂的请求选项：`地址,{"method":"POST","body":"…","headers":{…}}`。
 * 社区里不少源用单引号写，严格 JSON 解析失败时把单引号换成双引号再试一次。
 */
function splitUrlOptions(tpl: string): { url: string; opts: ReqOptions } {
  const blank: ReqOptions = { method: 'GET', headers: {} }
  const i = tpl.indexOf(',')
  if (i < 0) return { url: tpl, opts: blank }
  const rest = tpl.slice(i + 1).trim()
  if (!rest.startsWith('{')) return { url: tpl, opts: blank }

  let o: any = null
  try {
    o = JSON.parse(rest)
  } catch {
    try {
      o = JSON.parse(rest.replace(/'/g, '"'))
    } catch {
      return { url: tpl, opts: blank }
    }
  }

  const headers: Record<string, string> = {}
  for (const [k, v] of Object.entries(o?.headers ?? {})) headers[k.toLowerCase()] = String(v)
  return {
    url: tpl.slice(0, i),
    opts: {
      method: String(o?.method ?? 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET',
      body: o?.body != null ? String(o.body) : undefined,
      headers,
    },
  }
}

/** 源站请求一律走本站转发；书源自己的头用 x-proxy-* 前缀带过去，由代理白名单校验 */
async function request(
  rawUrl: string,
  referer: string,
  opts: ReqOptions,
  sourceId?: number,
  sourceKey?: string,
): Promise<string> {
  /** JS 规则拼出来的地址经常是相对的（阅友小说的书本地址就是 /b/xxx），在这里统一补齐，省得每个调用点各补一遍 */
  const url = abs(rawUrl, referer || '')
  if (!/^https?:\/\//i.test(url)) throw new Error('书源没解析出可用地址，这条规则暂不支持')

  const key = await fetchKey(url, referer, sourceId, sourceKey)
  const headers: Record<string, string> = {}
  for (const [k, v] of Object.entries(opts.headers)) headers['x-proxy-' + k] = v

  const init: RequestInit = { method: opts.method }
  if (opts.body != null) {
    init.body = opts.body
    if (!headers['x-proxy-content-type']) headers['x-proxy-content-type'] = 'application/x-www-form-urlencoded'
  }
  if (Object.keys(headers).length) init.headers = headers

  const r = await fetch(`/proxy/fetch?k=${encodeURIComponent(key)}&u=${encodeURIComponent(url)}`, init)
  if (!r.ok) throw new Error('源站返回 ' + r.status)
  return decodeBody(r)
}

/* ---------- 规则解析 ---------- */

function abs(u: string, base: string): string {
  if (!u) return ''
  try {
    return new URL(u, base).toString()
  } catch {
    return u
  }
}

/** JSON 路径：$.data.list[0].name */
function jsonPath(obj: any, path: string): any {
  const parts = path.replace(/^\$\.?/, '').split(/\.|\[|\]/).filter(Boolean)
  let cur = obj
  for (const p of parts) {
    if (cur == null) return ''
    cur = cur[p]
  }
  return cur ?? ''
}

/* ---------- 「阅读」的简写选择器 ----------
   形如 class.名.序号@tag.名.序号@属性，路径用 @ 串起来，最后一段是属性。
   例：class.newbox.0@tag.ul.0@tag.li   tag.a.0@href
   && 表示依次尝试，取第一个有值的。 */

const READ_ATTRS = new Set(['text', 'html', 'ownText', 'href', 'src', 'title', 'alt', 'id', 'class', 'value'])

const isReadRule = (r: string) => /^(class|tag|id|children)\./.test(r)

/** 整条 <js> 规则走 runJsRule；这里只认 @js:（拼地址用的，语义不同）和没闭合的 <js> */
const isJsRule = (r: string) => r.startsWith('<js>') || r.startsWith('@js:')

/**
 * 规则尾部常挂一段 <js>…</js>（繁简转换、去广告之类）。
 * 整条规则都是 <js> 的情况由 runJsRule 处理；这里剥掉的是尾巴上的，
 * 剩下的选择器通常还能用，顶多拿到原始文本——比整条规则作废强。
 */
function stripJs(rule: string): string {
  return rule.replace(/<js>[\s\S]*?<\/js>/g, '').trim()
}

/** 「阅读」的 CSS 简写会在选择器末尾带序号：div.author.0 是第 0 个匹配 */
function queryAt(root: any, sel: string): any {
  const m = sel.match(/^(.*)\.(\d+)$/)
  if (!m || !m[1]) return root.querySelector(sel)
  return root.querySelectorAll(m[1])[Number(m[2])] ?? null
}

/** `<js>` 规则里的 result：整页取文档的 HTML，节点取自身 outerHTML */
function jsInput(root: any): string {
  if (typeof root === 'string') return root
  if (root?.documentElement) return root.documentElement.outerHTML
  if (root?.outerHTML !== undefined) return root.outerHTML
  if (root?.innerHTML !== undefined) return root.innerHTML
  return String(root ?? '')
}

/**
 * 跑书源里的一段 JS，返回它算出的文本。result 是上游取到的值，baseUrl 是当前页面/书源地址。
 *
 * ⚠ 这是在主线程上跑书源里的代码：它能访问 window，也可能在死循环里卡住页面。
 * 书源由用户在后台导入，是否信任由用户判断；返回值后面照样过 sanitize 白名单。
 * 三种写法依次尝试：单个表达式（`return (code)`）、带顶层 return 的语句块、
 * 以及「最后一个表达式的值就是结果」（阅读的规则常常不写 return，用 eval 取完成值）。
 */
const JS_BLOCKED_GLOBALS = [
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts',
  'Worker', 'SharedWorker', 'caches', 'indexedDB', 'localStorage', 'sessionStorage',
  'document', 'window', 'self', 'globalThis', 'parent', 'top', 'frames', 'navigator',
  'location', 'Image',
]

function runJsExpr(code: string, result: string, baseUrl: string): string {
  if (!code) return ''
  const make = (body: string) => {
    const fn = new Function('result', 'baseUrl', ...JS_BLOCKED_GLOBALS, body)
    return fn(result, baseUrl, ...JS_BLOCKED_GLOBALS.map(() => undefined))
  }
  const attempts: (() => unknown)[] = [
    () => make('return (' + code + ')'),
    () => make(code),
    () => make('return eval(' + JSON.stringify(code) + ')'),
  ]
  for (const run of attempts) {
    let v: unknown
    try {
      v = run()
    } catch {
      continue
    }
    if (v != null && String(v) !== '') return String(v)
  }
  return ''
}

function runJsRule(root: any, code: string, baseUrl = ''): string {
  return runJsExpr(code, jsInput(root), baseUrl)
}

function applyRegex(text: string, re: string, rep: string): string {
  if (!text || !re) return text
  try {
    return text.replace(new RegExp(re, 'g'), rep)
  } catch {
    return text
  }
}

function selectOne(el: any, seg: string): any {
  const [kind, name, idxRaw] = seg.split('.')
  const idx = idxRaw !== undefined ? Number(idxRaw) : 0

  let list: any[] = []
  if (kind === 'class') list = [...el.getElementsByClassName(name)]
  else if (kind === 'tag') list = [...el.getElementsByTagName(name)]
  else if (kind === 'id') {
    const found = el.querySelector(`[id="${name}"]`)
    list = found ? [found] : []
  } else if (kind === 'children') list = [...el.children]
  else return null

  return list[idx] ?? null
}

/** 列表规则要的是「所有匹配」，不是第一个：写了序号才只取那一个 */
function selectAll(el: any, seg: string): any[] {
  const [kind, name, idxRaw] = seg.split('.')

  let list: any[] = []
  if (kind === 'class') list = [...el.getElementsByClassName(name)]
  else if (kind === 'tag') list = [...el.getElementsByTagName(name)]
  else if (kind === 'id') {
    const found = el.querySelector(`[id="${name}"]`)
    list = found ? [found] : []
  } else if (kind === 'children') list = [...el.children]
  else return []

  if (idxRaw !== undefined) {
    const i = Number(idxRaw)
    return list[i] ? [list[i]] : []
  }
  return list
}

function walk(el: any, path: string[]): any {
  let cur = el
  for (const seg of path) {
    if (!cur) return null
    cur = selectOne(cur, seg)
  }
  return cur
}

function splitRead(rule: string): { path: string[]; attr: string } {
  const segs = rule.split('@').map((s) => s.trim()).filter(Boolean)
  const last = segs[segs.length - 1] ?? ''
  const isAttr = READ_ATTRS.has(last) || last.startsWith('data-')
  return isAttr ? { path: segs.slice(0, -1), attr: last } : { path: segs, attr: 'text' }
}

function pickRead(root: any, rule: string, baseUrl: string): string {
  for (const one of rule.split('&&')) {
    const { path, attr } = splitRead(one.trim())
    const el = walk(root, path)
    if (!el) continue

    let v = ''
    if (attr === 'text') v = el.textContent
    else if (attr === 'html') v = el.innerHTML
    else if (attr === 'ownText')
      v = [...el.childNodes]
        .filter((n: Node) => n.nodeType === 3)
        .map((n: Node) => n.textContent)
        .join('')
    else v = el.getAttribute(attr) ?? ''

    v = String(v).trim()
    if (!v) continue
    if (attr === 'href' || attr === 'src') v = abs(v, baseUrl)
    return v
  }
  return ''
}

/** 列表规则：逐级收集所有匹配，最后一段在每个父节点下都取全 */
function pickListRead(root: any, rule: string): any[] {
  for (const one of rule.split('&&')) {
    const { path } = splitRead(one.trim())
    if (!path.length) continue

    let parents: any[] = [root]
    for (const seg of path.slice(0, -1)) {
      const next: any[] = []
      for (const p of parents) next.push(...selectAll(p, seg))
      parents = next
      if (!parents.length) break
    }
    if (!parents.length) continue

    const last = path[path.length - 1]
    const list: any[] = []
    for (const p of parents) list.push(...selectAll(p, last))

    if (list.length) return list
  }
  return []
}

/** 规则形如「选择器@属性」，属性可以是 text / html / href / src 等；末尾可以挂 ##正则##替换 */
function pick(root: any, rule: string | undefined, baseUrl: string): string {
  if (!rule) return ''
  const raw = String(rule).trim()

  // 整条规则就是 <js>…</js>：书源用它做字符串处理（顶点小说的正文规则就是这种）
  const jsOnly = raw.match(/^<js>([\s\S]*?)<\/js>$/)
  if (jsOnly) return runJsRule(root, jsOnly[1].trim(), baseUrl)

  /**
   * 「选择器@属性@js:表达式」是「阅读」的两段式：先按前半截取值，再交给 JS 改写。
   * 书本地址常藏在这一步——阅友小说埋在 onclick 里，爱丽丝书屋用 id 拼出来。
   */
  const jsAt = raw.indexOf('@js:')
  if (jsAt >= 0) {
    const head = raw.slice(0, jsAt).trim()
    const expr = raw.slice(jsAt + 4).trim()
    const got = head ? pick(root, head, baseUrl) : ''
    return runJsExpr(expr, got, baseUrl) || got
  }

  const r = stripJs(raw)
  if (!r) return ''

  if (isJsRule(r)) return ''

  const [head, re = '', ...rest] = r.split('##')
  const rep = rest.join('##')
  // 新版书源的规则带 @css: 前缀（`@css:#hotcontent .item`），剥掉就是普通选择器
  const clean = head.trim().replace(/^@css:\s*/i, '')

  // 带 {{}} 的规则不是选择器，是拼字符串：每个占位符换成它自己那条规则算出来的值
  // （酷我小说的书籍/章节地址就是这么拼的：/novels/api/book/{{$.book_id}}/chapters/{{$.chapter_id}}）
  if (clean.includes('{{')) {
    const joined = clean.replace(/\{\{([^}]+)\}\}/g, (_, expr: string) => String(pick(root, expr.trim(), baseUrl) ?? ''))
    return applyRegex(joined, re, rep)
  }

  if (isReadRule(clean)) return applyRegex(pickRead(root, clean, baseUrl), re, rep)

  if (clean.startsWith('$.') || clean.startsWith('$[')) {
    const v = jsonPath(root, clean)
    const s = typeof v === 'string' ? v : v == null ? '' : String(v)
    return applyRegex(s, re, rep)
  }

  // 「@text」表示取当前元素自身，没有选择器
  const at = clean.lastIndexOf('@')
  const sel = at > 0 ? clean.slice(0, at).trim() : ''
  const attr = at >= 0 ? clean.slice(at + 1).trim() || 'text' : 'text'

  let el: any = null
  try {
    el = sel ? queryAt(root, sel) : root
  } catch {
    return ''
  }
  if (!el) return ''

  let v = ''
  if (attr === 'text') v = el.textContent
  else if (attr === 'html') v = el.innerHTML
  else if (attr === 'ownText')
    v = [...el.childNodes]
      .filter((n: Node) => n.nodeType === 3)
      .map((n: Node) => n.textContent)
      .join('')
  else v = el.getAttribute(attr) ?? ''

  v = String(v).trim()
  if ((attr === 'href' || attr === 'src') && v) v = abs(v, baseUrl)
  return applyRegex(v, re, rep)
}

function pickList(root: any, rule: string | undefined, _baseUrl: string): any[] {
  if (!rule) return []
  const r = stripJs(String(rule).trim()).replace(/^@css:\s*/i, '')
  if (!r) return []

  if (isJsRule(r)) return []
  if (isReadRule(r)) return pickListRead(root, r)

  if (r.startsWith('$.') || r.startsWith('$[')) {
    const v = jsonPath(root, r)
    return Array.isArray(v) ? v : []
  }

  // 有些书源写的不是合法 CSS 选择器，抛错就当没有
  try {
    return [...root.querySelectorAll(r)]
  } catch {
    return []
  }
}

/** ##正则##替换 形式的净化规则 */
function purify(text: string, rule: string | undefined): string {
  if (!rule || !text) return text
  const m = String(rule).match(/^##(.+)##(.*)$/)
  if (!m) return text
  try {
    return text.replace(new RegExp(m[1], 'g'), m[2])
  } catch {
    return text
  }
}

/** 只保留白名单标签和属性，绝不直接渲染源站原始 HTML */
const ALLOWED_TAGS = new Set([
  'P', 'DIV', 'SPAN', 'BR', 'IMG', 'H1', 'H2', 'H3', 'H4',
  'STRONG', 'EM', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'A',
])
const ALLOWED_ATTRS = new Set(['src', 'alt', 'href', 'class'])

function isSafeContentUrl(raw: string): boolean {
  const s = String(raw ?? '').trim()
  if (!s || /[\u0000-\u001f\u007f\\]/.test(s)) return false
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return /^(https?:\/\/|mailto:)/i.test(s)
  return !s.startsWith('//')
}

export function sanitize(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('script,style,iframe,object,embed,link,meta').forEach((e) => e.remove())

  // 只处理 body 内部。html / head / body 本身不能被替换掉。
  for (const el of [...doc.body.querySelectorAll('*')]) {
    if (!el.isConnected) continue
    if (!ALLOWED_TAGS.has(el.tagName)) {
      el.replaceWith(...el.childNodes)
      continue
    }
    for (const a of [...el.attributes]) {
      if (!ALLOWED_ATTRS.has(a.name)) el.removeAttribute(a.name)
      else if ((a.name === 'src' || a.name === 'href') && !isSafeContentUrl(a.value))
        el.removeAttribute(a.name)
    }
  }
  return doc.body.innerHTML
}

function fillUrl(tpl: string | undefined, key: string, page: number): string {
  return String(tpl || '')
    .replace(/\{\{\s*(key|keyword|searchKey)\s*\}\}/g, encodeURIComponent(key))
    .replace(/\{\{\s*page\s*\}\}/g, String(page))
}

const looksLikeJson = (t: string) => /^[\s]*[[{]/.test(t)
const HAS_KEY_SLOT = /\{\{\s*(key|keyword|searchKey)\s*\}\}/

/* ---------- 书源操作 ---------- */

export async function search(src: BookSource, key: string, page = 1): Promise<BookItem[]> {
  const rs = src.ruleSearch || {}
  const re = src.ruleExplore || {}

  // 「阅读」的书源有几套写法：搜索地址可能在 ruleSearch.url，也可能是旧版的顶层 searchUrl；
  // 还有些书源没单独配搜索，直接复用发现页的地址和规则
  let urlTpl = rs.url || src.searchUrl || ''
  if (!urlTpl && re.url && HAS_KEY_SLOT.test(re.url)) urlTpl = re.url
  if (!urlTpl) throw new Error('这个书源没有配置搜索地址')

  // 「阅读」的 JS 规则里最常见的一种是拿 baseUrl 拼路径：
  //   @js:url=baseUrl+"/so/{{key}}.html,{'method':'GET',...}
  // 真正的 JS 函数（function getUrl(key){...}）没法在浏览器里安全执行，那种仍然不支持。
  const { url: tpl, opts } = splitUrlOptions(urlTpl)
  const simple = tpl.match(/^@js:\s*url\s*=\s*baseUrl\s*\+\s*["']([^"']+)["']/i)

  let url: string
  if (simple) {
    url = src.bookSourceUrl.replace(/\/+$/, '') + fillUrl(simple[1], key, page)
  } else if (isJsRule(tpl)) {
    throw new Error('这个书源的搜索地址用了 JS 规则，暂不支持')
  } else {
    url = abs(fillUrl(tpl, key, page), src.bookSourceUrl)
  }

  // 规则同理：搜索规则优先，缺的字段用发现规则补
  const bookList = rs.bookList || re.bookList
  const nameRule = rs.name || re.name
  const authorRule = rs.author || re.author
  const bookUrlRule = rs.bookUrl || re.bookUrl
  const coverRule = rs.coverUrl || re.coverUrl

  const text = await request(
    url,
    src.bookSourceUrl,
    {
      method: opts.method,
      body: opts.body != null ? fillUrl(opts.body, key, page) : undefined,
      headers: { ...sourceHeaders(src), ...opts.headers },
    },
    src.sourceId,
    src.bookSourceUrl,
  )

  if (looksLikeJson(text)) {
    let data: any
    try {
      data = JSON.parse(text)
    } catch {
      throw new Error('源站返回的 JSON 解析不了')
    }
    return pickList(data, bookList, src.bookSourceUrl).map((item) => ({
      name: String(pick(item, nameRule, src.bookSourceUrl) || ''),
      author: String(pick(item, authorRule, src.bookSourceUrl) || ''),
      url: String(pick(item, bookUrlRule, src.bookSourceUrl) || ''),
      cover: String(pick(item, coverRule, src.bookSourceUrl) || ''),
    }))
  }

  const doc = new DOMParser().parseFromString(text, 'text/html')
  return pickList(doc, bookList, src.bookSourceUrl).map((el) => ({
    name: pick(el, nameRule, src.bookSourceUrl),
    author: pick(el, authorRule, src.bookSourceUrl),
    url: pick(el, bookUrlRule, src.bookSourceUrl),
    cover: pick(el, coverRule, src.bookSourceUrl),
  }))
}

export interface ExploreCategory {
  name: string
  url: string
}

/**
 * 解析 exploreUrl。书源里有两种写法：
 *   文本：「分类名::地址」一行一个
 *   JSON：[{"title":"玄幻","url":"/xuanhuan/{{page}}.html"}]
 * 只有地址的分类会被留下——地址为空的那些要配合 ruleExplore.url 再拼，这里不处理。
 */
export function parseExploreUrl(src: BookSource): ExploreCategory[] {
  const raw = String(src.exploreUrl ?? '').trim()
  if (!raw) return []

  if (raw.startsWith('[')) {
    try {
      const arr = JSON.parse(raw)
      if (Array.isArray(arr)) {
        return arr
          .map((x: any) => {
            const name = String(x?.title ?? x?.name ?? '').trim()
            const url = String(x?.url ?? '').trim()
            return name && url ? { name, url } : null
          })
          .filter((x): x is ExploreCategory => x !== null)
      }
    } catch {
      // 不是合法 JSON，落到下面的文本格式
    }
  }

  return raw
    .split('\n')
    .map((line) => {
      const i = line.indexOf('::')
      if (i < 0) return null
      const name = line.slice(0, i).trim()
      const url = line.slice(i + 2).trim()
      return name && url ? { name, url } : null
    })
    .filter((x): x is ExploreCategory => x !== null)
}

/** 分类浏览：地址用分类里给的，解析规则走 ruleExplore。翻页靠分类地址里的 {{page}} */
export async function explore(src: BookSource, categoryUrl: string, page = 1): Promise<BookItem[]> {
  const re = src.ruleExplore || {}
  const url = abs(fillUrl(categoryUrl, '', page), src.bookSourceUrl)
  const text = await getText(url, src.bookSourceUrl, sourceHeaders(src), src.sourceId, src.bookSourceUrl)

  if (looksLikeJson(text)) {
    let data: any
    try {
      data = JSON.parse(text)
    } catch {
      throw new Error('源站返回的 JSON 解析不了')
    }
    return pickList(data, re.bookList, src.bookSourceUrl).map((item) => ({
      name: String(pick(item, re.name, src.bookSourceUrl) || ''),
      author: String(pick(item, re.author, src.bookSourceUrl) || ''),
      url: String(pick(item, re.bookUrl, src.bookSourceUrl) || ''),
      cover: String(pick(item, re.coverUrl, src.bookSourceUrl) || ''),
    }))
  }

  const doc = new DOMParser().parseFromString(text, 'text/html')
  return pickList(doc, re.bookList, src.bookSourceUrl).map((el) => ({
    name: pick(el, re.name, src.bookSourceUrl),
    author: pick(el, re.author, src.bookSourceUrl),
    url: pick(el, re.bookUrl, src.bookSourceUrl),
    cover: pick(el, re.coverUrl, src.bookSourceUrl),
  }))
}

/** 有些站把完整目录单独放一页，书籍页只留一个入口。阅友写的是「查看目录」，最初没进名单 ⇒ 只显示试读 3 章 */
const TOC_ENTRY = /全部章[节節]|完整目录|完整章节|查看全部|查看目录|查看所有|章节列表|全部目录|更多章节/

/** 锚点里常挂「免费／VIP／新书」这类角标 span，规则写 text 就会把角标一起带进章节名 */
function chapterLabel(el: any, raw: string): string {
  const own = el?.childNodes
    ? [...el.childNodes]
        .filter((n: Node) => n.nodeType === 3)
        .map((n: Node) => n.textContent)
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
    : ''
  return own || raw
}

function readChapters(src: BookSource, doc: Document): Chapter[] {
  const rt = src.ruleToc || {}
  return pickList(doc, rt.chapterList, src.bookSourceUrl)
    .map((el) => {
      const raw = pick(el, rt.chapterName, src.bookSourceUrl)
      return { name: chapterLabel(el, raw), url: pick(el, rt.chapterUrl, src.bookSourceUrl) }
    })
    .filter((c) => c.name && c.url)
}

export async function toc(src: BookSource, bookUrl: string): Promise<Chapter[]> {
  const list = await readToc(src, bookUrl)
  /**
   * 站点给的目录顺序并不统一：同一个站在不同书上都能一个倒序一个正序，
   * 靠一个 reverse 开关治不了。章节名里带序号的直接按序号排最稳；
   * 认不出序号的源再退回 reverse 开关。
   */
  const numbered = list.filter((c) => CHAPTER_NO.test(c.name))
  if (numbered.length >= list.length * 0.7) {
    return list.slice().sort((a, b) => chapterNo(a.name) - chapterNo(b.name))
  }

  return src.ruleToc?.reverse ? list.slice().reverse() : list
}

const CHAPTER_NO = /^\s*(?:第\s*([0-9]+)\s*章|([0-9]+))/
const chapterNo = (name: string) => {
  const m = name.match(CHAPTER_NO)
  const n = Number(m?.[1] ?? m?.[2])
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER
}

/** 目录翻页上限：规则写错时别把源站抓爆 */
const MAX_TOC_PAGES = 20

function chaptersOf(src: BookSource, text: string): { list: Chapter[]; next: string } {
  const rt = src.ruleToc || {}
  if (looksLikeJson(text)) {
    const data = JSON.parse(text)
    const list = pickList(data, rt.chapterList, src.bookSourceUrl).map((item) => ({
      name: String(pick(item, rt.chapterName, src.bookSourceUrl) || ''),
      url: String(pick(item, rt.chapterUrl, src.bookSourceUrl) || ''),
    }))
    return { list, next: pick(data, rt.nextTocUrl, src.bookSourceUrl) }
  }
  const doc = new DOMParser().parseFromString(text, 'text/html')
  return { list: readChapters(src, doc), next: pick(doc, rt.nextTocUrl, src.bookSourceUrl) }
}

async function readToc(src: BookSource, bookUrl: string): Promise<Chapter[]> {
  const headers = sourceHeaders(src)
  const text = await getText(bookUrl, src.bookSourceUrl, headers, src.sourceId, src.bookSourceUrl)

  const first = chaptersOf(src, text)
  let list = first.list
  let next = first.next

  // 章节这么少，多半是书籍页只放了个入口，真正的目录在另一页
  if (list.length <= 5 && !looksLikeJson(text)) {
    const doc = new DOMParser().parseFromString(text, 'text/html')
    const entry = [...doc.querySelectorAll('a')].find((a) => {
      const href = abs(a.getAttribute('href') || '', bookUrl)
      return TOC_ENTRY.test((a.textContent || '').trim()) && href && href !== bookUrl
    })
    const entryUrl = entry ? abs(entry.getAttribute('href') || '', bookUrl) : ''
    if (entryUrl) {
      try {
        const more = chaptersOf(
          src,
          await getText(entryUrl, src.bookSourceUrl, headers, src.sourceId, src.bookSourceUrl),
        )
        if (more.list.length > list.length) {
          list = more.list
          next = more.next
        }
      } catch {
        /* 入口页抓不到就用书籍页上那几条 */
      }
    }
  }

  // 目录翻页：nextTocUrl 给出下一页地址，一页页追加
  const seen = new Set<string>([bookUrl])
  for (let page = 1; next && page < MAX_TOC_PAGES; page++) {
    const url = abs(next, src.bookSourceUrl)
    if (!url || seen.has(url)) break
    seen.add(url)

    let pageText: string
    try {
      pageText = await getText(url, src.bookSourceUrl, headers, src.sourceId, src.bookSourceUrl)
    } catch {
      break
    }
    const more = chaptersOf(src, pageText)
    if (!more.list.length) break
    list = list.concat(more.list)
    next = more.next
  }

  // 翻页可能把同一话重复带进来，按地址去重
  const uniq: Chapter[] = []
  const urls = new Set<string>()
  for (const c of list) {
    if (!c.url || urls.has(c.url)) continue
    urls.add(c.url)
    uniq.push(c)
  }
  return uniq
}

/**
 * 有些书源的正文规则（尤其是 `<js>` 那种）把换行留成 \n、不带任何标签，
 * 直接塞进页面会挤成一大段，首行缩进和段间距也都没处生效。
 * 这里按 \n 拆成 <p>；已经有块级标签的正文原样返回。
 */
function paragraphs(text: string): string {
  const t = String(text || '').trim()
  if (!t) return ''
  if (/<(p|div|br|h[1-6]|ul|ol|blockquote)\b/i.test(t)) return t

  const doc = new DOMParser().parseFromString('<body></body>', 'text/html')
  for (const line of t.split(/\n+/)) {
    const s = line.trim()
    if (!s) continue
    const p = doc.createElement('p')
    // 用 innerHTML 赋值，实体（&nbsp; 之类）照常解析；非法标签后面还有 sanitize 兜底
    p.innerHTML = s
    doc.body.appendChild(p)
  }
  return doc.body.innerHTML
}

/** 正文翻页上限：一章被站点拆成几十屏时也别无休止地抓 */
const MAX_CONTENT_PAGES = 20

export async function content(src: BookSource, chapterUrl: string): Promise<string> {
  const rc = src.ruleContent || {}
  const headers = sourceHeaders(src)
  const parts: string[] = []
  const seen = new Set<string>()
  let url = chapterUrl

  for (let page = 0; url && page < MAX_CONTENT_PAGES; page++) {
    if (seen.has(url)) break
    seen.add(url)

    const text = await getText(url, src.bookSourceUrl, headers, src.sourceId, src.bookSourceUrl)
    let html = ''
    let next = ''
    if (looksLikeJson(text)) {
      const data = JSON.parse(text)
      html = String(pick(data, rc.content, src.bookSourceUrl) || '')
      next = pick(data, rc.nextContentUrl, src.bookSourceUrl)
    } else {
      const doc = new DOMParser().parseFromString(text, 'text/html')
      html = pick(doc, rc.content, src.bookSourceUrl)
      next = pick(doc, rc.nextContentUrl, src.bookSourceUrl)
    }
    if (html) parts.push(html)
    url = next ? abs(next, src.bookSourceUrl) : ''
  }

  return sanitize(paragraphs(purify(parts.join('\n'), rc.replaceRegex)))
}
