import test from 'node:test'
import assert from 'node:assert/strict'
import { render, toc } from '../web/src/lib/markdown.ts'

test('前台 Markdown 表格渲染为真正的 table，与编辑器预览一致', () => {
  const html = render(
    '## 1.2 功能介绍\n\nMoeBLog 目前包含以下主要功能。\n\n' +
      '| 功能 | 说明 |\n| --- | --- |\n' +
      '| 博客系统 | Markdown 写作、分类、标签、搜索、评论、RSS |\n' +
      '| 音乐系统 | 音乐播放、LRC 歌词、歌单 |\n\n' +
      '注意：部分功能依赖外部服务或用户自行导入的数据源。',
  )
  assert.match(html, /<table>[\s\S]*<thead>[\s\S]*<th>功能<\/th>[\s\S]*<th>说明<\/th>/)
  assert.match(html, /<tbody>[\s\S]*<tr>[\s\S]*<td>博客系统<\/td>[\s\S]*<td>Markdown 写作、分类、标签、搜索、评论、RSS<\/td>/)
  assert.doesNotMatch(html, /\|\s*功能\s*\|\s*说明\s*\|/)
  assert.match(html, /<h2 id="s0">1\.2 功能介绍<\/h2>/)
})

test('段落内单换行保留为 br，与后台编辑器 breaks 行为一致', () => {
  const html = render('第一行\n第二行\n\n新段落')
  assert.match(html, /<p>第一行<br>\n第二行<\/p>/)
  assert.match(html, /<p>新段落<\/p>/)
})

test('原始 HTML 被转义、危险链接被拦截，安全链接新窗口打开', () => {
  const html = render('<script>alert(1)</script>\n\n[bad](javascript:alert(1)) [ok](https://example.com/a)\n\n![图](https://example.com/a.png)')
  assert.doesNotMatch(html, /<script/)
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.doesNotMatch(html, /href="javascript:/)
  assert.match(html, /<a href="https:\/\/example\.com\/a" target="_blank" rel="noopener noreferrer">ok<\/a>/)
  assert.match(html, /<img src="https:\/\/example\.com\/a\.png" alt="图" loading="lazy">/)
})

test('代码块保留语言标记并转义内容，目录锚点与标题 id 对齐', () => {
  const src = '# 标题\n\n```bash\necho "<hi>"\n```\n\n## 小节\n\n```md\n# 不是标题\n```\n\n### 三级\n\n#### 不进目录'
  const html = render(src)
  assert.match(html, /<pre><code class="language-bash" data-lang="bash">echo &quot;&lt;hi&gt;&quot;<\/code><\/pre>/)
  assert.match(html, /id="s0">标题/)
  assert.match(html, /id="s6">小节/)
  const items = toc(src)
  assert.deepEqual(items.map((x) => [x.level, x.text, x.id]), [
    [1, '标题', 's0'],
    [2, '小节', 's6'],
    [3, '三级', 's12'],
  ])
  for (const item of items) assert.ok(html.includes(`id="${item.id}"`))
})
