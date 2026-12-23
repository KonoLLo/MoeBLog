import * as addresses from '../web/src/lib/legadoAddress.ts'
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
    TextEncoder, TextDecoder, atob, btoa,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    structuredClone,
    URL: class FixtureURL extends URL {
      static createObjectURL(blob) {
        const url = `blob:test/${++blobSeq}`
        blobs.set(url, blob.parts.join(''))
        return url
      }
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

  async function evaluate(code, result = '', baseUrl = 'https://example.test/', extra = {}) {
    await ready()
    const id = ++idSeq
    postFromHost({ flag: FLAG, kind: 'eval', id, code, result, baseUrl, ...extra })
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
  assert.equal(bad.ok,false);assert.match(bad.error,/宿主功能暂不支持/)

  const empty = await h.evaluate('', 'abc')
  assert.equal(empty.value, '')
  assert.equal(h.hits.length, 0)
})

test('沙箱输出串接 JSONPath、HTML 目录、正文备用字段和详情初始化', async () => {
  const h = createHarness()
  let calls = 0
  const mocks = {
    './shencouCover': { shencouCover },
    './legadoRules': rules, './legadoAddress': addresses,
    './abort': { throwIfAborted: signal => signal?.throwIfAborted() },
    './bookSourceSandbox': {
      async evalBookSourceJs(code, input, url, options) {
        calls++
        const extra = {}
        if (options?.sourceKey) extra.sourceKey = options.sourceKey
        if (options?.sourceHeader) extra.sourceHeader = options.sourceHeader
        if (options?.elements !== undefined) extra.elements = options.elements
        return (await h.evaluate(code, input, url, extra)).value
      },
    },
  }
  const source = readFileSync(root + 'web/src/lib/bookSource.ts', 'utf8')
  const { outputText } = ts.transpileModule(source + '\nexport {pick,pickList,pickBooks,bookInfoRaw,directPages,chaptersOf,splitUrlOptions}', {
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

  const page = new DOMParser().parseFromString(
    '<html><body><div class="catalog1"><p class="p4">小学馆</p><p class="p5">连载中</p></div>' +
    '<p class="p2">点击</p><p class="p2">更新：2026-11-29</p></body></html>',
    'text/html',
  )
  const kind = await book.pick(ctx, page, '{{@@.catalog1@class.p4@text}},{{@@.p5@text}},{{@@.p2.1@text##：##:}}', url)
  assert.equal(kind, '小学馆,连载中,更新:2026-11-29')
  const split = book.splitUrlOptions('https://example.test/search,' + JSON.stringify({
    method: 'POST', headers: "{'User-Agent':'TestUA'}", body: 'q=1',
  }))
  assert.deepEqual(JSON.parse(JSON.stringify({ method: split.opts.method, headers: split.opts.headers, body: split.opts.body })),
    { method: 'POST', headers: { 'user-agent': 'TestUA' }, body: 'q=1' })

  const tocHtml = `<html><body><div class="info_chapters">
    <p class="p1">最新章节</p>
    <ul class="p2"><li><a href="/c.php?cid=9">最新</a></li></ul>
    <p class="p1">全部章节</p>
    <ul class="p2">
      <li class="warning"><a href="/c.php?aid=1&cid=1">章节功能被拦截！将不展示插图!</a></li>
      <li>&gt;&gt;【第一卷】&lt;&lt;</li>
      <li><a href="/c.php?aid=1&cid=2">1.第一卷&gt;序</a></li>
      <li><a href="/c.php?aid=1&cid=3">2.第一卷&gt;后记</a></li>
    </ul>
    <div id="listpage"></div>
  </div><script>
    function showListPageElement() {
      var listpageHTML = \`<div class="listpage"><span class="right"><a href="/info.php?aid=1&pagecheck=abc&page=2" class="onclick">下一页</a></span></div>\`;
    }
  </script></body></html>`
  const chapterList = `.info_chapters@.p2.1@li\n\n@js:\n\nlist=[]\nlis=result\nfor(i in lis) {\n` +
    `    if(String(lis[i]).match(/href/)) {\n        lis[i].select("a").forEach(a=>{\n` +
    `            list.push({\n                text: a.text().match(/>(.*)/)[1],\n                href: a.attr("href")\n` +
    `            })\n        })\n    } else {\n        list.push({\n            text: " 🏷️ "+lis[i].text(),\n            vo: true\n` +
    `        })\n    }\n}\nlist`
  const tocSrc = {
    bookSourceUrl: 'https://example.test',
    ruleToc: {
      chapterList,
      chapterName: 'text',
      chapterUrl: 'href',
      isVolume: 'vo',
      nextTocUrl: 'text.下一页@href',
    },
  }
  const toc = await book.chaptersOf(tocSrc, tocHtml, 'https://example.test/info.php?aid=1')
  assert.deepEqual(JSON.parse(JSON.stringify(toc.list)), [
    { name: '🏷️ > > 【第一卷】 < <', url:'', isVolume:true },
    { name: '序', url: 'https://example.test/c.php?aid=1&cid=2', isVolume:false },
    { name: '后记', url: 'https://example.test/c.php?aid=1&cid=3', isVolume:false },
  ])
  assert.equal(toc.next, 'https://example.test/info.php?aid=1&pagecheck=abc&page=2')
  assert.equal(await book.pick(ctx, { text: '序', href: '/c/1', vo: true }, 'vo', url), 'true')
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
  assert.equal(tryFetch.ok,false)
  const tryCookie = await h.evaluate('new Function("return self.document.cookie")()')
  assert.equal(tryCookie.ok,false)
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

  const headers = readFileSync(root + 'public/_headers', 'utf8').replaceAll('\r\n','\n')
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

test('目录元素列表在沙箱中支持选择、取文本和跳过异常项，书源上下文可用', async () => {
  for (const workerWorks of [true, false]) {
    const h = createHarness({ workerWorks })
    const elements = [
      { tag: 'li', attrs: { class: 'warning' }, children: [{ tag: 'a', attrs: { href: '/c.php?cid=1' }, children: ['章节功能被拦截！将不展示插图!'] }] },
      { tag: 'li', attrs: {}, children: ['>>【第一卷】<<'] },
      { tag: 'li', attrs: {}, children: [{ tag: 'a', attrs: { href: '/c.php?cid=2' }, children: ['1.第一卷>序'] }] },
    ]
    const out = await h.evaluate(
      `list=[]; lis=result; for (i in lis) { if (String(lis[i]).match(/href/)) { lis[i].select("a").forEach(a => { list.push({ text: a.text().match(/>(.*)/)[1], href: a.attr("href") }) }) } else { list.push({ text: " 🏷️ "+lis[i].text(), vo: true }) } } list`,
      '', 'https://book.test/', { elements },
    )
    assert.equal(out.ok, true)
    assert.deepEqual(JSON.parse(out.value), [
      { text: ' 🏷️ >>【第一卷】<<', vo: true },
      { text: '序', href: '/c.php?cid=2' },
    ])

    const context = await h.evaluate(
      `source.getKey() + '|' + source.header + '|' + java.put('url', 'https://book.test/search')`,
      '', 'https://book.test/', { sourceKey: 'https://book.test', sourceHeader: "{'User-Agent':'TestUA'}" },
    )
    assert.equal(context.value, "https://book.test|{'User-Agent':'TestUA'}|https://book.test/search")
  }
})

test('列表无封面字段时按详情规则补全封面，跳过已有封面并响应取消', async () => {
  const view = readFileSync(root + 'web/src/views/BookView.vue', 'utf8')
  const raw = view.slice(view.indexOf('async function fillMissingCovers'), view.indexOf('const displayShelf'))
  const js = ts.transpile(raw, { target: ts.ScriptTarget.ES2022 })
  const calls = []
  const sources = { value: [
    {},
    { sourceId: 103, ruleBookInfo: { coverUrl: 'div.bookcover img@src' }, ruleExplore: { coverUrl: '' }, ruleSearch: { coverUrl: '' } },
  ] }
  const ctx = {
    sources,
    shencouCover: () => undefined,
    isAbortError: (e) => e?.name === 'AbortError',
    within: async (_signal, _ms, run) => run(_signal),
    loadBookInfo: async (_src, url) => {
      calls.push(url)
      return { cover: 'https://img.test/' + url.split('/').pop() + '.webp' }
    },
  }
  const fill = vm.runInNewContext(js + ';fillMissingCovers', ctx)
  const items = [
    { url: 'https://tw.btbox.cc/book/1.html', cover: '', srcIndex: 1 },
    { url: 'https://tw.btbox.cc/book/2.html', cover: 'https://existing/2.webp', srcIndex: 1 },
    { url: 'https://tw.btbox.cc/book/3.html', cover: '', srcIndex: 1 },
  ]
  await fill(items, new AbortController().signal)
  assert.deepEqual(calls.sort(), ['https://tw.btbox.cc/book/1.html', 'https://tw.btbox.cc/book/3.html'])
  assert.equal(items[0].cover, 'https://img.test/1.html.webp')
  assert.equal(items[1].cover, 'https://existing/2.webp')
  assert.equal(items[2].cover, 'https://img.test/3.html.webp')

  calls.length = 0
  const aborted = new AbortController()
  aborted.abort()
  const pending = { url: 'https://tw.btbox.cc/book/4.html', cover: '', srcIndex: 1 }
  await fill([pending], aborted.signal)
  assert.equal(calls.length, 0)
  assert.equal(pending.cover, '')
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

function realHost(h) {
  const listeners = new Set()
  const dispatch = data => { for(const fn of listeners) fn({source:target,data}) }
  const target = { postMessage(payload) {
    const {id,flag,kind,code,result,baseUrl,...extra}=payload
    h.evaluate(code,result,baseUrl,extra).then(out=>dispatch({...out,id}))
  }}
  const frame={style:{},setAttribute(){},contentWindow:target,remove(){}}
  const abort = { abortError:()=>Object.assign(new Error('abort'),{name:'AbortError'}),
    throwIfAborted:s=>s?.throwIfAborted(),isAbortError:e=>e?.name==='AbortError',
    runShared:(_map,_key,run,signal)=>run(signal),raceAbort:p=>p }
  const localSelection=loadTs('legadoSelection',{'./legadoRules':rules,'./legadoAddress':addresses})
  const host=loadTs('bookSourceSandbox', {
    '@/lib/assets':{versionedAssetUrl:x=>x},'@/lib/abort':abort,'./legadoSelection':localSelection
  },{window:{addEventListener(_t,fn){listeners.add(fn)},setTimeout,clearTimeout},
    document:{createElement:()=>frame,body:{appendChild(){h.ready().then(dispatch)}}}})
  return {host,abort}
}
function loadTs(name, modules, extra={}) {
  const code=readFileSync(root+'web/src/lib/'+name+'.ts','utf8')
  const out=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  const exports={}
  vm.runInNewContext(out,{exports,require:id=>modules[id]??{},URL,URLSearchParams,TextEncoder,TextDecoder,atob,btoa,DOMParser,setTimeout,clearTimeout,...extra})
  return exports
}

test('内部参数地址从搜索到详情、目录、选中音频全链路（无真实网络）',async()=>{
  const {host,abort}=realHost(createHarness())
  const requests=[]
  const choice=loadTs('chapterChoice',{'./abort':abort})
  const response=body=>new Response(JSON.stringify(body),{headers:{'content-type':'application/json'}})
  const book=loadTs('bookSource',{'./bookSourceSandbox':host,'./abort':abort,
    './legadoAddress':addresses,'./legadoRules':rules,'./shencouCover':{shencouCover},
    './chapterChoice':choice,'./sessionCache':{TTL:{},cached:(_k,_t,fn,s)=>fn(s),hashText:s=>s,cacheGet(){},cacheDelete(){}}},
    {fetch:async(path,init)=>{
      if(path==='/api/read/sign'){const body=JSON.parse(init.body);assert.equal(body.sourceKey,'fixture-source-id');assert.equal(body.referer,'https://catalog.example.org/');return response({key:'fixture',ttl:600})}
      const url=new URL(new URL(path,'https://blog.example.org').searchParams.get('u'))
      assert.equal(url.origin,'https://catalog.example.org');requests.push(url.pathname)
      if(init.method==='POST'){assert.equal(url.searchParams.get('items'),'a,b');assert.equal(init.body,'query=公开')}
      const payload={'/search':{data:[{book_id:'book',title:'合成听书',author:'测试'}]},
      '/detail/book':{data:{book_id:'book',title:'合成听书'}},
      '/toc/book':{data:[{id:'episode',title:'第一集',vip:false},{id:'locked',title:'第二集',vip:true}]},
      '/chapter/episode':{content:'https://audio.example.org/public/episode.mp3'},
      '/chapter/image':{content:['https://img.example.org/page/1.jpg','https://img.example.org/page/2.webp','https://img.example.org/page/1.jpg']}}[url.pathname]
      assert.ok(payload);return response(payload)
    }})
  const pack=(payload,type)=>"'data:;base64,'+java.base64Encode(JSON.stringify("+payload+"))+',{\"type\":\""+type+"\"}'"
  const js=code=>'<js>'+code+'</js>'
  const get=(expr,path,post='')=>js('var p=JSON.parse(java.hexDecodeToString(result));'+post+'JSON.parse(java.ajax("https://catalog.example.org/'+path+'"+'+expr+'));')
  const source={sourceId:42,bookSourceUrl:'fixture-source-id',bookSourceName:'合成媒体源',bookSourceType:0,
    searchUrl:js(pack('{key:key,page:page}','search')),
    ruleSearch:{bookList:get('encodeURIComponent(p.key)','search?q=')+'$.data',name:js('java.getString("$.title")'),author:'$.author',bookUrl:js(pack('{id:result.book_id}','detail'))},
    ruleBookInfo:{init:get('p.id','detail/','book.type=32; book.putVariable("id",p.id); cache.put("fixture_book",p.id,120); source.put("count",String(Number(source.get("count")||"0")+1));')+'$.data',name:js('java.getString("$.title")'),tocUrl:js('if(source.bookSourceName!=="合成媒体源"||book.name!=="合成听书")throw Error("metadata");'+pack('{id:result.book_id}','toc'))},
    ruleToc:{chapterList:get('p.id','toc/','if(book.getVariable("id")!==p.id||cache.get("fixture_book")!==p.id||source.get("count")!=="1")throw Error("state"); book.type=32;')+'$.data',
      chapterName:js('java.getString("$.title")'),chapterUrl:js(pack('{id:result.id}','chapter')),isVip:'$.vip'},
    ruleContent:{content:get('p.id','chapter/','if(book.name!=="合成听书"||chapter.title!=="第一集"||chapter.index!==0)throw Error("metadata");')+'$.content'}}
  const found=await book.search(source,'公开',1)
  assert.equal(found.length,1);assert.equal(found[0].name,'合成听书');assert.ok(addresses.isLegadoDataAddress(found[0].url))
  const info=await book.bookInfo(source,found[0].url)
  assert.equal(info.mediaKind,'audio');assert.equal(info.name,'合成听书')
  const chapters=await book.toc(source,found[0].url,info.tocUrl)
  assert.equal(chapters.length,2);assert.equal(chapters[0].mediaKind,'audio');assert.equal(chapters[1].isVip,true);assert.equal(chapters[0].index,0);assert.equal(chapters[1].index,1)
  assert.deepEqual(requests,['/search','/detail/book','/toc/book'])
  await assert.rejects(book.chapterMediaResource(source,chapters[1]),/会员/)
  await assert.rejects(book.chapterContent(source,chapters[0]),/不是文字/)
  const result=await book.chapterMediaResource(source,chapters[0])
  assert.equal(result.url,'https://audio.example.org/public/episode.mp3')
  assert.deepEqual(requests,['/search','/detail/book','/toc/book','/chapter/episode'])
  const imageSrc={...source,bookSourceType:2,ruleContent:{content:get('p.id','chapter/')+'$.content'}}
  const imageChapter={name:'公开图片',mediaKind:'image',index:0,bookUrl:found[0].url,url:'data:;base64,'+btoa(JSON.stringify({id:'image'}))+',{"type":"chapter"}'}
  const image=await book.chapterImageResources(imageSrc,imageChapter)
  assert.deepEqual(Array.from(image.urls),['https://img.example.org/page/1.jpg','https://img.example.org/page/2.webp','https://img.example.org/page/1.jpg'])
  assert.equal(requests.at(-1),'/chapter/image')
  const countBefore=requests.length
  await assert.rejects(book.chapterImageResources(imageSrc,{...imageChapter,isVip:true}),/会员/)
  assert.equal(requests.length,countBefore)

  const postSearch={...source,searchUrl:'https://catalog.example.org/search?q={{key}}&items=a,b,{"method":"POST","body":"query=公开"}',
    ruleSearch:{bookList:'$.data',name:'$.title',author:'$.author',bookUrl:'$.book_id'}}
  assert.equal((await book.search(postSearch,'公开')).length,1)
  assert.equal(requests.at(-1),'/search')
  await assert.rejects(book.search({...postSearch,searchUrl:'https://catalog.example.org/search,{"method":"PATCH"}'},'x'),/仅允许 GET 和 POST/)

})

test('宿主重放状态仅在成功收敛后提交，且拒绝第二个不同 POST',async()=>{
  const {host}=realHost(createHarness())
  let calls=0
  const state={variable:'',loginHeader:'',loginInfo:{},sourceValues:{}}
  const net=async()=>{calls++;return {status:200,body:'yes'}}
  const options={state,net,book:{type:8,values:{}}}
  await assert.rejects(host.evalBookSourceJs('source.put("count","1"); book.type=32; var a=java.post("https://example.org/a","x"); if(a)java.post("https://example.org/a","y"); "done"','','https://example.org',options),/多个不同的 POST/)
  assert.equal(calls,1);assert.equal(state.sourceValues.count,undefined);assert.equal(options.book.type,8)
})

test('宿主公开元数据限制长度，章节索引不跨评估传播，也不接受沙箱回写',async()=>{
  const {host}=realHost(createHarness())
  const state={variable:'',loginHeader:'',loginInfo:{},sourceValues:{}}
  const book={type:8,values:{},metadata:{name:'测试作品',author:'作者',abstract:'x'.repeat(5000)}}
  const chapter={values:{},title:'第一章',index:0}
  const options={state,book,chapter,sourceName:'合成源'}
  const output=await host.evalBookSourceJs('var out=[source.bookSourceName,book.name,book.author,book.abstract.length,chapter.title,chapter.index];book.name="改写";chapter.index=99;JSON.stringify(out)','','https://example.org',options)
  assert.deepEqual(JSON.parse(output),['合成源','测试作品','作者',4096,'第一章',0])
  assert.equal(book.metadata.name,'测试作品');assert.equal(chapter.index,0)
  assert.equal(await host.evalBookSourceJs('String(chapter.index)','','https://example.org',{state,book}),'-1')
})

test('Legado 有界缓存支持当前源文本及 JSON 内存值，隔离命名空间和源状态',async()=>{
  const {host}=realHost(createHarness())
  const state={variable:'',loginHeader:'',loginInfo:{},sourceValues:{}}
  const other={variable:'',loginHeader:'',loginInfo:{},sourceValues:{}}
  const run=(code,opts={state})=>host.evalBookSourceJs(code,'','https://example.org',opts)
  const output=await run('cache.put("分类","小说",120); cache.putMemory("分类",{name:"听书",page:1}); var obj=cache.getFromMemory("分类");obj.name="改写";JSON.stringify([cache.get("分类"),cache.getFromMemory("分类"),cache.get("missing")])')
  assert.deepEqual(JSON.parse(output),['小说',{name:'听书',page:1},null])
  assert.equal(await run('cache.get("分类")'),'小说')
  assert.equal(await run('String(cache.get("分类"))',{state:other}),'null')
  assert.equal(await run('cache.delete("分类");String(cache.get("分类"))'),'null')
  assert.deepEqual(JSON.parse(await run('JSON.stringify(cache.getFromMemory("分类"))')),{name:'听书',page:1})
  assert.equal(await run('cache.deleteMemory("分类");String(cache.getFromMemory("分类"))'),'null')
  assert.equal(await run('java.hexDecodeToString(java.hexEncodeToString("中文🎧"))'),'中文🎧')
})

test('Legado 缓存过期、敏感键、恶意原型键和容量限制，不会创建浏览器持久缓存',async()=>{
  const h=createHarness()
  const {host}=realHost(h)
  const state={variable:'',loginHeader:'',loginInfo:{},ruleCache:{
    'text:expired':{encoded:'"outdated"',expiresAt:Date.now()-100},
    'text:token':{encoded:'"fixture"',expiresAt:Date.now()+10000}
  }}
  const run=code=>host.evalBookSourceJs(code,'','https://example.org',{state})
  const result=await run('cache.put("token","x");cache.put("账号","secret");cache.put("__proto__","x");cache.put("tooBig","x".repeat(9000));cache.put("unicodeBig","中".repeat(3000));for(var i=0;i<50;i++)cache.put("key"+i,"v");JSON.stringify([cache.get("expired"),cache.get("token"),cache.get("账号"),cache.get("__proto__"),cache.get("tooBig"),cache.get("unicodeBig"),cache.get("key31"),cache.get("key32")])')
  assert.deepEqual(JSON.parse(result),[null,null,null,null,null,null,'v',null])
  assert.equal(Object.keys(state.ruleCache).length,32)
  assert.ok(state.ruleCache['text:key31'].expiresAt<=Date.now()+600000)
  assert.equal(h.hits.length,0)
})

test('网络重放时缓存只提交一次，失败或并发孤立状态不会覆盖其他成功键',async()=>{
  const {host}=realHost(createHarness())
  const state={variable:'',loginHeader:'',loginInfo:{}}
  const run=(code,net)=>host.evalBookSourceJs(code,'','https://example.org',{state,net})
  let calls=0
  const net=async()=>{calls++;return{status:200,body:'yes'}}
  assert.equal(await run('cache.put("count",String(Number(cache.get("count")||0)+1));java.ajax("https://example.org/a");cache.get("count")',net),'1')
  assert.equal(calls,1)
  assert.equal(await run('cache.get("count")'),'1')
  await assert.rejects(run('cache.put("count","bad");var response=java.post("https://example.org/a","x");if(response)java.post("https://example.org/b","y");"done"',net),/多个不同的 POST/)
  assert.equal(await run('cache.get("count")'),'1')
  let started,release
  const waiting=new Promise(r=>started=r)
  const unblock=new Promise(r=>release=r)
  const p=run('cache.put("left","one");java.ajax("https://example.org/delayed");cache.get("left")',async()=>{started();await unblock;return{status:200,body:'yes'}})
  await waiting
  assert.equal(await run('cache.put("right","two");cache.get("right")'),'two')
  release()
  assert.equal(await p,'one')
  assert.deepEqual(JSON.parse(await run('JSON.stringify([cache.get("left"),cache.get("right")])')),['one','two'])
})

test('缓存总量上限与 iframe 回退模式兼容',async()=>{
  const {host}=realHost(createHarness({workerWorks:false}))
  const state={variable:'',loginHeader:'',loginInfo:{}}
  const run=code=>host.evalBookSourceJs(code,'','https://example.org',{state})
  assert.equal(await run('for(var i=0;i<10;i++)cache.put("big"+i,"x".repeat(8190));String(cache.get("big7"))'),'null')
  const entries=Object.entries(state.ruleCache)
  assert.equal(entries.length,7)
  assert.ok(entries.reduce((sum,[key,entry])=>sum+key.length+entry.encoded.length,0)<=65536)
  assert.equal(await run('String(cache.get("big0").length)'),'8190')
})

test('Legado get/post/connect 返回兼容响应对象，ajax 仍为文本，只暴露公开响应头',async()=>{
  const {host}=realHost(createHarness())
  const requests=[]
  const net=async req=>{
    requests.push(req)
    return {status:429,body:'{"name":"fixture"}',headers:{'Content-Type':'application/json; charset="utf-8"','Retry-After':'45','Set-Cookie':'fixture-private','Authorization':'fixture-private','Location':'https://example.org/?token=fixture-private'}}
  }
  const run=code=>host.evalBookSourceJs(code,'','https://example.org',{net})
  const output=await run('var r=java.get("https://example.org/a",{"Accept":"application/json"});var a=java.ajax("https://example.org/a",{"Accept":"application/json"});JSON.stringify([r.body(),r.code(),r.statusCode(),r.message(),r.header("Content-Type"),r.headers().get("Retry-After"),r.headers().get("set-cookie"),r.header("authorization"),r.header("location"),JSON.parse(r).name,typeof a])')
  assert.deepEqual(JSON.parse(output),['{"name":"fixture"}',429,429,'HTTP 429','application/json; charset=utf-8','45',null,null,null,'fixture','string'])
  assert.equal(requests.length,1)
  const connected=await run('var r=java.connect("https://example.org/b?list=a,b",{"Accept":"application/json"});JSON.stringify([r.body(),r.code(),r.execute().statusCode(),r.headers().get("content-type")])')
  assert.deepEqual(JSON.parse(connected),['{"name":"fixture"}',429,429,'application/json; charset=utf-8'])
  assert.equal(requests[1].url,'https://example.org/b?list=a,b')
  const posted=await run('var r=java.post("https://example.org/c","x=y",{});JSON.stringify([r.statusCode(),String(r)])')
  assert.deepEqual(JSON.parse(posted),[429,'{"name":"fixture"}'])
  assert.equal(requests[2].method,'POST');assert.equal(requests[2].body,'x=y')
})

test('Legado URL 解析保持逗号、嵌套选项及内部数据地址；拒绝非 GET/POST',async()=>{
  const {host}=realHost(createHarness({workerWorks:false}))
  const requests=[]
  const run=code=>host.evalBookSourceJs(code,'','https://example.org',{net:async req=>{requests.push(req);return {status:200,body:'ok'}}})
  const url=await run('var u=java.toURL("../page?q=%E4%B8%AD+word&q=last&k=a%2Cb","https://example.org:8443/dir/sub/");JSON.stringify([u.host,u.origin,u.pathname,u.searchParams.get("q"),u.searchParams.get("k")])')
  assert.deepEqual(JSON.parse(url),['example.org','https://example.org:8443','/dir/page','last','a,b'])
  assert.equal(requests.length,0)
  await assert.rejects(run('java.toURL("file:///etc/passwd")'),/宿主功能暂不支持/)
  const optionUrl='https://example.org/path,a,b,'+JSON.stringify({method:'POST',body:'x,y',headers:{Accept:'text/plain'}})
  assert.equal(await run('java.ajax('+JSON.stringify(optionUrl)+')'),'ok')
  assert.equal(requests[0].url,'https://example.org/path,a,b')
  assert.equal(requests[0].body,'x,y')
  assert.equal(requests[0].headers.accept,'text/plain')
  const carrier='data:;base64,e30=,{"type":"detail"}'
  await run('java.ajax('+JSON.stringify(carrier)+')')
  assert.equal(requests[1].url,carrier)
  await assert.rejects(run('java.ajax("https://example.org/a",{method:"DELETE"})'),/仅允许 GET 和 POST/)
  await assert.rejects(run('java.connect("https://example.org/a").method("PUT").execute()'),/仅允许 GET 和 POST/)
  assert.equal(requests.length,2)
})

test('JS 本地选择器：JSON/HTML、getStringList、元素和 setContent 在两类沙箱中兼容',async()=>{
  for(const workerWorks of [true,false]){
    const {host}=realHost(createHarness({workerWorks}))
    const run=(code,result='')=>host.evalBookSourceJs(code,result,'https://catalog.example.org/dir/page')
    const json='{"rows":[{"name":"书1","link":"../a"},{"name":"书2","link":"../b"}]}'
    const raw=await run('var list=java.getStringList("$.rows[*].name");var el=java.getElement("$.rows[1]");JSON.stringify([list.size(),list.get(0),list[1],el.name,java.getString("$.rows[*].link",null,true)])',json)
    assert.deepEqual(JSON.parse(raw),[2,'书1','书2','书2','https://catalog.example.org/a\nhttps://catalog.example.org/b'])
    const html='<section><a href="../a"><b>甲</b></a><a href="/b">乙</a></section>'
    const result=await run('var items=java.getElements("a");var name=items.get(0).select("b").get(0).text();var urls=java.getStringList("@css:a@href",null,true);java.setContent({title:"显式JSON"});JSON.stringify([items.size(),name,urls,java.getString("$.title")])',html)
    assert.deepEqual(JSON.parse(result),[2,'甲',['https://catalog.example.org/a','https://catalog.example.org/b'],'显式JSON'])
    assert.equal(await run('java.setContent("<main><h2>替换</h2></main>");java.getString("h2@text")'),'替换')
  }
})

test('JS 本地索引选择：负值、排除、顺序、每父节点、CSS 与两个沙箱',async()=>{
  const html='<section><p class="title">甲</p><p class="title">乙</p><p class="title">丙</p></section><section><p class="title">丁</p><p class="title">戊</p></section>'
  for(const workerWorks of [true,false]){
    const {host}=realHost(createHarness({workerWorks}))
    const run=(code)=>host.evalBookSourceJs(code,html,'https://fixture.invalid')
    const out=await run('JSON.stringify([java.getString("class.title.-1@text"),java.getStringList("class.title[2,0,2,99]@text"),java.getStringList("class.title!1@text"),java.getStringList("tag.section@children.1@text"),java.getElements("tag.p[-1:0]").get(0).text(),java.getElement("class.title.0").text(),java.getStringList("@css:section > p:first-child@text")])')
    assert.deepEqual(JSON.parse(out),['戊',['丙','甲'],['甲','丙','丁','戊'],['乙','戊'],'戊','甲',['甲','丁']])
    assert.equal(await run('java.getString("class.title.99@text")'),'')
    for(const rule of ['class.title[0:3:0]@text','class.title[0,evil()]@text','class.title[99999999]@text','class.title[0]@onclick','class.title[0]@js:evil()'])
      await assert.rejects(run('java.getString('+JSON.stringify(rule)+')'),/索引|纯规则|宿主功能暂不支持/)
    const nested='<section>'.repeat(4)+'<p>x</p>'.repeat(1600)+'</section>'.repeat(4)
    await assert.rejects(host.evalBookSourceJs('java.getStringList("tag.section@tag.p.0@text")',nested,'https://fixture.invalid'),/节点超出预算/)
  }
})
test('JS 本地选择器依赖先读取真实数据，不发送基于占位值的 POST，状态失败不提交',async()=>{
  const {host}=realHost(createHarness())
  const state={variable:'',loginHeader:'',loginInfo:{}}
  const requests=[]
  const net=async req=>{requests.push(req);return {status:200,body:req.method==='GET'?'{"x":"actual"}':'ok'}}
  const run=code=>host.evalBookSourceJs(code,'','https://example.org',{state,net})
  const res=await run('var raw=java.ajax("https://example.org/read");var value=java.getString("$.x",raw);source.setVariable(value);java.post("https://example.org/action",value,{}).body()')
  assert.equal(res,'ok');assert.equal(state.variable,'actual')
  assert.deepEqual(requests.map(x=>[x.method,x.body]),[['GET',''],['POST','actual']])
  await assert.rejects(run('source.setVariable("bad");java.getString("@js:evil()",{})'),/仅支持纯规则/)
  assert.equal(state.variable,'actual')
})

test('JS 本地选择器拒绝文件/活动内容和超限选择，不执行脚本、直接网络或存储',async()=>{
  const h=createHarness()
  const {host}=realHost(h)
  const run=code=>host.evalBookSourceJs(code,'','https://example.org')
  await assert.rejects(run('java.getString("title##.*", "<title>测试</title>")'),/仅支持纯规则/)
  await assert.rejects(run('java.getString("text","x".repeat(131073))'),/宿主功能暂不支持|超出预算/)
  await assert.rejects(run('var x=[];for(var i=0;i<17;i++)x.push(java.getString("$.a",{a:String(i)}));x.join(",")'),/超出总预算/)
  const html='<a href="file:///private">a</a><a href="https://example.org/a">b</a>'
  const raw=await run('java.getStringList("a@href",'+JSON.stringify(html)+',true)')
  assert.deepEqual(JSON.parse(raw),['https://example.org/a'])
  const fallback=await run('java.getString("a:first-child@href||a:last-child@href",'+JSON.stringify(html)+',true)')
  assert.equal(fallback,'https://example.org/a')

  assert.deepEqual(h.hits,[])
})

test('JS 选择器并发隔离，取消不提交源状态',async()=>{
  const {host}=realHost(createHarness())
  const evalJs=(code,result,opts)=>host.evalBookSourceJs(code,result,'https://example.org',opts)
  const values=await Promise.all([evalJs('java.getString("$.name")','{"name":"甲"}'),evalJs('java.getString("$.name")','{"name":"乙"}')])
  assert.deepEqual(values,['甲','乙'])
  const state={variable:'before',loginHeader:'',loginInfo:{}}
  const controller=new AbortController()
  let start,finish
  const started=new Promise(r=>start=r),done=new Promise(r=>finish=r)
  const pending=evalJs('source.setVariable("after");var data=java.ajax("https://example.org/read");java.getString("$.x",data)','',{state,signal:controller.signal,net:async()=>{start();await done;return {status:200,body:'{"x":"new"}'}}})
  await started;controller.abort();finish()
  await assert.rejects(pending,{name:'AbortError'})
  assert.equal(state.variable,'before')
})

test('JS XPath 使用模板转无命名空间惰性 XML，模拟原生 evaluator 验证参数及结果',()=>{
  let checked=false
  class XPathFixtureParser extends DOMParser{
    parseFromString(input,mime){
      const doc=super.parseFromString(input,mime)
      if(mime==='application/xml')doc.evaluate=(expr,ctx)=>{
        assert.equal(expr,'//a/@href')
        assert.equal(ctx,doc)
        assert.equal(doc.documentElement.tagName.toLowerCase(),'html')
        const el=doc.querySelector('a')
        assert.equal(el.getAttribute('href'),'../a')
        checked=true;let done=false
        return {resultType:4,iterateNext:()=>{if(done)return null;done=true;return {nodeType:2,textContent:el.getAttribute('href')}}}
      }
      return doc
    }
  }
  const local=loadTs('legadoSelection',{'./legadoRules':rules,'./legadoAddress':addresses},{DOMParser:XPathFixtureParser})
  const result=local.selectLocal({kind:'texts',rule:'@xpath://a/@href',input:'<a href="../a">甲</a>',baseUrl:'https://example.org/dir/p',isUrl:true})
  assert.equal(checked,true)
  assert.deepEqual(Array.from(result.items),['https://example.org/a'])
})

test('JS 选择器可完整返回千章级简单目录，超过数量上限明确拒绝',async()=>{
  const {host}=realHost(createHarness())
  const rows=Array.from({length:1025},(_,i)=>({chapter:'章'+i}))
  const result=await host.evalBookSourceJs('var rows=java.getStringList("$.rows[*].chapter");JSON.stringify([rows.size(),rows.get(1024)])',JSON.stringify({rows}),'https://example.org')
  assert.deepEqual(JSON.parse(result),[1025,'章1024'])
  await assert.rejects(host.evalBookSourceJs('java.getStringList("$.rows[*]")',JSON.stringify({rows:Array.from({length:2049},(_,i)=>i)}),'https://example.org'),/超出数量预算/)
})

test('JS 纯 CSS/JSONPath %% 交错列表：首列锚定、空列差异、预算与原组合语义',async()=>{
  const json=JSON.stringify({left:['甲','乙'],right:['一','二','多余'],third:['末'],'%%':['引号内'],empty:[]})
  const html='<div><p class=left>甲</p><p class=left>乙</p><p class=right>一</p><p class=right>二</p><p class=right>多余</p><p class=third>末</p><p data-mark="%%">引号内</p></div>'
  for(const workerWorks of [true,false]){
    const {host}=realHost(createHarness({workerWorks}))
    const run=(code,input)=>host.evalBookSourceJs(code,input,'https://fixture.invalid')
    const select=(method,rule,input)=>run(`JSON.stringify(java.${method}(${JSON.stringify(rule)}))`,input).then(JSON.parse)
    assert.deepEqual(await select('getStringList','$.left[*]%%$.right[*]%%$.third[*]',json),['甲','一','末','乙','二'])
    assert.deepEqual(await select('getStringList','$.right[*]%%$.left[*]',json),['一','甲','二','乙','多余'])
    assert.deepEqual(await select('getStringList','$.empty[*]%%$.left[*]%%$.right[*]',json),['甲','一','乙','二'])
    assert.deepEqual(await select('getElements','$.empty[*]%%$.left[*]%%$.right[*]',json),['甲','一','乙','二'])
    assert.deepEqual(await select('getStringList','$.empty[*]%%$.empty[*]',json),[])
    assert.deepEqual(await select('getStringList',`$['%%'][*]%%$.left[*]`,json),['引号内','甲'])
    assert.deepEqual(await select('getStringList','.left@text%%.right@text%%.third@text',html),['甲','一','末','乙','二'])
    assert.deepEqual(await select('getStringList','.missing@text%%.left@text%%.right@text',html),['甲','一','乙','二'])
    assert.deepEqual(await select('getStringList','[data-mark="%%"]@text',html),['引号内'])
    assert.deepEqual(await select('getStringList','.missing@text||.left@text',html),['甲','乙'])
    assert.deepEqual(await select('getStringList','.left@text&&.third@text',html),['甲','乙','末'])
    const elems=rule=>run(`JSON.stringify(java.getElements(${JSON.stringify(rule)}).map(x=>x.text()))`,html).then(JSON.parse)
    assert.deepEqual(await elems('.left%%.right%%.third'),['甲','一','末','乙','二'])
    assert.deepEqual(await elems('.missing%%.left'),[],'JSoup getElements retains empty first column')
    assert.deepEqual(await elems('.left%%.missing%%.right'),['甲','一','乙','二'])
    for(const rule of ['$.left[*]%%$.right[*]&&$.third[*]','$.left[*]||$.right[*]%%$.third[*]','%%$.left[*]','$.left[*]%%','$.left[*]%%$.right[*]%%.invalid','$.left[*]%%@xpath://a','$.left[*]%%$.right[?()]','$.left[%%$.right[*]','$.left[*]%%@js:evil()',Array(9).fill('$.left[*]').join('%%')])
      await assert.rejects(select('getStringList',rule,json),/交错|纯规则|JSONPath rule invalid/)
    for(const rule of ['.left@text%%.right@onclick','.left@text%%.right[foo?]@text','.left@text%%@xpath://p','a@text%%a@text##.*'])
      await assert.rejects(select('getStringList',rule,html),/交错|属性无效|纯规则/)
    const big=JSON.stringify({a:Array.from({length:1025},(_,i)=>i)})
    await assert.rejects(select('getStringList','$.a[*]%%$.a[*]',big),/数量预算/)
    const wide='<section>'+('<p>x</p>'.repeat(1024))+'</section>'
    await assert.rejects(select('getStringList',Array(7).fill('p@text').join('%%'),wide),/节点|数量预算/)
    const deep=JSON.stringify({rows:Array.from({length:1800},()=>({x:1}))})
    await assert.rejects(select('getStringList',Array(8).fill('$..missing').join('%%'),deep),/JSONPath budget|预算/)
  }
})

test('文字副文：既有首次响应提取、分页后一次追加、不增请求、不影响主文/备用/取消/媒体',async()=>{
  const {abort}=realHost(createHarness()),choice=loadTs('chapterChoice',{'./abort':abort})
  const selection=loadTs('legadoSelection',{'./legadoRules':rules,'./legadoAddress':addresses})
  const session=loadTs('sessionCache',{'./abort':abort})
  // Linkedom requires an explicit body for fragments real browsers wrap implicitly.
  class BrowserLikeParser {parseFromString(html,type){return new DOMParser().parseFromString(/<html[\s>]/i.test(html)?html:'<html><body>'+html+'</body></html>',type)}}
  const pages={
    '/one':'<html><body><article><p>旧正文第一页</p></article><aside>旧附注 &amp; 说明</aside><a class="next" href="/two">下一页</a></body></html>',
    '/two':'<html><body><article><p>正文第二页</p></article><aside>不得追加次页副文</aside></body></html>',
    '/empty':'<html><body><article></article><aside>不能替代主文</aside></body></html>',
    '/alt':'<html><body><article><p>备用正文</p></article><aside>备用附注</aside></body></html>',
    '/json':JSON.stringify({content:'JSON正文',note:['附注甲','附注乙']}),
    '/url':JSON.stringify({content:'JSON正文',note:'https://supplement.invalid/note'}),
    '/markup':JSON.stringify({content:'JSON正文',note:'<img src="https://supplement.invalid/p.png">'}),
    '/audio':JSON.stringify({content:'https://audio.example.org/sample.mp3',note:'https://supplement.invalid/lyrics.lrc'}),
    '/image':JSON.stringify({content:['https://img.example.org/page.png'],note:'https://supplement.invalid/comment'}),
    '/lrc':JSON.stringify({content:'https://audio.example.org/sample.mp3',note:'[00:00.00]原创开场\n[00:01.50]原创第二行'}),
    '/bad-audio':JSON.stringify({content:'https://audio.example.org/drm/sample.mp3',note:'[00:00.00]不得显示'}),
  }
  const requests=[];let cancel
  const book=loadTs('bookSource',{'./legadoSelection':selection,'./legadoAddress':addresses,'./legadoRules':rules,'./chapterChoice':choice,'./abort':abort,'./sessionCache':session,'./shencouCover':{shencouCover},'./bookSourceSandbox':{evalBookSourceJs:()=>assert.fail('副文不可执行脚本')}},{DOMParser:BrowserLikeParser,
    fetch:async(path,init)=>{
      if(path==='/api/read/sign')return new Response('{"key":"fixture","ttl":600}',{headers:{'content-type':'application/json'}})
      const u=new URL(new URL(path,'https://blog.example.org').searchParams.get('u'))
      assert.equal(u.origin,'https://catalog.example.org');assert.equal(init.method||'GET','GET')
      assert.ok(Object.hasOwn(pages,u.pathname),'unexpected supplemental request '+u.pathname)
      requests.push(u.pathname);if(cancel&&(u.pathname==='/one'||u.pathname==='/lrc'))cancel.abort()
      return new Response(pages[u.pathname],{headers:{'content-type':pages[u.pathname].startsWith('{')?'application/json':'text/html'}})
    }
  })
  const base='https://catalog.example.org',src={sourceId:1,bookSourceType:0,bookSourceUrl:base,ruleContent:{content:'article@html',nextContentUrl:'.next@href',replaceRegex:'##旧正文##新正文',subContent:'aside@text'}},chapter={name:'合成章',url:base+'/one'}
  const body=await book.chapterContent(src,chapter)
  assert.match(body,/新正文第一页/);assert.ok(body.indexOf('正文第二页')<body.indexOf('旧附注 &amp; 说明'))
  assert.ok(!body.includes('不得追加次页副文'));assert.deepEqual(requests,['/one','/two'])
  assert.equal(await book.chapterContent(src,chapter),body);assert.deepEqual(requests,['/one','/two'])
  const primary=await book.chapterContent({...src,ruleContent:{...src.ruleContent,subContent:undefined}},chapter,{fresh:true})
  assert.equal(body,primary+'<p>旧附注 &amp; 说明</p>');assert.deepEqual(requests.slice(-2),['/one','/two'])
  const json={...src,sourceId:2,ruleContent:{content:'$.content',subContent:'$.note'}}
  const jsonBody=await book.chapterContent(json,{name:'JSON',url:base+'/json'});assert.match(jsonBody,/JSON正文/);assert.ok(jsonBody.endsWith('<p>附注甲</p><p>附注乙</p>'));assert.equal(requests.at(-1),'/json')
  for(const bad of ['@js:java.ajax("https://supplement.invalid/")','<js>unknown()</js>','aside@html','aside@href','aside@text##.*##','aside@text&&p@text']){
    const before=requests.length,result=await book.chapterContent({...src,ruleContent:{...src.ruleContent,subContent:bad}},chapter,{fresh:true})
    assert.equal(result,primary);assert.deepEqual(requests.slice(before),['/one','/two'])
  }
  for(const path of ['/url','/markup']){
    const count=requests.length,result=await book.chapterContent(json,{name:'异常副文',url:base+path})
    assert.match(result,/JSON正文/);assert.ok(!result.includes('supplement.invalid'));assert.deepEqual(requests.slice(count),[path])
  }
  const before=requests.length,alternate=await book.chapterContent(src,{name:'备用',url:base+'/empty',alternate:base+'/alt'})
  assert.match(alternate,/备用正文.*备用附注/);assert.ok(!alternate.includes('不能替代主文'));assert.deepEqual(requests.slice(before),['/empty','/alt'])
  cancel=new AbortController();await assert.rejects(book.chapterContent(src,chapter,{fresh:true,signal:cancel.signal}),/abort|Abort/i);cancel=undefined
  const audio=await book.chapterMediaResource({...json,bookSourceType:1},{name:'公开音频',mediaKind:'audio',url:base+'/audio'});assert.deepEqual({...audio},{kind:'audio',url:'https://audio.example.org/sample.mp3'})
  const lrcSrc={...json,bookSourceType:1},lrcChapter={name:'本地歌词',mediaKind:'audio',url:base+'/lrc'}
  const beforeLrc=requests.length
  const lrc=await book.chapterMediaResource(lrcSrc,lrcChapter)
  assert.equal(lrc.rawLrc,'[00:00.00]原创开场\n[00:01.50]原创第二行')
  assert.deepEqual(requests.slice(beforeLrc),['/lrc'])
  await assert.rejects(book.chapterMediaResource(lrcSrc,{...lrcChapter,url:base+'/bad-audio'}),/公开 HTTPS/)
  cancel=new AbortController();await assert.rejects(book.chapterMediaResource(lrcSrc,lrcChapter,{fresh:true,signal:cancel.signal}),/abort|Abort/i);cancel=undefined
  const direct=await book.chapterMediaResource({...lrcSrc,ruleContent:{subContent:'$.note'}},{...lrcChapter,url:'https://audio.example.org/sample.mp3'})
  assert.equal(direct.rawLrc,undefined)
  await book.chapterMediaResource(lrcSrc,{...lrcChapter,url:base+'/audio'})
  const image=await book.chapterImageResources({...json,bookSourceType:2},{name:'公开图片',mediaKind:'image',url:base+'/image'});assert.deepEqual(Array.from(image.urls),['https://img.example.org/page.png'])
  assert.deepEqual(requests.slice(-2),['/audio','/image'])
})

test('纯文字副文预算、危险字段或内容、无效数据全部失败关闭',()=>{
  const {textSupplement}=loadTs('legadoSelection',{'./legadoRules':rules,'./legadoAddress':addresses})
  const html='<article><aside><b>安全</b><script>隐藏脚本</script><img src="https://supplement.invalid/a.png"> &amp; 文本</aside></article>'
  assert.equal(textSupplement('aside@text',html),'安全 & 文本');assert.equal(textSupplement('@css:article@aside@text',html),'安全 & 文本')
  assert.equal(textSupplement('$.note',JSON.stringify({note:['甲','乙']})),'甲\n乙')
  for(const bad of ['aside@html','aside@outerHtml','aside@href','aside@onclick','aside@text%%article@text','aside@text||p@text','@xpath://aside','@js:evil()','aside@text##.*##','aside[bad?]@text'])assert.equal(textSupplement(bad,html),'')
  for(const note of [['甲',{}],['甲',42],Array(65).fill('行'),'界'.repeat(6000),'a\r'.repeat(65),'https://supplement.invalid/lrc','<b>原始HTML</b>','//supplement.invalid/ref','读取 javascript:alert(1)'])assert.equal(textSupplement('$.note',JSON.stringify({note})),'')
  assert.equal(textSupplement('$.note','{"note":'), '')
  assert.equal(textSupplement('$.note',JSON.stringify({note:'x'.repeat(130000),padding:'z'.repeat(3000)})),'')
  assert.equal(textSupplement('$.note',JSON.stringify({note:'a'.repeat(16*1024)})).length,16*1024)
})

test('正文静态交错仅消费已获取文字：首列锚定、空列、拒绝混合和资源属性',()=>{
  const {mainTextInterleave:read}=loadTs('legadoSelection',{'./legadoRules':rules,'./legadoAddress':addresses})
  const input='<p class="a">甲<script>隐藏</script></p><p class="a">乙</p><p class="b">一</p><p class="b">二</p><p class="b">尾</p><p class="c">丙</p>'
  assert.equal(read('.a@text%%.b@text%%.c@text',input),'甲\n一\n丙\n乙\n二')
  assert.equal(read('.missing@text%%.a@text',input),'甲\n乙')
  const json=JSON.stringify({a:['甲','乙'],b:['一','二','尾'],c:['丙'],empty:[]})
  assert.equal(read('$.a[*]%%$.b[*]%%$.c[*]',json),'甲\n一\n丙\n乙\n二')
  assert.equal(read('$.empty[*]%%$.a[*]',json),'甲\n乙')
  assert.equal(read('$.a[*]%%$.b[*]',JSON.stringify({a:['原文'],b:[{x:'不是字符串'}]})),'')
  for(const bad of ['.a@href%%.b@text','.a@html%%.b@text','.a@text%%.b@text||.c@text','$.a[*]%%.b@text','.a@text%%'])assert.equal(read(bad,input),'')
  for(const legacy of ['.a@text','.a@text||.b@text','<js>java.getStringList("a%%b")</js>','.a[data-x="%%"]@text'])assert.equal(read(legacy,input),undefined)
  assert.equal(read('$.a[*]%%$.b[*]',JSON.stringify({a:Array(1025).fill('甲'),b:Array(1025).fill('乙')})),'')
  assert.equal(read('$.a[*]%%$.b[*]',JSON.stringify({a:['甲'.repeat(45000)],b:['乙']})),'')
})

test('本地LRC只支持有界时间标签与纯文字，不解析地址脚本或标记',()=>{
  const {localTimedLyrics}=loadTs('legadoSelection',{'./legadoRules':rules,'./legadoAddress':addresses})
  const read=note=>localTimedLyrics('$.note',JSON.stringify({note}))
  assert.equal(read(['[00:00.00][00:01.500] 原创','[00:02.00]结尾']),'[00:00.00][00:01.500] 原创\n[00:02.00]结尾')
  for(const note of ['https://supplement.invalid/lyrics.lrc','[00:60.00]错','[00:01.0]错','[00:01.00]https://supplement.invalid','[00:01.00]/lyrics','[00:01.00]../lyrics.lrc','[00:01.00]<b>字</b>','[00:01.00]javascript:alert(1)','[00:01.00]'.repeat(5)+'字',Array(65).fill('[00:01.00]字'),Array(33).fill('[00:01.00]'.repeat(4)+'字')])assert.equal(read(note),'')
})

test('在线目录分卷：HTML/JSON分页同名卷与重复编号、普通URL去重、反转和无卷请求',async()=>{
  const {abort}=realHost(createHarness()),choice=loadTs('chapterChoice',{'./abort':abort})
  const selection=loadTs('legadoSelection',{'./legadoRules':rules,'./legadoAddress':addresses})
  const session=loadTs('sessionCache',{'./abort':abort})
  const base='https://catalog.example.org'
  const row=(name,url,volume=false)=>({name,url,volume})
  const first=[row('同名卷','',true),row('第1章 一卷甲','/a1'),row('第2章 一卷乙','/a2'),row('普通无地址',''),row('','',true)]
  const second=[row('第2章 一卷乙','/a2'),row('同名卷','/forbidden-volume',true),row('第1章 二卷甲','/b1'),row('第2章 二卷乙','/b2')]
  const html=(rows,next='')=>'<html><body><ul>'+rows.map(r=>'<li data-volume="'+r.volume+'"><span>'+r.name+'</span>'+(r.url?'<a href="'+r.url+'">链接</a>':'')+'</li>').join('')+'</ul>'+(next?'<a class="next" href="'+next+'">下一页</a>':'')+'</body></html>'
  const pages={
    '/html':html(first,'/html2'),'/html2':html(second),
    '/json':JSON.stringify({chapters:first,next:'/json2'}),'/json2':JSON.stringify({chapters:second}),
    '/only':JSON.stringify({chapters:[row('仅卷标题','',true)]}),
    '/a2':'<html><body><article><p>原创一卷第二章。</p></article></body></html>',
    '/b1':'<html><body><article><p>原创二卷第一章。</p></article></body></html>'
  }
  const requests=[]
  let signs=0
  const book=loadTs('bookSource',{'./legadoSelection':selection,'./legadoAddress':addresses,'./legadoRules':rules,'./chapterChoice':choice,'./abort':abort,'./sessionCache':session,'./shencouCover':{shencouCover},'./bookSourceSandbox':{evalBookSourceJs:()=>assert.fail('静态规则不执行脚本')}},{fetch:async(path,init)=>{
    if(path==='/api/read/sign'){signs++;return new Response('{"key":"fixture","ttl":600}',{headers:{'content-type':'application/json'}})}
    const url=new URL(new URL(path,'https://blog.example.org').searchParams.get('u'))
    assert.equal(url.origin,base);assert.ok(Object.hasOwn(pages,url.pathname),'unexpected request '+url.pathname);requests.push(url.pathname)
    return new Response(pages[url.pathname],{headers:{'content-type':pages[url.pathname].startsWith('{')?'application/json':'text/html'}})
  }})
  const htmlRule={chapterList:'li',chapterName:'span@text',chapterUrl:'a@href',isVolume:'data-volume',nextTocUrl:'a.next@href'}
  const jsonRule={chapterList:'$.chapters[*]',chapterName:'$.name',chapterUrl:'$.url',isVolume:'$.volume',nextTocUrl:'$.next'}
  const expected=['同名卷','第1章 一卷甲','第2章 一卷乙','同名卷','第1章 二卷甲','第2章 二卷乙']
  for(const [path,rule,id] of [['/html',htmlRule,81],['/json',jsonRule,82]]){
    const src={sourceId:id,bookSourceUrl:base,bookSourceType:0,ruleToc:rule,ruleContent:{content:'article@html'}}
    const before=requests.length,list=await book.toc(src,base+path)
    assert.deepEqual(Array.from(list,c=>c.name),expected)
    assert.deepEqual(requests.slice(before),[path,path+'2'])
    assert.equal(list[0].url,'');assert.equal(list[3].url,'');assert.notEqual(list[0].volumeKey,list[3].volumeKey)
    assert.deepEqual(Array.from(list,c=>c.url),['',base+'/a1',base+'/a2','',base+'/b1',base+'/b2'])
    assert.equal(choice.nextReadableChapter(list,2,1).url,base+'/b1')
    assert.equal(choice.nextReadableChapter(list,4,-1).url,base+'/a2')
    assert.equal(choice.findChapter(list,'同名卷'),null)
    assert.equal(choice.findChapter(list,'第1章 二卷甲',base+'/b1').url,base+'/b1')
    const reqs=requests.length,sig=signs
    for(const c of [list[0],list[3],{...list[3],url:base+'/forbidden-volume'}]){
      assert.deepEqual(Array.from(choice.chapterUrls(c)),[])
      await assert.rejects(book.chapterContent(src,c),/分卷/)
    }
    assert.equal(requests.length,reqs);assert.equal(signs,sig)
    const reversed=await book.toc({...src,sourceId:id+10,ruleToc:{...rule,reverse:true}},base+path)
    assert.deepEqual(Array.from(reversed,c=>c.name),['同名卷','第2章 二卷乙','第1章 二卷甲','同名卷','第2章 一卷乙','第1章 一卷甲'])
    assert.deepEqual(Array.from(reversed,c=>c.url),['',base+'/b2',base+'/b1','',base+'/a2',base+'/a1'])
    const again=await book.toc(src,base+path)
    assert.deepEqual(Array.from(again,c=>choice.chapterKey(c)),Array.from(list,c=>choice.chapterKey(c)))
  }
  const only=await book.toc({sourceId:90,bookSourceType:0,bookSourceUrl:base,ruleToc:jsonRule},base+'/only')
  assert.equal(only.length,1);assert.equal(only.some(choice.isReadableChapter),false)
})

test('在线目录显式方向优先且仅一次反转，分页去重、无前缀旧排序和分卷组保持',async()=>{
  const {abort}=realHost(createHarness()),choice=loadTs('chapterChoice',{'./abort':abort})
  const selection=loadTs('legadoSelection',{'./legadoRules':rules,'./legadoAddress':addresses})
  const session=loadTs('sessionCache',{'./abort':abort})
  class BrowserLikeParser {parseFromString(html,type){return new DOMParser().parseFromString(/<html[\s>]/i.test(html)?html:'<html><body>'+html+'</body></html>',type)}}
  const base='https://catalog.example.org'
  const rows=[{name:'第3章',url:'/c3'},{name:'第1章',url:'/c1'},{name:'第2章',url:'/c2'}]
  const rowHtml=(rs,next='')=>'<html><body><ul>'+rs.map(r=>'<li><span>'+r.name+'</span><a href="'+r.url+'">链接</a></li>').join('')+'</ul>'+(next?'<a class="next" href="'+next+'">下一页</a>':'')+'</body></html>'
  const group=[{name:'同名卷',volume:true},{name:'第2章 二卷乙',url:'/b2'},{name:'第1章 二卷甲',url:'/b1'},{name:'同名卷',volume:true},{name:'第2章 一卷乙',url:'/a2'},{name:'第1章 一卷甲',url:'/a1'}]
  const pages={
    '/html':rowHtml(rows.slice(0,2),'/html2'),'/html2':rowHtml(rows.slice(1)),
    '/json':JSON.stringify({chapters:rows.slice(0,2),next:'/json2'}),'/json2':JSON.stringify({chapters:rows.slice(1)}),
    '/volume':JSON.stringify({chapters:group}),
    '/c3':'<html><body><article><p>原创第三章。</p></article></body></html>'
  }
  const requests=[]
  let signs=0
  const book=loadTs('bookSource',{'./legadoSelection':selection,'./legadoAddress':addresses,'./legadoRules':rules,'./chapterChoice':choice,'./abort':abort,'./sessionCache':session,'./shencouCover':{shencouCover},'./bookSourceSandbox':{evalBookSourceJs:()=>assert.fail('不能执行未知前缀脚本')}},{DOMParser:BrowserLikeParser,fetch:async(path)=>{
    if(path==='/api/read/sign'){signs++;return new Response('{"key":"fixture","ttl":600}',{headers:{'content-type':'application/json'}})}
    const url=new URL(new URL(path,'https://blog.example.org').searchParams.get('u'))
    assert.equal(url.origin,base);assert.ok(Object.hasOwn(pages,url.pathname),'unexpected request '+url.pathname);requests.push(url.pathname)
    return new Response(pages[url.pathname],{headers:{'content-type':pages[url.pathname].startsWith('{')?'application/json':'text/html'}})
  }})
  const html={chapterList:'+li',chapterName:'span@text',chapterUrl:'a@href',nextTocUrl:'a.next@href',reverse:true}
  const json={chapterList:'-@json: $.chapters[*]',chapterName:'$.name',chapterUrl:'$.url',nextTocUrl:'$.next',reverse:false}
  const source={sourceId:101,bookSourceType:0,bookSourceUrl:base,ruleToc:html,ruleContent:{content:'article@html'}}
  const list=await book.toc(source,base+'/html')
  assert.deepEqual(Array.from(list,c=>c.name),['第3章','第1章','第2章']);assert.deepEqual(requests,['/html','/html2'])
  const body=await book.chapterContent(source,list[0]);assert.match(body,/原创第三章/);assert.equal(requests.at(-1),'/c3')
  const before=requests.length
  const reverse=await book.toc({...source,sourceId:102,ruleToc:json},base+'/json')
  assert.deepEqual(Array.from(reverse,c=>c.name),['第2章','第1章','第3章']);assert.deepEqual(requests.slice(before),['/json','/json2'])
  const old=await book.toc({...source,ruleToc:{...html,chapterList:'li'}},base+'/html')
  assert.deepEqual(Array.from(old,c=>c.name),['第1章','第2章','第3章'],'unprefixed heuristic and legacy cache preserved')
  const volume=await book.toc({...source,sourceId:103,ruleToc:{...json,isVolume:'$.volume'}},base+'/volume')
  assert.deepEqual(Array.from(volume,c=>c.name),['同名卷','第1章 一卷甲','第2章 一卷乙','同名卷','第1章 二卷甲','第2章 二卷乙'])
  assert.deepEqual(Array.from(volume,c=>c.url),['',base+'/a1',base+'/a2','',base+'/b1',base+'/b2'])
  const n=requests.length,sign=signs
  for(const chapterList of ['-@js:unknown()','+<js>bad()</js>','++li','-li##.*##']){
    await assert.rejects(book.toc({...source,ruleToc:{...html,chapterList}},base+'/html'),/目录方向前缀/)
  }
  assert.equal(requests.length,n);assert.equal(signs,sign)
})


test('搜索与发现静态方向：HTML/JSON原结果顺序，先URL去重再反转，每次仅既有响应，拒绝新增逐行脚本',async()=>{
  const {abort}=realHost(createHarness()),choice=loadTs('chapterChoice',{'./abort':abort})
  const selection=loadTs('legadoSelection',{'./legadoRules':rules,'./legadoAddress':addresses})
  const session=loadTs('sessionCache',{'./abort':abort})
  const base='https://catalog.example.org',requests=[]
  const rows=[{name:'丙',url:'/c'},{name:'甲',url:'/a'},{name:'重复甲',url:'/a'},{name:'乙',url:'/b'},{name:'缺URL',url:''},{name:'内部数据',url:'data:;base64,e30=,{"type":"detail"}'}]
  const pages={
    '/html':'<html><body><ul>'+rows.map(r=>'<li><span>'+r.name+'</span>'+(r.url?'<a href="'+r.url.replace(/"/g,'&quot;')+'">链接</a>':'')+'</li>').join('')+'</ul></body></html>',
    '/json':JSON.stringify({items:rows})
  }
  const book=loadTs('bookSource',{'./legadoSelection':selection,'./legadoAddress':addresses,'./legadoRules':rules,'./chapterChoice':choice,'./abort':abort,'./sessionCache':session,'./shencouCover':{shencouCover},'./bookSourceSandbox':{evalBookSourceJs:()=>assert.fail('signed rules must not enable scripts')}},{fetch:async(path,init)=>{
    if(path==='/api/read/sign')return new Response('{"key":"fixture","ttl":600}',{headers:{'content-type':'application/json'}})
    const url=new URL(new URL(path,'https://blog.example.org').searchParams.get('u'))
    assert.equal(url.origin,base);assert.ok(Object.hasOwn(pages,url.pathname));requests.push(url.pathname)
    return new Response(pages[url.pathname],{headers:{'content-type':url.pathname==='/json'?'application/json':'text/html'}})
  }})
  for(const [path,list,fields,id] of [['/html','li',{name:'span@text',bookUrl:'a@href'},101],['/json','$.items[*]',{name:'$.name',bookUrl:'$.url'},102]]){
    for(const [prefix,expected] of [['+',['丙','甲','乙']],['-',['乙','甲','丙']],['',['丙','甲','重复甲','乙','内部数据']]]){
      const src={sourceId:id,bookSourceUrl:base,searchUrl:base+path,ruleSearch:{bookList:prefix+list,...fields},ruleExplore:{bookList:prefix+list,...fields}}
      const start=requests.length
      const found=await book.search(src,'例',1,{fresh:true}),discovered=await book.explore(src,base+path,1,{fresh:true})
      assert.deepEqual(Array.from(found,b=>b.name),expected)
      assert.deepEqual(Array.from(discovered,b=>b.name),expected)
      assert.ok([...found,...discovered].every(b=>b.staticListOnly===(prefix?true:undefined)))
      assert.deepEqual(requests.slice(start),[path,path])
    }
    for(const bad of ['<js>java.ajax("https://unrequested.example.org")</js>','@put:{"x":"a"}','span@text##x##y','@get:{x}']){
      const src={sourceId:id+20,bookSourceUrl:base,searchUrl:base+path,ruleSearch:{bookList:'+'+list,...fields,name:bad},ruleExplore:{bookList:'+'+list,...fields,name:bad}}
      const start=requests.length
      await assert.rejects(book.search(src,'例',1,{fresh:true}),/静态/)
      await assert.rejects(book.explore(src,base+path,1,{fresh:true}),/静态/)
      assert.deepEqual(requests.slice(start),[path,path])
    }
  }
})


test('文字正文静态 @all：保留段落强调、拒绝任何属性和活动资源、已有替换后再白名单',async()=>{
  const selection=loadTs('legadoSelection',{'./legadoRules':rules,'./legadoAddress':addresses})
  const {mainTextAll:read,textOnlyLayout:finalize}=selection
  const input='<html><body><div class="body" onclick="evil()"><p id="p">甲 <b>强调</b><i>斜体</i><br>乙</p><p>丙 &amp; &lt;纯文字&gt;</p><a href="https://media.example.org/forbidden-all">链接文字</a><img src="https://media.example.org/forbidden-all.png"><script>不应出现</script><iframe src="https://media.example.org/forbidden-all"></iframe><div hidden>隐藏</div></div></body></html>'
  const expected='<div><p>甲 <strong>强调</strong><em>斜体</em><br>乙</p><p>丙 &amp; &lt;纯文字&gt;</p>链接文字</div>'
  assert.equal(read('@css: .body@all',input),expected)
  assert.equal(read('.body@html',input),undefined)
  assert.equal(read('<js>result</js>@all',input),undefined)
  for(const bad of ['.body@all||p@all','.body@all%%p@all','@json: $.data@all','@all','script@all','img@all','.body@[@all'])assert.equal(read(bad,input),'')
  assert.equal(read('.body@all','{"body":"文字"}'),'')
  assert.equal(read('.body@all','<div class="body">'+('甲'.repeat(45000))+'</div>'),'')
  assert.equal(read('.body@all','<div class="body">'+('<span>'.repeat(70))+'甲'+('</span>'.repeat(70))+'</div>'),'')
  assert.equal(finalize('<p onclick="x()">安全<img src="https://media.example.org/forbidden-all.png"><a href="https://media.example.org/forbidden-all">链接文字</a><strong>强调</strong></p>'),'<p>安全链接文字<strong>强调</strong></p>')
  const {abort}=realHost(createHarness()),choice=loadTs('chapterChoice',{'./abort':abort}),session=loadTs('sessionCache',{'./abort':abort})
  const base='https://catalog.example.org',requests=[]
  const book=loadTs('bookSource',{'./legadoSelection':selection,'./legadoAddress':addresses,'./legadoRules':rules,'./chapterChoice':choice,'./abort':abort,'./sessionCache':session,'./shencouCover':{shencouCover},'./bookSourceSandbox':{evalBookSourceJs:()=>assert.fail('static text @all does not execute scripts')}},{fetch:async(path)=>{
    if(path==='/api/read/sign')return new Response('{"key":"fixture","ttl":600}',{headers:{'content-type':'application/json'}})
    const url=new URL(new URL(path,'https://blog.example.org').searchParams.get('u'));assert.equal(url.href,base+'/chapter');requests.push(url.pathname)
    return new Response(input,{headers:{'content-type':'text/html'}})
  }})
  const src={sourceId:181,bookSourceUrl:base,ruleContent:{content:'.body@all',replaceRegex:'##强调##<img src="https://media.example.org/forbidden-all.png">替换后文字'}}
  const body=await book.chapterContent(src,{name:'合成正文',url:base+'/chapter'})
  assert.equal(body,expected.replace('强调','替换后文字'))
  assert.deepEqual(requests,['/chapter'])
})
