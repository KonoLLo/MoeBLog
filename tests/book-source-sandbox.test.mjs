import { shencouCover } from '../web/src/lib/shencouCover.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { test } from 'node:test'
import ts from 'typescript'
import { DOMParser } from 'linkedom'
import * as rules from '../web/src/lib/legadoRules.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const html = readFileSync(root + 'public/workers/book-source-sandbox.html', 'utf8')
const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/)
assert.ok(scriptMatch, 'sandbox html should contain the bootstrap script')
const bootstrapSource = scriptMatch[1]
const FLAG = 'moe-book-source-sandbox'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

function createHarness({ workerWorks = true } = {}) {
  const messages = []
  const listener = new Set()
  const blobs = new Map()
  const hits = []
  let blobSeq = 0
  let idSeq = 0

  const hostParent = {
    postMessage(data) {
      messages.push(clone(data))
    },
  }

  function createWorkerGlobal(worker) {
    const ctx = {
      console,
      setTimeout,
      clearTimeout,
      queueMicrotask,
      URL,
      URLSearchParams,
      TextEncoder,
      TextDecoder,
      atob,
      btoa,
      structuredClone,
      fetch() {
        hits.push('fetch')
        return Promise.resolve()
      },
      XMLHttpRequest: function () {
        hits.push('XMLHttpRequest')
      },
      WebSocket: function () {
        hits.push('WebSocket')
      },
      WebTransport: function () {
        hits.push('WebTransport')
      },
      EventSource: function () {
        hits.push('EventSource')
      },
      importScripts() {
        hits.push('importScripts')
      },
      Worker: function () {
        hits.push('Worker')
      },
      SharedWorker: function () {
        hits.push('SharedWorker')
      },
      caches: { open: () => hits.push('caches') },
      indexedDB: { open: () => hits.push('indexedDB') },
      localStorage: { getItem: () => hits.push('localStorage') },
      sessionStorage: { getItem: () => hits.push('sessionStorage') },
      BroadcastChannel: function () {
        hits.push('BroadcastChannel')
      },
      navigator: {
        sendBeacon() {
          hits.push('sendBeacon')
        },
      },
      document: {
        get cookie() {
          hits.push('cookie')
          return 'secret'
        },
      },
      window: { fetch: () => hits.push('window.fetch') },
      parent: { fetch: () => hits.push('parent.fetch') },
      top: { fetch: () => hits.push('top.fetch') },
      frames: [],
      location: { href: 'https://example.test/admin' },
      Image: function () {
        hits.push('Image')
      },
      postMessage(data) {
        const payload = clone(data)
        queueMicrotask(() => worker._deliver(payload))
      },
    }
    ctx.self = ctx
    vm.createContext(ctx)
    return ctx
  }

  class FakeWorker {
    constructor(url) {
      if (!workerWorks) throw new Error('Worker disabled in test')
      this._source = blobs.get(url)
      this._onmessage = null
      this._onerror = null
      this._ctx = null
      queueMicrotask(() => {
        try {
          this._ctx = createWorkerGlobal(this)
          vm.runInContext(this._source, this._ctx)
        } catch (err) {
          this._onerror?.({ message: String(err?.message ?? err) })
        }
      })
    }
    set onmessage(fn) {
      this._onmessage = fn
    }
    get onmessage() {
      return this._onmessage
    }
    set onerror(fn) {
      this._onerror = fn
    }
    get onerror() {
      return this._onerror
    }
    _deliver(data) {
      this._onmessage?.({ data })
    }
    postMessage(data) {
      const payload = clone(data)
      queueMicrotask(() => {
        try {
          this._ctx?.onmessage?.({ data: payload })
        } catch (err) {
          this._onerror?.({ message: String(err?.message ?? err) })
        }
      })
    }
  }

  const iframeWindow = {
    parent: hostParent,
    addEventListener(type, fn) {
      if (type === 'message') listener.add(fn)
    },
  }
  iframeWindow.window = iframeWindow
  iframeWindow.self = iframeWindow
  // 给 fallback 模式也准备一份“危险”全局，方便断言直接访问被遮蔽
  iframeWindow.fetch = () => hits.push('iframe.fetch')
  iframeWindow.document = {
    get cookie() {
      hits.push('iframe.cookie')
      return 'secret'
    },
  }

  const iframeContext = {
    window: iframeWindow,
    self: iframeWindow,
    parent: hostParent,
    console,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    structuredClone,
    URL: {
      createObjectURL(blob) {
        const url = `blob:test/${++blobSeq}`
        blobs.set(url, blob.parts.join(''))
        return url
      },
    },
    Blob: class FakeBlob {
      constructor(parts) {
        this.parts = parts
      }
    },
    Worker: FakeWorker,
    fetch: iframeWindow.fetch,
    document: iframeWindow.document,
  }
  vm.createContext(iframeContext)
  vm.runInContext(bootstrapSource, iframeContext)

  function postFromHost(data) {
    const payload = clone(data)
    for (const fn of listener) fn({ source: hostParent, data: payload })
  }

  async function waitFor(predicate) {
    for (let i = 0; i < 200; i++) {
      const idx = messages.findIndex(predicate)
      if (idx >= 0) return messages.splice(idx, 1)[0]
      await tick()
    }
    throw new Error('timed out waiting for sandbox message')
  }

  let readyPromise
  function ready() {
    return readyPromise ??= waitFor((m) => m?.flag === FLAG && m.kind === 'ready')
  }

  async function evaluate(code, result = '', baseUrl = 'https://example.test/') {
    await ready()
    const id = ++idSeq
    postFromHost({ flag: FLAG, kind: 'eval', id, code, result, baseUrl })
    return waitFor((m) => m?.flag === FLAG && m.kind === 'result' && m.id === id)
  }

  return { evaluate, ready, messages, hits, postFromHost }
}

test('书源 JS 在沙箱 Worker 中执行并保持三种规则写法', async () => {
  const h = createHarness()
  assert.equal((await h.ready()).kind, 'ready')

  const expr = await h.evaluate('result.toUpperCase()', 'abc')
  assert.deepEqual({ ok: expr.ok, value: expr.value }, { ok: true, value: 'ABC' })

  const stmt = await h.evaluate('return baseUrl + "/" + result', 'x', 'https://book.test')
  assert.equal(stmt.value, 'https://book.test/x')

  const completion = await h.evaluate('var v = result + "!"; v', 'abc')
  assert.equal(completion.value, 'abc!')

  const bad = await h.evaluate('throw new Error("boom")', 'abc')
  assert.deepEqual({ ok: bad.ok, value: bad.value }, { ok: true, value: '' })

  const empty = await h.evaluate('', 'abc')
  assert.equal(empty.value, '')
  assert.equal(h.hits.length, 0)
})

test('沙箱输出串接 JSONPath、HTML 目录、正文备用字段和详情初始化', async () => {
  const h = createHarness()
  let calls = 0
  const mocks = {
    './shencouCover': { shencouCover },
    './legadoRules': rules,
    './abort': { throwIfAborted: signal => signal?.throwIfAborted() },
    './bookSourceSandbox': {
      async evalBookSourceJs(code, input, url) {
        calls++
        return (await h.evaluate(code, input, url)).value
      },
    },
  }
  const source = readFileSync(root + 'web/src/lib/bookSource.ts', 'utf8')
  const { outputText } = ts.transpileModule(source + '\nexport {pick,pickList,pickBooks,bookInfoRaw,directPages}', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const book = {}
  vm.runInNewContext(outputText, { exports: book, URL, DOMParser, require: id => mocks[id] || {} })
  const url = 'https://example.test/book'
  const ctx = { src: {}, rt: { state: {} } }
  const entries = await book.pickList(ctx, {}, '@js:var rows = new Packages.java.util.ArrayList(); rows.add(JSON.stringify({n:"甲",u:"/book/1"})); rows.add({n:"空"}); rows.add({n:"无效",u:"javascript:void(0)"}); rows', url)
  assert.equal(entries.length,3)
  const valid = await book.pickBooks(ctx, entries, {name:'$.n',bookUrl:'$.u'},url)
  assert.equal(valid.length,1)
  assert.equal(valid[0].url,'https://example.test/book/1')
  const extract = '<js>JSON.parse(result)</js>\n$..content||$.message'
  assert.equal(await book.pick(ctx, { data: [{ content: '甲' }, { content: '乙' }] }, extract, url, true), '甲\n乙')
  assert.equal(await book.pick(ctx, { message: '备用' }, extract, url, true), '备用')
  assert.equal(await book.pick(ctx, {}, '<js>"{bad"</js>$.title', url), '')
  const books = await book.pickList(ctx, {}, '<js>({data:{list:[{id:2}]}})</js>$.data.list', url)
  assert.equal(books[0].id, 2)
  const rows = await book.pickList(ctx, {}, '<js>[{id:1},{id:2}]</js>$[*]', url)
  assert.equal(rows.length, 2)
  const nodes = await book.pickList(ctx, {}, '<js>"<div class=mp-c>目录</div>"</js>div.mp-c', url)
  assert.equal(nodes[0].textContent, '目录')
  const src = {ruleBookInfo: { init: '<js>JSON.parse(result)</js>$.data', name: '$.title', author: '$.author' }}
  book.directPages.set(src, {url, text: '{"data":{"title":"书名","author":"作者"}}', expires: Date.now()+60000})
  const before = calls
  const info = await book.bookInfoRaw(src, url)
  assert.equal(info.name, '书名')
  assert.equal(info.author, '作者')
  assert.equal(calls - before, 1)
  assert.equal(h.hits.length, 0)
})

test('规则代码拿不到 window、Cookie、网络与存储能力', async () => {
  const h = createHarness()
  await h.ready()

  const direct = await h.evaluate(
    [
      'typeof fetch', 'typeof XMLHttpRequest', 'typeof WebSocket', 'typeof EventSource',
      'typeof importScripts', 'typeof Worker', 'typeof caches', 'typeof indexedDB',
      'typeof localStorage', 'typeof sessionStorage', 'typeof document', 'typeof window',
      'typeof parent', 'typeof navigator', 'typeof location', 'typeof Image', 'typeof postMessage',
    ].join(' + "," + '),
  )
  assert.equal(direct.value, new Array(17).fill('undefined').join(','))

  const escaped = await h.evaluate(
    `new Function('return [' +
      'typeof fetch, typeof XMLHttpRequest, typeof WebSocket, typeof EventSource, typeof importScripts,' +
      'typeof Worker, typeof caches, typeof indexedDB, typeof localStorage, typeof sessionStorage,' +
      'typeof document, typeof window, typeof parent, typeof navigator, typeof location,' +
      'typeof self.fetch, typeof self.document, typeof self.localStorage, typeof self.navigator,' +
      'typeof postMessage' +
      '].join(",")')()`,
  )
  assert.equal(escaped.value, new Array(20).fill('undefined').join(','))

  const tryFetch = await h.evaluate('fetch("https://example.test/api/auth/me")')
  assert.equal(tryFetch.value, '')
  const tryCookie = await h.evaluate('new Function("return self.document.cookie")()')
  assert.equal(tryCookie.value, '')
  assert.equal(h.hits.length, 0, 'dangerous globals must not be invoked')
})

test('Blob Worker 不可用时退回 sandbox iframe 内执行', async () => {
  const h = createHarness({ workerWorks: false })
  await h.ready()
  const res = await h.evaluate('result + ":" + baseUrl', 'ok', 'https://fallback.test')
  assert.equal(res.ok, true)
  assert.equal(res.value, 'ok:https://fallback.test')

  const blocked = await h.evaluate('typeof fetch + "," + typeof document + "," + typeof window')
  assert.equal(blocked.value, 'undefined,undefined,undefined')
  assert.equal(h.hits.length, 0)
})

test('主线程不再执行书源 JS，沙箱具备独立源与网络封锁', () => {
  const bookSource = readFileSync(root + 'web/src/lib/bookSource.ts', 'utf8')
  assert.equal(/\bnew Function\b/.test(bookSource), false, 'bookSource.ts must not use new Function')
  assert.equal(/\beval\s*\(/.test(bookSource), false, 'bookSource.ts must not eval rules')
  assert.match(bookSource, /evalBookSourceJs/)

  const host = readFileSync(root + 'web/src/lib/bookSourceSandbox.ts', 'utf8')
  const sandboxAttr = host.match(/setAttribute\('sandbox',\s*'([^']*)'\)/)
  assert.equal(sandboxAttr?.[1], 'allow-scripts', 'sandbox iframe must stay in an opaque origin')
  assert.match(host, /postMessage\(/)

  const headers = readFileSync(root + 'public/_headers', 'utf8')
  for (const path of ['/workers/book-source-sandbox.html', '/workers/book-source-sandbox']) {
    const re = new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\n(?:  .*\\n)+')
    const block = headers.match(re)?.[0] ?? ''
    assert.match(block, /Content-Security-Policy:[\s\S]*default-src 'none'/, `${path} needs CSP`)
    assert.match(block, /connect-src 'none'/, `${path} must block network`)
    assert.match(block, /worker-src blob:/, `${path} must allow blob worker`)
    assert.match(block, /X-Content-Type-Options: nosniff/, `${path} needs nosniff`)
  }
})

test('Java 列表、嵌套字典和空集合在两种沙箱里保持结构', async () => {
  for (const workerWorks of [true,false]) {
    const h=createHarness({workerWorks})
    const result=await h.evaluate(`
      var rows=new Packages.java.util.ArrayList()
      var row=new Packages.java.util.HashMap()
      row.put("t","第一章")
      row.put("u","/read/1")
      row.put("extra",new Packages.java.util.ArrayList())
      rows.add(row)
      rows
    `)
    assert.deepEqual(JSON.parse(result.value),[{t:'第一章',u:'/read/1',extra:[]}])
    assert.equal((await h.evaluate('new Packages.java.util.ArrayList()')).value,'[]')
  }
})

test('小说静态分类先显示，慢源完成时不覆盖当前分类，切源后丢弃迟到的结果',async()=>{
  const view=readFileSync(root+'web/src/views/BookView.vue','utf8')
  const raw=view.slice(view.indexOf('async function pickCatSource()'),view.indexOf('/* ---------- 分区行'))
  const js=ts.transpile(raw,{target:ts.ScriptTarget.ES2022})
  for(const cancel of [false,true]){
    const slow=Promise.withResolvers()
    const signal=new AbortController()
    const fast={ruleExplore:{bookList:'a'},exploreUrl:'a'}
    const dynamic={ruleExplore:{bookList:'b'},exploreUrl:'@js:b'}
    const scope={abort(){}}
    const context={pickSeq:0,sectionSeq:0,catSeq:0,searchSeq:0,sectionsSeq:0,pickScope:{next:()=>signal.signal},
      sectionScope:scope,categoryScope:scope,searchScope:scope,sectionsScope:scope,
      sources:{value:[dynamic,fast]},srcIndex:{value:-1},sections:{value:[{}]},stage:{value:'home'},
      within:(s,ms,run)=>run(s),parseExploreUrl:src=>src===fast?[{name:'快'}]:slow.promise,
      loadSections:async()=>{context.sectionsSeq++}}
    for(const k of ['loadingSection','loadingCat','loadingSections','searching','catSources','catItems','curCat','catPage','catHasNext','categories','catSource'])context[k]={}
    const task=vm.runInNewContext(js+';pickCatSource()',context)
    await new Promise(r=>setImmediate(r))
    assert.equal(context.categories.value[0].name,'快')
    assert.equal(context.sectionsSeq,1)
    if(cancel)signal.abort()
    slow.resolve([{name:'慢'}])
    await task
    assert.equal(context.catSources.value.length,cancel?1:2)
    assert.equal(context.categories.value[0].name,'快')
    assert.equal(context.sectionsSeq,1)
  }
})
