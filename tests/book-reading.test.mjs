import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { DOMParser } from 'linkedom'
import * as rules from '../web/src/lib/legadoRules.ts'
import * as choice from '../web/src/lib/chapterChoice.ts'

const source = readFileSync(new URL('../web/src/lib/bookSource.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source + '\nexport {pick, readChapters, contentKey}', {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
})
const cache = new Map()
const modules = {
  './legadoRules': rules, './chapterChoice': choice,
  './abort': { throwIfAborted: signal => signal?.throwIfAborted() },
  './sessionCache': { cacheGet: key => cache.get(key) },
}
const book = {}
runInNewContext(outputText, { exports: book, URL, require: id => modules[id] || {} })
const doc = html => new DOMParser().parseFromString('<html><body>' + html + '</body></html>', 'text/html')
const base = 'https://example.org/book/list.html'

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
  const ctx = { src: { ruleToc: { chapterList: 'a', chapterName: 'span@text', chapterUrl: 'data-path' } } }
  const [chapter] = await book.readChapters(ctx, root, base)
  assert.equal(chapter.name, '第一章')
  assert.equal(chapter.url, 'https://example.org/book/1.html')
})

test('重读可直接命中备用正文，隔离同路径不同书源和已取消请求', async () => {
  const src = { sourceId: 8 }
  const ch = { url: 'https://example.org/11', alternate: 'https://example.org/12' }
  cache.set(book.contentKey(src, ch.alternate), '<p>正文</p>')
  assert.equal(await book.chapterContent(src, ch), '<p>正文</p>')
  assert.notEqual(book.contentKey(src, ch.url), book.contentKey({ sourceId: 9 }, ch.url))
  await assert.rejects(book.chapterContent(src, ch, { signal: AbortSignal.abort() }), { name: 'AbortError' })
})
