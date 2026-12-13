// 小说书源规则解析。只支持 CSS 选择器、JSON 路径和正则，
// 不支持 XPath 和 JS 规则（前者边缘运行时没有原生实现，后者要跑沙箱风险太高）。

export interface BookSource {
  bookSourceUrl: string
  bookSourceName?: string
  name?: string
  /** 旧版书源把搜索地址放在顶层，不在 ruleSearch 里 */
  searchUrl?: string
  /** 分类列表：「分类名::地址」一行一个 */
  exploreUrl?: string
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
  ruleToc?: { chapterList?: string; chapterName?: string; chapterUrl?: string; reverse?: boolean }
  ruleContent?: { content?: string; replaceRegex?: string }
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

async function fetchKey(url: string, referer: string): Promise<string> {
  const host = new URL(url).host
  const cached = keyCache.get(host)
  if (cached && cached.exp > Date.now()) return cached.key

  const r = await fetch('/api/read/sign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ base: url, referer: referer || '' }),
  })
  const d = await r.json()
  if (!r.ok) throw new Error(d.error || '申请转发密钥失败')
  keyCache.set(host, { key: d.key, exp: Date.now() + (d.ttl - 60) * 1000 })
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

async function getText(url: string, referer: string): Promise<string> {
  const key = await fetchKey(url, referer)
  const r = await fetch(`/proxy/fetch?k=${encodeURIComponent(key)}&u=${encodeURIComponent(url)}`)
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

/** JS 规则要在沙箱里跑，这里不支持，直接当没有 */
const isJsRule = (r: string) => r.startsWith('<js>') || r.startsWith('@js:')

/**
 * 规则尾部常挂一段 <js>…</js>（繁简转换、去广告之类）。
 * JS 不能在浏览器里安全跑，但剥掉之后剩下的选择器通常还能用，
 * 顶多拿到原始文本——比整条规则作废强。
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

/** 列表规则：路径最后一段取全部匹配元素，前面的段逐级定位 */
function pickListRead(root: any, rule: string): any[] {
  for (const one of rule.split('&&')) {
    const { path } = splitRead(one.trim())
    if (!path.length) continue

    const last = path[path.length - 1]
    const parent = walk(root, path.slice(0, -1)) ?? root
    const [kind, name] = last.split('.')

    let list: any[] = []
    if (kind === 'class') list = [...parent.getElementsByClassName(name)]
    else if (kind === 'tag') list = [...parent.getElementsByTagName(name)]
    else if (kind === 'children') list = [...parent.children]

    if (list.length) return list
  }
  return []
}

/** 规则形如「选择器@属性」，属性可以是 text / html / href / src 等；末尾可以挂 ##正则##替换 */
function pick(root: any, rule: string | undefined, baseUrl: string): string {
  if (!rule) return ''
  const r = stripJs(String(rule).trim())
  if (!r) return ''

  if (isJsRule(r)) return ''

  const [head, re = '', ...rest] = r.split('##')
  const rep = rest.join('##')
  const clean = head.trim()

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
  const r = stripJs(String(rule).trim())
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
      else if ((a.name === 'src' || a.name === 'href') && /^\s*javascript:/i.test(a.value))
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
  // 后面那串请求选项我们只用默认的 GET，所以只取路径部分。
  // 真正的 JS 函数（function getUrl(key){...}）没法在浏览器里安全执行，那种仍然不支持。
  const simple = urlTpl.match(/^@js:\s*url\s*=\s*baseUrl\s*\+\s*["']([^"']+)["']/i)

  let url: string
  if (simple) {
    url = src.bookSourceUrl.replace(/\/+$/, '') + fillUrl(simple[1], key, page)
  } else if (isJsRule(urlTpl)) {
    throw new Error('这个书源的搜索地址用了 JS 规则，暂不支持')
  } else {
    url = abs(fillUrl(urlTpl, key, page), src.bookSourceUrl)
  }

  // 规则同理：搜索规则优先，缺的字段用发现规则补
  const bookList = rs.bookList || re.bookList
  const nameRule = rs.name || re.name
  const authorRule = rs.author || re.author
  const bookUrlRule = rs.bookUrl || re.bookUrl
  const coverRule = rs.coverUrl || re.coverUrl

  const text = await getText(url, src.bookSourceUrl)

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
  const text = await getText(url, src.bookSourceUrl)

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

/** 有些站把完整目录单独放一页，书籍页只留一个「查看全部章节」的入口 */
const TOC_ENTRY = /全部章[节節]|完整目录|查看全部|更多章节/

function readChapters(src: BookSource, doc: Document): Chapter[] {
  const rt = src.ruleToc || {}
  return pickList(doc, rt.chapterList, src.bookSourceUrl)
    .map((el) => ({
      name: pick(el, rt.chapterName, src.bookSourceUrl),
      url: pick(el, rt.chapterUrl, src.bookSourceUrl),
    }))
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

async function readToc(src: BookSource, bookUrl: string): Promise<Chapter[]> {
  const rt = src.ruleToc || {}
  const text = await getText(bookUrl, src.bookSourceUrl)

  if (looksLikeJson(text)) {
    const data = JSON.parse(text)
    return pickList(data, rt.chapterList, src.bookSourceUrl).map((item) => ({
      name: String(pick(item, rt.chapterName, src.bookSourceUrl) || ''),
      url: String(pick(item, rt.chapterUrl, src.bookSourceUrl) || ''),
    }))
  }

  const doc = new DOMParser().parseFromString(text, 'text/html')
  const list = readChapters(src, doc)
  if (list.length > 5) return list

  // 章节这么少，多半是书籍页只放了个入口，真正的目录在另一页
  const entry = [...doc.querySelectorAll('a')].find((a) => {
    const href = abs(a.getAttribute('href') || '', bookUrl)
    return TOC_ENTRY.test((a.textContent || '').trim()) && href && href !== bookUrl
  })
  const entryUrl = entry ? abs(entry.getAttribute('href') || '', bookUrl) : ''
  if (!entryUrl) return list

  try {
    const nextText = await getText(entryUrl, src.bookSourceUrl)
    if (looksLikeJson(nextText)) return list
    const full = readChapters(src, new DOMParser().parseFromString(nextText, 'text/html'))
    return full.length > list.length ? full : list
  } catch {
    return list
  }
}

export async function content(src: BookSource, chapterUrl: string): Promise<string> {
  const rc = src.ruleContent || {}
  const text = await getText(chapterUrl, src.bookSourceUrl)

  let html: string
  if (looksLikeJson(text)) {
    const data = JSON.parse(text)
    html = String(pick(data, rc.content, src.bookSourceUrl) || '')
  } else {
    const doc = new DOMParser().parseFromString(text, 'text/html')
    html = pick(doc, rc.content, src.bookSourceUrl)
  }

  return sanitize(purify(html, rc.replaceRegex))
}
