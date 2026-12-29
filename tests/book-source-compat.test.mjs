import assert from 'node:assert/strict'
import test from 'node:test'
import './fixtures/book-dom.mjs'
import { loadModule } from './load-module.mjs'

const { search, explore, parseExploreUrl, toc, content, gbkFormBody } = await loadModule('./tests/fixtures/source-compat.ts')
const bookSourceUrl = 'https://books.example/'

function requests(t, reply) {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === '/api/read/sign') return Response.json({ key:'local', ttl:3600 })
    assert.ok(url.startsWith('/proxy/fetch?'))
    const target = new URL(new URL(url, 'https://local.example').searchParams.get('u'))
    assert.equal(target.origin + '/', bookSourceUrl)
    calls.push([target.pathname + target.search, init.method, init.body])
    return new Response(reply(target))
  })
  return calls
}

test('旧搜索表单按声明编码，保留分页、已有转义及 UTF-8 默认值', async t => {
  const calls = requests(t, () => '[{"title":"样书","id":"32"}]')
  const ruleSearch = { bookList:'$', name:'$.title', bookUrl:'/book/{{$.id}}' }
  const base = { method:'POST', body:'q={{key}}&page={{page}}&lang=中文' }
  for (const [index, charset] of ['GBK','gb2312',undefined].entries()) {
    const searchUrl = '/find,' + JSON.stringify({ ...base, charset })
    const rows = await search({ sourceId:index+1, bookSourceUrl, searchUrl, ruleSearch }, '中文&+', 2)
    assert.equal(rows[0].url, bookSourceUrl+'book/32')
  }
  assert.deepEqual(calls, [
    ['/find','POST','q=%D6%D0%CE%C4%26%2B&page=2&lang=%D6%D0%CE%C4'],
    ['/find','POST','q=%D6%D0%CE%C4%26%2B&page=2&lang=%D6%D0%CE%C4'],
    ['/find','POST','q=%E4%B8%AD%E6%96%87%26%2B&page=2&lang=中文'],
  ])
  assert.equal(gbkFormBody('s=中文&+&x=%20&submit', '中文&+', 1, true),'s=%D6%D0%CE%C4%26%2B&x=%20&submit')
  assert.throws(() => gbkFormBody('q={{key}}','📖',1,false), /GBK/)
})

test('静态分类保留分页和锚点属性，目录行可重复选择自身并保留章节标识', async t => {
  const calls = requests(t, target => target.pathname === '/sort'
    ? '<a class="card" href="/novel"><h2>样书</h2></a>'
    : '<div class="grid"><a href="/ch1">第1章</a><a href="/ch2" class="vip">第2章</a><a href="#top">顶部</a><a href="https://outside.example/ch">其他</a></div>')
  const src = {
    sourceId:4, bookSourceUrl, exploreUrl:'[{"title":"榜单","url":""},{"name":"新书","url":"/sort?page={{page}}"},]',
    ruleExplore:{ bookList:'@css:a.card', name:'h2@text', bookUrl:'href' },
    ruleToc:{ chapterList:'.grid a', chapterName:'a@text##章##回', chapterUrl:'a@href', isVip:'@class##vip##true' },
  }
  const categories = await parseExploreUrl(src)
  assert.deepEqual(categories, [{ name:'新书', url:'/sort?page={{page}}' }])
  const rows = await explore(src, categories[0].url, 3)
  const list = await toc(src, rows[0].url)
  assert.deepEqual(list.map(ch => [ch.name,ch.url,ch.isVip]), [
    ['第1回',bookSourceUrl+'ch1',false], ['第2回',bookSourceUrl+'ch2',true],
  ])
  assert.deepEqual(calls.map(c => c[0]), ['/sort?page=3','/novel'])
})

test('纯文字正文保留换行和字面标签，分页停在下一章前', async t => {
  const calls = requests(t, target => target.pathname === '/p1'
    ? '<p class="para">第一行<br>第二行<span hidden>隐藏</span>&lt;img src="x"&gt;</p><a href="/p2">下一页</a>'
    : '<p class="para">第三行<script>ignored()</script></p><a href="/p3">下一章</a>')
  const src = { sourceId:5, bookSourceUrl, ruleContent:{ content:'@css:.para@text', nextContentUrl:'text.下一@href' } }
  const html = await content(src,bookSourceUrl+'p1',{nextChapterUrls:[bookSourceUrl+'p3']})
  assert.match(html, /<p>第一行<\/p><p>第二行&lt;img src="x"&gt;<\/p><p>第三行<\/p>/)
  assert.deepEqual(calls.map(c => c[0]), ['/p1','/p2'])
})
