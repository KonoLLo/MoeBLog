import test from 'node:test'
import assert from 'node:assert/strict'
import {parseLocalTxt,localTxtHtml,TXT_MAX_BYTES} from '../web/src/lib/localTxt.ts'
const utf8=s=>new TextEncoder().encode(s)
test('自有TXT固定章节标题、字面HTML、编码与有界分段',()=>{
  const book=parseLocalTxt('原创.txt',utf8('第一章 开头\r\n你好\n<script>danger()</script>\n<img src="https://example.invalid/image">\n第二章 结尾\n结束'))
  assert.equal(book.title,'原创');assert.equal(book.chapters.length,2)
  const html=localTxtHtml(book.chapters[0])
  assert.match(html,/&lt;script&gt;danger\(\)&lt;\/script&gt;/)
  assert.doesNotMatch(html,/<script|<img|href=/)
  const bomLE=Buffer.concat([Buffer.from([0xff,0xfe]),Buffer.from('第一章 字符\n中文','utf16le')])
  assert.equal(parseLocalTxt('bom.txt',bomLE).chapters[0].paragraphs.at(-1),'中文')
  const bomBE=Buffer.concat([Buffer.from([0xfe,0xff]),Buffer.from('正文','utf16le').swap16()])
  assert.equal(parseLocalTxt('bombe.txt',bomBE).chapters[0].paragraphs[0],'正文')
  assert.equal(parseLocalTxt('gb.txt',new Uint8Array([0xd6,0xd0,0xce,0xc4]),'gb18030').chapters[0].paragraphs[0],'中文')
  assert.throws(()=>parseLocalTxt('gb.txt',new Uint8Array([0xd6,0xd0,0xce,0xc4])),/解码/)
  const long='😀'.repeat(30000)
  const sections=parseLocalTxt('long.txt',utf8(long)).chapters
  assert.ok(sections.length>1)
  assert.equal(sections.flatMap(c=>c.paragraphs).join(''),long)
  assert.ok(sections.every(c=>c.paragraphs.length<=256&&c.paragraphs.join('').length<=16384))
})
test('本地TXT拒不支持格式、空/二进制/无效编码、大小与章节数量超限',()=>{
  for(const [name,bytes] of [
    ['x.epub',utf8('text')],['x.txt',new Uint8Array()],['x.txt',new Uint8Array(TXT_MAX_BYTES+1)],
    ['x.txt',utf8('a\u0000b')],['x.txt',utf8('  \n ')],['x.txt',new Uint8Array([0xff,0xfe,0x61])],
    ['x.txt',utf8(Array.from({length:2049},(_,i)=>'第'+(i+1)+'章 标题\n正文').join('\n'))]
  ])assert.throws(()=>parseLocalTxt(name,bytes))
})

test('独立静态TXT发布物与锁定构建、HTTP hash CSP精确一致',async()=>{
  const {generateLocalTxt}=await import('../scripts/build-local-txt.mjs')
  const {readFile}=await import('node:fs/promises')
  const {html,block,policy}=await generateLocalTxt()
  assert.equal(await readFile(new URL('../public/local-txt.html',import.meta.url),'utf8'),html)
  assert.ok((await readFile(new URL('../public/_headers',import.meta.url),'utf8')).includes(block))
  assert.match(policy,/sandbox allow-scripts;/)
  assert.doesNotMatch(policy,/allow-same-origin|unsafe-inline|unsafe-eval/)
  assert.match(policy,/connect-src 'none'/)
  assert.match(html,/<input id="file"[^>]+disabled>/)
})
