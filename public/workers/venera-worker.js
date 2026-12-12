// Venera 书源兼容层。书源脚本在这里执行，拿不到浏览器 DOM，只能用下面注入的 API。
// 网络请求走本站的 /proxy/fetch 转发；HTML 解析用 linkedom（Worker 里没有 DOMParser）；
// 加密用 SubtleCrypto。
import { DOMParser } from '/vendor/linkedom-worker.js'

/* ---------------- 工具 ---------------- */
const enc = new TextEncoder()
const dec = new TextDecoder()

function toBuf(v) {
  if (v instanceof ArrayBuffer) return v
  if (ArrayBuffer.isView(v)) return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)
  return enc.encode(String(v)).buffer
}

function bufToB64(buf) {
  const b = new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i])
  return btoa(s)
}

function b64ToBuf(s) {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out.buffer
}

/* ---------------- MD5（SubtleCrypto 不支持，自己实现） ---------------- */
function md5(buf) {
  const s = new Uint8Array(toBuf(buf))
  const K = new Int32Array(64)
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296)
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]

  const ml = s.length * 8
  const withPad = new Uint8Array(((s.length + 8) >> 6) * 64 + 64)
  withPad.set(s)
  withPad[s.length] = 0x80
  const dv = new DataView(withPad.buffer)
  dv.setUint32(withPad.length - 8, ml >>> 0, true)
  dv.setUint32(withPad.length - 4, Math.floor(ml / 4294967296), true)

  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476
  const M = new Int32Array(16)

  for (let off = 0; off < withPad.length; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getInt32(off + i * 4, true)
    let A = a0, B = b0, C = c0, D = d0
    for (let i = 0; i < 64; i++) {
      let F, g
      if (i < 16) { F = (B & C) | (~B & D); g = i }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16 }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16 }
      else { F = C ^ (B | ~D); g = (7 * i) % 16 }
      F = (F + A + K[i] + M[g]) | 0
      const r = S[(i >> 4) * 4 + (i % 4)]
      A = D; D = C; C = B
      B = (B + ((F << r) | (F >>> (32 - r)))) | 0
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0
  }

  const out = new Uint8Array(16)
  const odv = new DataView(out.buffer)
  odv.setInt32(0, a0, true); odv.setInt32(4, b0, true); odv.setInt32(8, c0, true); odv.setInt32(12, d0, true)
  return out.buffer
}

/* ---------------- Convert ---------------- */
const HASH = { 'sha-1': 'SHA-1', sha1: 'SHA-1', 'sha-256': 'SHA-256', sha256: 'SHA-256', 'sha-512': 'SHA-512', sha512: 'SHA-512' }

/**
 * GBK 编码表。浏览器只有解码器没有编码器，
 * 所以把双字节区间全解一遍，反过来当「字符 → 字节」用。
 * 只在书源真要编码时建一次（约两万多条）。
 */
let gbkMap = null
function buildGbkMap() {
  const d = new TextDecoder('gbk')
  const m = new Map()
  const buf = new Uint8Array(2)
  for (let hi = 0x81; hi <= 0xfe; hi++) {
    for (let lo = 0x40; lo <= 0xfe; lo++) {
      if (lo === 0x7f) continue
      buf[0] = hi
      buf[1] = lo
      const ch = d.decode(buf)
      if (ch.length === 1 && ch !== '\ufffd' && !m.has(ch)) m.set(ch, (hi << 8) | lo)
    }
  }
  return m
}

const Convert = {
  encodeUtf8: (s) => enc.encode(String(s)).buffer,
  decodeUtf8: (v) => dec.decode(toBuf(v)),
  // 不少老漫画站是 GBK。解码浏览器原生支持；编码靠上面那张反查表
  decodeGbk: (v) => new TextDecoder('gbk').decode(toBuf(v)),
  encodeGbk: (v) => {
    if (!gbkMap) gbkMap = buildGbkMap()
    const out = []
    for (const ch of String(v)) {
      const code = ch.charCodeAt(0) < 0x80 ? ch.charCodeAt(0) : gbkMap.get(ch)
      if (code === undefined) out.push(0x3f)
      else if (code < 0x100) out.push(code)
      else out.push(code >> 8, code & 0xff)
    }
    return new Uint8Array(out).buffer
  },
  encodeBase64: (v) => bufToB64(toBuf(v)),
  decodeBase64: (s) => b64ToBuf(String(s)),
  md5: (v) => md5(v),
  sha1: (v) => crypto.subtle.digest('SHA-1', toBuf(v)),
  sha256: (v) => crypto.subtle.digest('SHA-256', toBuf(v)),
  sha512: (v) => crypto.subtle.digest('SHA-512', toBuf(v)),
  async hmac(key, value, hash) {
    const name = HASH[String(hash).toLowerCase()] ?? 'SHA-256'
    const k = await crypto.subtle.importKey('raw', toBuf(key), { name: 'HMAC', hash: name }, false, ['sign'])
    return crypto.subtle.sign('HMAC', k, toBuf(value))
  },
  async hmacString(key, value, hash) {
    // Venera 里 hmacString 返回十六进制，拷贝漫画的 x-auth-signature 靠它
    const sig = await Convert.hmac(key, value, hash)
    return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
  },
  async decryptAesCbc(value, key, iv) {
    const k = await crypto.subtle.importKey('raw', toBuf(key), { name: 'AES-CBC' }, false, ['decrypt'])
    return crypto.subtle.decrypt({ name: 'AES-CBC', iv: toBuf(iv) }, k, toBuf(value))
  },
  async decryptAesEcb(value, key) {
    // SubtleCrypto 没有 ECB，用 CBC + 零向量模拟单块
    const k = await crypto.subtle.importKey('raw', toBuf(key), { name: 'AES-CBC' }, false, ['decrypt'])
    const data = new Uint8Array(toBuf(value))
    const out = new Uint8Array(data.length)
    const zero = new Uint8Array(16)
    for (let off = 0; off + 16 <= data.length; off += 16) {
      const block = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: zero }, k, data.subarray(off, off + 16))
      out.set(new Uint8Array(block), off)
    }
    return out.buffer
  },
  async decryptAesCfb(value, key, iv) {
    const k = await crypto.subtle.importKey('raw', toBuf(key), { name: 'AES-CFB' }, false, ['decrypt'])
    return crypto.subtle.decrypt({ name: 'AES-CFB', iv: toBuf(iv) }, k, toBuf(value))
  },
  async decryptAesOfb(value, key, iv) {
    const k = await crypto.subtle.importKey('raw', toBuf(key), { name: 'AES-OFB' }, false, ['decrypt'])
    return crypto.subtle.decrypt({ name: 'AES-OFB', iv: toBuf(iv) }, k, toBuf(value))
  },
  async decryptRsa(value, key) {
    const k = await crypto.subtle.importKey('spki', toBuf(key), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt'])
    return crypto.subtle.decrypt({ name: 'RSA-OAEP' }, k, toBuf(value))
  },
  hexEncode: (v) => [...new Uint8Array(toBuf(v))].map((b) => b.toString(16).padStart(2, '0')).join(''),
}

/* ---------------- Html ---------------- */
class HtmlElement {
  constructor(el) {
    this.el = el
  }
  querySelector(sel) {
    const e = this.el.querySelector(sel)
    return e ? new HtmlElement(e) : null
  }
  querySelectorAll(sel) {
    return [...this.el.querySelectorAll(sel)].map((e) => new HtmlElement(e))
  }
  getElementById(id) {
    const e = this.el.querySelector('#' + id)
    return e ? new HtmlElement(e) : null
  }
  get text() {
    return this.el.textContent ?? ''
  }
  get attributes() {
    const o = {}
    for (const a of this.el.attributes) o[a.name] = a.value
    return o
  }
  get children() {
    return [...this.el.children].map((e) => new HtmlElement(e))
  }
  get nodes() {
    return [...this.el.childNodes].map((n) => new HtmlNode(n))
  }
  get parent() {
    return this.el.parentElement ? new HtmlElement(this.el.parentElement) : null
  }
  get innerHtml() {
    return this.el.innerHTML
  }
  get classNames() {
    return [...this.el.classList]
  }
  get id() {
    return this.el.id || null
  }
  get localName() {
    return this.el.localName
  }
  get previousSibling() {
    const e = this.el.previousElementSibling
    return e ? new HtmlElement(e) : null
  }
  get nextSibling() {
    const e = this.el.nextElementSibling
    return e ? new HtmlElement(e) : null
  }
}

class HtmlNode {
  constructor(n) {
    this.n = n
  }
  get type() {
    const t = this.n.nodeType
    return t === 3 ? 'text' : t === 1 ? 'element' : t === 8 ? 'comment' : t === 9 ? 'document' : 'unknown'
  }
  toElement() {
    return this.n.nodeType === 1 ? new HtmlElement(this.n) : null
  }
  get text() {
    return this.n.textContent ?? ''
  }
}

class HtmlDocument {
  constructor(html) {
    this.doc = new DOMParser().parseFromString(String(html), 'text/html')
  }
  querySelector(sel) {
    const e = this.doc.querySelector(sel)
    return e ? new HtmlElement(e) : null
  }
  querySelectorAll(sel) {
    return [...this.doc.querySelectorAll(sel)].map((e) => new HtmlElement(e))
  }
  getElementById(id) {
    const e = this.doc.getElementById(id)
    return e ? new HtmlElement(e) : null
  }
  dispose() {
    this.doc = null
  }
}

/* ---------------- Network：走本站转发 ---------------- */
const keyCache = new Map()

async function fetchKey(url, referer) {
  let host
  try {
    host = new URL(url).host
  } catch {
    throw new Error('地址无效')
  }
  const c = keyCache.get(host)
  if (c && c.exp > Date.now()) return c.key

  const r = await fetch('/api/comic/sign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ base: url, referer: referer || '' }),
  })
  if (!r.ok) throw new Error('申请转发密钥失败')
  const d = await r.json()
  keyCache.set(host, { key: d.key, exp: Date.now() + (d.ttl - 60) * 1000 })
  return d.key
}

let currentReferer = ''

async function netFetch(method, url, headers = {}, data) {
  const referer = headers?.Referer || headers?.referer || currentReferer
  const key = await fetchKey(url, referer)

  const isPost = String(method).toUpperCase() === 'POST'
  const init = { method: isPost ? 'POST' : 'GET' }
  if (isPost && data != null) init.body = typeof data === 'string' ? data : JSON.stringify(data)

  // 书源的签名头（x-auth-signature、api-key 之类）要原样带到源站，
  // 走 x-proxy-* 前缀传给代理，由代理白名单校验后还原。
  // 有些书源的头是异步算出来的（签名），值可能还是 Promise，得等出来再转字符串。
  const forward = {}
  for (const [k, v] of Object.entries(headers || {})) {
    if (/^referer$/i.test(k)) continue
    forward[`x-proxy-${k.toLowerCase()}`] = String(await v)
  }
  if (Object.keys(forward).length) init.headers = forward

  const res = await fetch(`/proxy/fetch?k=${encodeURIComponent(key)}&u=${encodeURIComponent(url)}`, init)

  const outHeaders = {}
  res.headers.forEach((v, k) => (outHeaders[k] = v))
  return { status: res.status, headers: outHeaders, res }
}

/** fetch 的 text() 永远按 UTF-8 解，不看响应头的 charset，源站是 GBK 就整页乱码 */
async function decodeText(res) {
  const buf = await res.arrayBuffer()
  const m = (res.headers.get('Content-Type') || '').match(/charset\s*=\s*["']?\s*([\w-]+)/i)
  try {
    return new TextDecoder(m ? m[1].toLowerCase() : 'utf-8').decode(buf)
  } catch {
    return new TextDecoder('utf-8').decode(buf)
  }
}

const Network = {
  async fetchBytes(method, url, headers, data) {
    const r = await netFetch(method, url, headers, data)
    return { status: r.status, headers: r.headers, body: await r.res.arrayBuffer() }
  },
  async sendRequest(method, url, headers, data) {
    const r = await netFetch(method, url, headers, data)
    return { status: r.status, headers: r.headers, body: await decodeText(r.res) }
  },
  async get(url, headers) {
    return Network.sendRequest('GET', url, headers)
  },
  async post(url, headers, data) {
    return Network.sendRequest('POST', url, headers, data)
  },
  async put(url, headers, data) {
    return Network.sendRequest('PUT', url, headers, data)
  },
  async delete(url, headers) {
    return Network.sendRequest('DELETE', url, headers)
  },
  async patch(url, headers, data) {
    return Network.sendRequest('PATCH', url, headers, data)
  },
  setCookies() {},
  getCookies() {
    return []
  },
  deleteCookies() {},
}

/* ---------------- UI：降级 ---------------- */
const uiMessages = []
const UI = {
  showMessage: (m) => uiMessages.push(String(m)),
  showDialog: () => {},
  launchUrl: () => {},
  showLoading: () => 0,
  cancelLoading: () => {},
  showInputDialog: () => null,
  showSelectDialog: () => null,
}

/* ---------------- 数据类型 ---------------- */
class Comic {
  constructor(o = {}) {
    Object.assign(this, { id: '', title: '', subtitle: '', cover: '', tags: [], description: '' }, o)
    this.subTitle = this.subtitle
  }
}

class ComicDetails extends Comic {}

class Chapter {
  constructor(o = {}) {
    Object.assign(this, { title: '', url: '', id: '' }, o)
  }
}

class Cookie {
  constructor(o = {}) {
    Object.assign(this, { name: '', value: '', domain: '' }, o)
  }
}

/* ---------------- ComicSource 基类 ---------------- */

/**
 * 书源的设置和数据存储。Venera 里是同步读写，书源直接当同步值用，
 * 所以这里也做成同步；存储放在内存里，Worker 重启就回到默认值。
 */
const store = { setting: new Map(), data: new Map() }

class ComicSource {
  name = ''
  key = ''
  version = ''
  url = ''

  loadSetting(key, defaultValue) {
    if (store.setting.has(key)) return store.setting.get(key)
    if (defaultValue !== undefined) return defaultValue
    // 书源声明的默认值；也有书源运行时会直接把这个字段改成实际值
    const s = this.settings?.[key]
    if (s === undefined || s === null) return null
    return typeof s === 'object' ? (s.default ?? null) : s
  }
  saveSetting(key, value) {
    store.setting.set(key, value)
  }
  loadData(key) {
    return store.data.get(key) ?? null
  }
  saveData(key, value) {
    store.data.set(key, value)
  }
  deleteData(key) {
    store.data.delete(key)
  }

  async init() {}
  async search() {
    return { comics: [], maxPage: 0 }
  }
  async loadComicDetails() {
    return null
  }
  async loadEpisodes() {
    return { episodes: [] }
  }
  async loadImages() {
    return { images: [] }
  }
  async explore() {
    return { comics: [], maxPage: 0 }
  }
  async loadCategory() {
    return { comics: [], maxPage: 0 }
  }
  async loadNext() {
    return { comics: [], next: null }
  }
  async loadRanking() {
    return { comics: [], maxPage: 0 }
  }
  async loadComments() {
    return { comments: [], maxPage: 0 }
  }
  async login() {}
  async getFavorites() {
    return { folders: {}, favorited: [] }
  }
  async addFavorite() {}
  async removeFavorite() {}
  async loadFavorites() {
    return { comics: [], maxPage: 0 }
  }
  get imageHeaders() {
    return {}
  }
}

/* ---------------- 书源加载与调用 ---------------- */
const sources = new Map()

/** 少数书源读 APP.version 判断能不能用多分组章节，版本给够就行 */
const APP = { version: '1.6.0' }

/**
 * 书源里直接调的全局 fetch。返回值要长得像 Response——
 * 有书源拿它 res.text() / res.json()，给个裸对象会直接抛错。
 */
async function globalFetch(url, init) {
  const r = await Network.fetchBytes(init?.method || 'GET', url, init?.headers, init?.body)
  const buf = r.body
  const text = () => new TextDecoder('utf-8').decode(buf)
  return {
    status: r.status,
    ok: r.status >= 200 && r.status < 300,
    headers: r.headers,
    text,
    json: async () => JSON.parse(await text()),
    arrayBuffer: async () => buf,
  }
}

function loadSource(key, script) {
  const m = script.match(/class\s+([A-Za-z_$][\w$]*)\s+extends\s+ComicSource/)
  if (!m) throw new Error('脚本里没找到继承 ComicSource 的类')

  const factory = new Function(
    'ComicSource', 'Comic', 'ComicDetails', 'Chapter', 'Cookie',
    'Network', 'HtmlDocument', 'HtmlElement', 'Convert', 'UI',
    'createUuid', 'randomInt', 'randomDouble', 'console', 'fetch', 'APP',
    `${script}\n;return ${m[1]}`,
  )

  const Ctor = factory(
    ComicSource, Comic, ComicDetails, Chapter, Cookie,
    Network, HtmlDocument, HtmlElement, Convert, UI,
    createUuid, randomInt, randomDouble, console, globalFetch, APP,
  )

  const inst = new Ctor()
  if (!inst.key) inst.key = key
  sources.set(inst.key, inst)
  return inst
}

function createUuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}
const randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min
const randomDouble = (min, max) => Math.random() * (max - min) + min

/** 书源的 explore 返回值有三种写法，统一成 { comics } 或 { parts } */
function normalizeExplore(out) {
  if (!out) return null
  // 有的直接返回 parts 数组
  if (Array.isArray(out)) return { parts: out }
  if (Array.isArray(out.comics) || Array.isArray(out.parts)) return out
  // singlePageWithMultiPart 返回 { 分区名: [漫画] }
  const entries = Object.entries(out).filter(([, v]) => Array.isArray(v))
  if (entries.length) return { parts: entries.map(([title, comics]) => ({ title, comics })) }
  return out
}

/**
 * 新版书源把详情和章节都放在 comic.loadInfo 里，章节是 { 章节id: 标题 }，
 * 有分组的会再套一层 { 分组名: { 章节id: 标题 } }。
 */
function chaptersToEpisodes(chapters) {
  if (!chapters) return []
  // 有的书源给的是 Map，Object.entries 取不到
  const entries = chapters instanceof Map ? [...chapters.entries()] : Object.entries(chapters)
  const out = []
  for (const [k, v] of entries) {
    if (typeof v === 'string') out.push({ id: k, title: v })
    else if (v && typeof v === 'object') {
      const sub = v instanceof Map ? [...v.entries()] : Object.entries(v)
      for (const [id, title] of sub) out.push({ id, title: String(title), group: k })
    }
  }
  return out
}

/** 详情要请求一次网页，详情和章节又是分开调的，缓存一下免得请求两遍 */
const infoCache = new Map()

/**
 * optionList 的选项写成「值-显示名」，* 开头表示默认选中。
 * load 收到的是值本身（空值写成 -显示名），不是整串。
 * showWhen / notShowWhen 按当前分类过滤——Venera 传的是过滤后的紧凑数组，
 * 不适用的项直接不出现，位置对不上的话书源会拼错参数。
 */
function defaultOptions(optionList, category) {
  const out = []
  for (const o of optionList || []) {
    if (category) {
      if (Array.isArray(o?.showWhen) && !o.showWhen.includes(category)) continue
      if (Array.isArray(o?.notShowWhen) && o.notShowWhen.includes(category)) continue
    }
    const first = (o?.options || [])[0]
    if (first == null) {
      out.push('')
      continue
    }
    const s = String(first).replace(/^\*/, '')
    const i = s.indexOf('-')
    out.push(i < 0 ? s : s.slice(0, i))
  }
  return out
}

async function loadInfo(src, sourceKey, comicId) {
  const ck = `${sourceKey}|${comicId}`
  const hit = infoCache.get(ck)
  if (hit && Date.now() - hit.at < 60_000) return hit.data

  // 新版书源是 comic.loadInfo，老版是 loadComicDetails
  const fn = src.comic?.loadInfo ?? src.loadComicDetails
  if (typeof fn !== 'function') throw new Error('书源没有实现详情')
  const data = await fn.call(src, comicId)
  infoCache.set(ck, { at: Date.now(), data })
  return data
}

self.onmessage = async (e) => {
  const msg = e.data
  try {
    if (msg.cmd === 'load') {
      const loaded = []
      const failed = []
      const loginErrors = []
      for (const s of msg.sources) {
        try {
          const inst = loadSource(s.key, s.script)
          if (inst.init) await inst.init()

          // 配了账号就登录换 token。登录失败不拦书源加载，
          // 只是要登录才有的内容看不到；失败原因要带出去，不然界面上看不出为什么空白。
          if (s.account && s.password && typeof inst.account?.login === 'function') {
            try {
              await inst.account.login(s.account, s.password)
            } catch (e) {
              loginErrors.push({ key: s.key, error: String(e?.message ?? e) })
            }
          }

          loaded.push({ key: inst.key, name: inst.name || s.name, version: inst.version || '' })
        } catch (err) {
          failed.push({ key: s.key, error: String(err?.message ?? err) })
        }
      }
      self.postMessage({ id: msg.id, ok: true, loaded, failed, loginErrors })
      return
    }

    if (msg.cmd === 'call') {
      const src = sources.get(msg.sourceKey)
      if (!src) throw new Error('书源未加载：' + msg.sourceKey)

      // Venera 的书源里 explore 是数组属性（每项有 title、type 和 load），不是方法。
      // 这两个内部方法把它拆开调：先列分类，再按索引加载其中一页。
      if (msg.method === '__explorePages') {
        const list = Array.isArray(src.explore) ? src.explore : []
        self.postMessage({
          id: msg.id,
          ok: true,
          result: list.map((x, i) => ({
            index: i,
            title: String(x?.title ?? `分类 ${i + 1}`),
            type: String(x?.type ?? 'page'),
          })),
        })
        return
      }

      if (msg.method === '__loadExplore') {
        const [index, page] = msg.args ?? []
        const item = Array.isArray(src.explore) ? src.explore[index] : null
        if (!item || typeof item.load !== 'function') throw new Error('这个分类没有 load 方法')
        if (msg.referer !== undefined) currentReferer = msg.referer
        // multiPartPage 的 load 不吃页码，普通 page 的是 load(page)
        const out = item.type === 'multiPartPage' ? await item.load() : await item.load(page ?? 1)
        self.postMessage({ id: msg.id, ok: true, result: normalizeExplore(out) })
        return
      }

      if (msg.method === 'loadComicDetails') {
        const [comicId] = msg.args ?? []
        if (msg.referer !== undefined) currentReferer = msg.referer
        const out = await loadInfo(src, msg.sourceKey, comicId)
        self.postMessage({ id: msg.id, ok: true, result: out ?? null })
        return
      }

      if (msg.method === 'loadEpisodes') {
        const [comicId] = msg.args ?? []
        if (msg.referer !== undefined) currentReferer = msg.referer
        const info = await loadInfo(src, msg.sourceKey, comicId)
        self.postMessage({ id: msg.id, ok: true, result: { episodes: chaptersToEpisodes(info?.chapters) } })
        return
      }

      if (msg.method === 'loadImages') {
        // 新版书源是 comic.loadEp(comicId, epId)，老版是 loadImages
        const fn = src.comic?.loadEp ?? src.loadImages
        if (typeof fn !== 'function') throw new Error('书源没有实现图片加载')
        if (msg.referer !== undefined) currentReferer = msg.referer
        const out = await fn.apply(src, msg.args ?? [])
        self.postMessage({ id: msg.id, ok: true, result: out ?? null })
        return
      }

      if (msg.method === '__categoryParts') {
        // 书源的 category 有两种写法：
        //   新版 categories 是 [{ label, target: { attributes: { category, param } } }]
        //   老版 categories 是字符串数组，参数在平行的 categoryParams 里
        // 这里统一成 [{ label, category, param }]
        const cat = src.category
        const parts = Array.isArray(cat?.parts) ? cat.parts : []
        const out = []
        for (const p of parts) {
          const cats = typeof p.categories === 'function' ? p.categories() : p.categories
          if (!Array.isArray(cats)) continue
          const items = []
          cats.forEach((c, i) => {
            if (typeof c === 'string') {
              const params = typeof p.categoryParams === 'function' ? p.categoryParams(c) : p.categoryParams
              items.push({ label: c, category: c, param: Array.isArray(params) ? (params[i] ?? null) : (params ?? null) })
            } else if (c?.target?.attributes) {
              const a = c.target.attributes
              items.push({
                label: String(c.label ?? a.category ?? ''),
                category: String(a.category ?? ''),
                param: a.param ?? null,
              })
            }
          })
          if (items.length) out.push({ name: String(p.name ?? ''), items })
        }
        self.postMessage({ id: msg.id, ok: true, result: { title: String(cat?.title ?? ''), parts: out } })
        return
      }

      if (msg.method === '__categoryComics') {
        const [category, param, page] = msg.args ?? []
        const raw = src.categoryComics
        const fn = typeof raw === 'function' ? raw : raw?.load
        if (typeof fn !== 'function') throw new Error('书源没有实现分类加载')
        if (msg.referer !== undefined) currentReferer = msg.referer
        const out = await fn.call(src, category, param, defaultOptions(raw?.optionList, category), page ?? 1)
        self.postMessage({ id: msg.id, ok: true, result: out ?? null })
        return
      }

      // 新版书源把 search 写成 { load } 对象，老版是方法，两种都认
      const raw = src[msg.method]
      const fn = typeof raw === 'function' ? raw : raw?.load
      if (typeof fn !== 'function') throw new Error('书源没有实现 ' + msg.method)
      if (msg.referer !== undefined) currentReferer = msg.referer

      const out = await fn.apply(src, msg.args ?? [])
      self.postMessage({ id: msg.id, ok: true, result: out ?? null })
      return
    }

    if (msg.cmd === 'ui') {
      self.postMessage({ id: msg.id, ok: true, messages: uiMessages.splice(0) })
      return
    }

    throw new Error('未知指令')
  } catch (err) {
    self.postMessage({ id: msg.id, ok: false, error: String(err?.message ?? err) })
  }
}
