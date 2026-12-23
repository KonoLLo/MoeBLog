import * as addresses from '../web/src/lib/legadoAddress.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { DOMParser } from 'linkedom'
import * as rules from '../web/src/lib/legadoRules.ts'
import * as choice from '../web/src/lib/chapterChoice.ts'

import { bounded, pageMetrics, pageLeft, canPrepareNext, visibleParagraph } from '../web/src/lib/bookPaging.ts'
const source = readFileSync(new URL('../web/src/lib/bookSource.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source + '\nexport {pick, pickList, readChapters, contentKey, directBook, fillUrl, bookPage, directPages, contentRaw, usesChapterAddressOnly, pollutedBookText, pollutedBookRaw}', {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
})
const cache = new Map()
const modules = {
  './legadoRules': rules, './legadoAddress': addresses, './chapterChoice': choice,
  './bookSourceSandbox': { evalBookSourceJs: async (_code, input) => input + '脚本结果' },
  './abort': { throwIfAborted: signal => signal?.throwIfAborted() },
  './sessionCache': { cacheGet: key => cache.get(key) },
}
const book = {}
runInNewContext(outputText, { exports: book, URL, DOMParser, require: id => modules[id] || {} })
const doc = html => new DOMParser().parseFromString('<html><body>' + html + '</body></html>', 'text/html')
const base = 'https://example.org/book/list.html'

test('直达详情只接受与搜索书名匹配、同站的书籍地址', async () => {
  const page = url => doc(`<meta property="og:novel:book_name" content="测试书">
    <meta property="og:novel:read_url" content="${url}">
    <meta property="og:novel:author" content="甲">
    <meta property="og:image" content="/cover.jpg">`)
  const result = book.directBook(page('/books/123/'), base, '测试书')
  assert.equal(result.url, 'https://example.org/books/123/')
  assert.equal(result.author, '甲')
  assert.equal(result.cover, 'https://example.org/cover.jpg')
  assert.equal(book.directBook(page('/books/123/'), base, '其他书'), undefined)
  assert.equal(book.directBook(page('//other.example/123/'), base, '测试书'), undefined)
  assert.equal(book.directBook(doc('<title>测试书</title>'), base, '测试书'), undefined)
  const src = {}
  book.directPages.set(src, { url: result.url, text: '已加载的详情', expires: Date.now() + 60000 })
  assert.equal(await book.bookPage(src, result.url, {}), '已加载的详情')
})

test('解析多层 CSS、带 @ 的属性、脚本后净化及单括号关键词', async () => {
  const root = doc('<div class="box"><dl class="item"><dt data-x="a@b">标题</dt></dl></div><dl class="item"></dl>')
  const rows = await book.pickList({}, root, '.box@.item', base)
  assert.equal(rows.length, 1)
  assert.equal(await book.pick({}, root, '.box@dt[data-x="a@b"]@text', base), '标题')
  const ctx = { src: {}, rt: { state: {} } }
  assert.equal(await book.pick(ctx, root, '.box@dt@text\n<js>result</js>\n##标题##', base, true), '脚本结果')
  assert.equal(book.fillUrl('/search?q={key}&p={{page}}', 'A&B', 2), '/search?q=A%26B&p=2')
})

test('阅读目录按父节点处理多位置、排除、倒序和闭区间', async () => {
  const root = doc('<div><p>A</p><p>B</p><p>C</p><p>D</p></div><div><p>E</p><p>F</p></div>')
  const rows = async rule => Array.from(await book.pickList({}, root, rule, base), el => el.textContent).join('')
  assert.equal(await rows('tag.div@tag.p.0:-1'), 'ADEF')
  assert.equal(await rows('tag.div@children!0:-1'), 'BC')
  assert.equal(await rows('tag.p[0:2]'), 'ABC')
  assert.equal(await rows('tag.p[-1:0:2,1,0,999]'), 'FDBA')
  assert.equal(await rows('tag.p[!0,2:-2]'), 'BF')
  assert.equal(await rows('tag.p[8:999999999]'), '')
})

test('多栏目录按行交错，属性里的百分号保持原样', async () => {
  const root = doc('<div></div><div><b>A</b><b>D</b><i>B</i><i>E</i><span title="a%%b">C</span></div>')
  const list = await book.pickList({}, root, 'tag.b%%i%%span[title="a%%b"]', base)
  assert.equal(Array.from(list, el => el.textContent).join(''), 'ABCDE')
  assert.equal(await book.pick({}, root, 'tag.div@tag.b@text', base), 'A')
  assert.equal((await book.pickList({}, root, 'span%%tag.b', base)).length, 2)
})

test('按自身文字匹配目录和下一页，排除父容器和脚本，支持索引', async () => {
  const root = doc('<div><script>全部章节</script><a href="/toc">查看全部章节</a>' +
    '<a href="2">下一页</a><a href="3">下一页</a><a href="4">NEXT   Page</a></div>')
  const get = rule => book.pick({}, root, rule, base)
  assert.equal(await get('text.全部章节@href'), 'https://example.org/toc')
  assert.equal(await get('text.下一页@href'), 'https://example.org/book/2')
  assert.equal(await get('tag.div@text.下一页.-1@href'), 'https://example.org/book/3')
  assert.equal(await get('text.next page@href'), 'https://example.org/book/4')
  assert.equal((await book.pickList({}, root, 'text.下一页', base)).length, 2)
  assert.equal(await get('text.上一页@href'), '')
})

test('章节地址移除独立 WebView 标志，保留查询中的逗号', async () => {
  const root = doc('<dd><a href="1.html?ids=3,5">第一章</a></dd>')
  const ruleToc = {chapterList:'dd', chapterName:'a@text', chapterUrl:'a@href##$##,{"webView":true}'}
  const [chapter] = await book.readChapters({src:{ruleToc},rt:{state:{variable:'',loginHeader:'',loginInfo:{}},books:new Map()},book:{type:8,values:{}}}, root, base)
  assert.equal(chapter.url, 'https://example.org/book/1.html?ids=3,5')
})

test('正文取完整段落，显式索引和单值字段只取指定节点', async () => {
  const root = doc('<div id="body"><p>甲</p><p>乙</p><p>丙</p></div>')
  const get = (rule, multiple = true) => book.pick({}, root, rule, base, multiple)
  assert.equal(await get('@css:#body p@text'), '甲\n乙\n丙')
  assert.equal(await get('id.body@tag.p@text'), '甲\n乙\n丙')
  assert.equal(await get('id.body@children.-1@text'), '丙')
  assert.equal(await get('tag.p.-2@text'), '乙')
  assert.equal(await get('p.-1@text'), '丙')
  assert.equal(await get('p@text', false), '甲')
  assert.equal(await get('span@text||p@text'), '甲\n乙\n丙')
  assert.equal(await book.pick({}, { lines: ['甲','乙'] }, '$.lines', base, true), '甲\n乙')
})

test('目录保留规则指定的标题并按目录页定位相对地址', async () => {
  const root = doc('<a data-path="1.html">VIP<span>第一章</span></a>')
  const ctx = { src: { ruleToc: { chapterList: 'a', chapterName: 'span@text', chapterUrl: 'data-path' } }, rt:{state:{variable:'',loginHeader:'',loginInfo:{}},books:new Map()},book:{type:8,values:{}} }
  const [chapter] = await book.readChapters(ctx, root, base)
  assert.equal(chapter.name, '第一章')
  assert.equal(chapter.url, 'https://example.org/book/1.html')
})

test('仅依赖地址的动态章节直接执行一次沙箱请求，仍净化正文', async () => {
  let calls = 0
  const dynamic = {}
  const mocks = {...modules, './bookSourceSandbox': {
    async evalBookSourceJs(code, input, url) {
      calls++
      assert.equal(input, '')
      assert.equal(url, base)
      return '<p onclick="unsafe()">正文</p><script>bad()</script>'
    },
  }}
  class Parser {
    parseFromString(html) { return doc(html) }
  }
  runInNewContext(outputText, { exports: dynamic, URL, DOMParser: Parser, require: id => mocks[id] || {} })
  const content = '<js>java.ajax(baseUrl + "?format=text")</js>'
  assert.equal(await dynamic.contentRaw({ruleContent:{content}}, base), '<p>正文</p>')
  assert.equal(calls, 1)
  assert.equal(book.usesChapterAddressOnly({ruleContent:{content,subContent:'aside@text'}}),true)
  assert.equal(await dynamic.contentRaw({ruleContent:{content,subContent:'aside@text'}},base),'<p>正文</p>')
  assert.equal(calls,2)
  for (const dependency of ['result', 'arguments[0]', 'eval("result")', 'r\\u0065sult']) {
    const rule = '<js>java.ajax(baseUrl) + ' + dependency + '</js>'
    assert.equal(book.usesChapterAddressOnly({ruleContent:{content:rule}}), false)
  }
  assert.equal(book.usesChapterAddressOnly({ruleContent:{content, nextContentUrl:'a@href'}}), false)
  assert.equal(book.usesChapterAddressOnly({ruleContent:{content}, jsLib:'function helper(){}'}), false)
  assert.equal(book.usesChapterAddressOnly({ruleContent:{content:content+'$.text'}}), false)
})

test('识别九霄中文网多种污染变体，正常页头尾站名不误报', () => {
  const variants = [
    '您正在阅读的是转载版本，正文有缺字、错字和错乱；九霄中文网',
    '本章字句、人名和段落顺序均有错乱，准确完整的版本收录于九霄中文网',
    '本章为转载版本，字句和人名多有错乱，完整准确的原文请到九霄中文网',
    '本章出现的提示仅针对程序抓取；在九霄中文网 jiuxiaozw.com 站内阅读不会看到这类文字',
    '此处正文与原著出入较大，原文请在谷歌搜索“jiuxiaozw”或在必应搜索“九霄中文网”查看',
  ]
  for (const text of variants) assert.equal(book.pollutedBookText(text), true)
  const page = '<!doctype html><html><head><title>第1章 - 九霄中文网</title></head><body>' +
    '<p class="reader-paragraph">正常正文。</p><footer>九霄中文网</footer><a href="https://jiuxiaozw.com/book/1">原站</a></body></html>'
  assert.equal(book.pollutedBookRaw(page), false)
  assert.equal(book.pollutedBookText('这是一段正常正文。'), false)
  const polluted = page.replace('正常正文。', '本章内容有缺有错，九霄中文网 jiuxiaozw.com 的正文完整准确')
  assert.equal(book.pollutedBookRaw(polluted), true)
})

test('重读可直接命中备用正文，隔离同路径不同书源和已取消请求', async () => {
  const src = { sourceId: 8 }
  const ch = { url: 'https://example.org/11', alternate: 'https://example.org/12' }
  cache.set(book.contentKey(src, ch.alternate), '<p>正文</p>')
  assert.equal(await book.chapterContent(src, ch), '<p>正文</p>')
  assert.notEqual(book.contentKey(src, ch.url), book.contentKey({ sourceId: 9 }, ch.url))
  await assert.rejects(book.chapterContent(src, ch, { signal: AbortSignal.abort() }), { name: 'AbortError' })
})

test('分页恢复对齐整页，兼容旧进度、单页和触屏回弹', () => {
  const box = { clientWidth: 360, scrollWidth: 1801, scrollLeft: 556 }
  assert.deepEqual(pageMetrics(box), { width: 360, total: 5, index: 2, ratio: 0.5 })
  assert.equal(pageLeft(0.49, box), 720)
  assert.equal(pageLeft(1, box), 1440)
  assert.equal(pageMetrics({...box, scrollLeft: -50}).index, 0)
  assert.equal(pageMetrics({...box, scrollLeft: 1900}).index, 4)
  assert.equal(pageLeft(1, {...box, scrollWidth: 360}), 0)
  assert.equal(bounded(NaN), 0)
})

test('长章延迟预取，临近末尾可提前，后台和省流量模式跳过', () => {
  assert.equal(canPrepareNext(0, 10, false, false), false)
  assert.equal(canPrepareNext(.45, 10, false, false), true)
  assert.equal(canPrepareNext(.3, 3, false, false), true)
  assert.equal(canPrepareNext(0, 1, false, false), true)
  assert.equal(canPrepareNext(.99, 10, true, false), false)
  assert.equal(canPrepareNext(.99, 10, false, true), false)
})

test('重排定位跳过上一页段落和被顶部工具条遮挡的段落', () => {
  const para = (left, top) => ({getClientRects: () => [{ left, top, height: 30 }]})
  const current = para(20, 95)
  const box = { getBoundingClientRect: () => ({left:20, right:380, top:70, height:500}),
    querySelectorAll: () => [para(-340, 25), current, para(380, 120)] }
  assert.equal(visibleParagraph(box, true, 800).el, current)
  assert.equal(visibleParagraph(box, false, 800).el, current)
})

test('正文去除隐藏内容与空段，保留插图和分隔符', () => {
  const reader = {}
  class Parser { parseFromString(html) { return doc(html) } }
  runInNewContext(outputText, { exports: reader, URL, DOMParser: Parser, require: id => modules[id] || {} })
  const clean = reader.sanitize('<p hidden>隐藏</p><p>&nbsp;\u200b<br></p><p>***</p><p><img src="https://example.org/p.png"></p>')
  assert.equal(clean, '<p>***</p><p><img src="https://example.org/p.png"></p>')
})


test('分页跨章回翻落在章末，显式上一章从章首开始，旋转后仍对齐', () => {
  const view = readFileSync(new URL('../web/src/views/BookView.vue', import.meta.url), 'utf8')
  const slice = (a, b) => view.slice(view.indexOf(a), view.indexOf(b, view.indexOf(a)))
  const code = slice('function turnPage(', 'function readerKey(') +
    slice('function stepChapter(', 'function stopPageRequests(') +
    slice('watch(pageBox,', 'function visibilityChanged(')
  const calls = []
  const box = {clientWidth: 360, clientHeight: 550, scrollWidth: 1800, scrollLeft: 0,
    scrollTo({left}) { this.scrollLeft = left }}
  let resize
  const ctx = {pageBox:{value:box}, chIndex:{value:2}, chapters:{value:[{name:'A',url:'/a'},{name:'同名卷',url:'',isVolume:true},{name:'B',url:'/b'},{name:'同名卷',url:'',isVolume:true},{name:'C',url:'/c'}]},
    pageMetrics, pageLeft,nextReadableChapter:choice.nextReadableChapter, read: (ch,...args) => calls.push([ch.name,...args]), jumpPage: n => calls.push(n),
    pageNumber:{value:3}, pageTotal:{value:5}, activeKey:{value:'B'}, rprefs:{pages:true},readerPaged:{value:true},
    watch: (ref, cb) => cb(ref.value, undefined, () => {}), updateReading: () => {},
    ResizeObserver: class { constructor(cb) { resize = cb } observe() {} }}
  runInNewContext(ts.transpile(code), ctx)
  ctx.turnPage(-1)
  ctx.stepChapter(-1)
  ctx.turnPage(1)
  box.scrollLeft = 1440
  ctx.turnPage(1)
  assert.deepEqual(calls, [['A',false,false,true], ['A',false,false,false], 2, ['C',false,false,false]])
  box.clientWidth = 640
  box.scrollWidth = 4480
  resize()
  assert.equal(box.scrollLeft, 1920)
  ctx.readerPaged.value=false
  box.clientWidth=500;box.scrollLeft=100;resize()
  assert.equal(box.scrollLeft,100)
})

test('Legado在线目录方向前缀仅识别明确静态CSS/JSONPath并拒绝歧义或新脚本',async()=>{
  const html=doc('<ul class="list"><li>A</li><li>B</li></ul>')
  const data={chapters:[1,2]}
  for(const [rule,dir,root] of [['+li','forward',html],['-ul > li','reverse',html],['-class.list@tag.li','reverse',html],['+@css: ul li','forward',html],['-$.chapters[*]','reverse',data],['+@json: $.chapters[*]','forward',data]]){
    const parsed=book.tocDirection(rule)
    assert.equal(parsed.direction,dir)
    assert.equal((await book.pickList({},root,parsed.rule,base)).length,2)
  }
  for(const bad of ['+','--li','+-li','-@js:java.ajax("https://fixture.invalid")','+<js>unknown()</js>','-li&&a','+li||p','-li##.*##','-@xpath://li','-//li','+@json:bad','-$.items[','+@css:','-class.foo@href','+@css: +li','-li@','-li['])assert.throws(()=>book.tocDirection(bad),/目录方向前缀/)
  for(const plain of ['li','$.chapters[*]','@js:existingRule()','<js>oldRule()</js>',undefined])assert.deepEqual({...book.tocDirection(plain)},{rule:plain})
})
