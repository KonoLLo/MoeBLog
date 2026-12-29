import assert from 'node:assert/strict'
import test from 'node:test'
import { parseHTML } from 'linkedom'
import { loadModule } from './load-module.mjs'

const { renderPost } = await loadModule('@/features/blog/markdown.ts')

test('目录保留源码行号，区分同名标题，跳过空标题和代码示例', () => {
  const { html, outline } = renderPost([
    '# **起点**与 `Vue`', '', '## 小节', '##', '', '~~~md', '# 示例', '~~~', '', '### 小节', '#### 细节',
  ].join('\r\n'))
  assert.deepEqual(outline, [
    { id: 's0', level: 1, text: '起点与 Vue' },
    { id: 's2', level: 2, text: '小节' },
    { id: 's9', level: 3, text: '小节' },
  ])
  const { document } = parseHTML(html)
  for (const { id, text } of outline) assert.equal(document.getElementById(id).textContent, text)
  assert.equal(document.querySelector('h4').id, 's10')
})

test('正文内的章节链接留在本页，外链、图片和原始 HTML 沿用预期的渲染方式', () => {
  const { html } = renderPost('[本节](#s0) [引用](https://example.org) ![配图](/photo.png) <b>原文</b>')
  const { document } = parseHTML(html)
  const [fragment, external] = document.querySelectorAll('a')
  assert.equal(fragment.getAttribute('href'), '#s0')
  assert.equal(fragment.hasAttribute('target'), false)
  assert.equal(external.getAttribute('target'), '_blank')
  assert.equal(external.getAttribute('rel'), 'noopener noreferrer')
  assert.equal(document.querySelector('img').getAttribute('loading'), 'lazy')
  assert.equal(document.querySelector('b'), null)
  assert.ok(document.querySelector('p').textContent.includes('<b>原文</b>'))
})

test('围栏和缩进代码各有一个复制按钮，保留缩进、换行和特殊字符', () => {
  const sample = 'if (a < b && ok) {\n  send("内容")\n}'
  const { html } = renderPost('~~~ts example\n' + sample + '\n~~~\n\n    <code>示例</code>')
  const { document } = parseHTML(html)
  const blocks = document.querySelectorAll('.codeblock')
  assert.equal(blocks.length, 2)
  for (const block of blocks) assert.equal(block.querySelectorAll('button.cb-copy').length, 1)
  assert.equal(blocks[0].querySelector('.cb-lang').textContent, 'ts')
  assert.equal(blocks[0].querySelector('code').textContent, sample)
  assert.equal(blocks[1].querySelector('code').textContent, '<code>示例</code>')
})

test('阅读时间按中英文正文估算，排除代码块，短文最少显示一分钟', () => {
  assert.equal(renderPost('').minutes, 1)
  assert.equal(renderPost('文'.repeat(351)).minutes, 2)
  assert.equal(renderPost('read '.repeat(201)).minutes, 2)
  assert.equal(renderPost('read\n'.repeat(201)).minutes, 2)
  assert.equal(renderPost('文'.repeat(175) + ' read'.repeat(100) + '\n~~~\n' + 'code '.repeat(500) + '\n~~~').minutes, 1)
})
