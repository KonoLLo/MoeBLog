import assert from 'node:assert/strict'
import test from 'node:test'
import './fixtures/book-dom.mjs'
import { loadModule } from './load-module.mjs'

const { bookAbilities, bookRows, diagnoseBook, newReport, rememberCheck, requestLimit, canSearchBook, chooseSearchSources, loadEdition } =
  await loadModule('./tests/fixtures/source-checks.ts')

const rule = {
  bookSourceUrl: 'https://fixture.example/',
  searchUrl: '/search?q={{key}}',
  ruleSearch: { bookList: '$.rows', name: '$.name', bookUrl: '$.url' },
  ruleBookInfo: { name: '$.name' },
  ruleToc: { chapterList: '$.chapters', chapterName: '$.name', chapterUrl: '$.url', isVip: '$.vip' },
  ruleContent: { content: '$.text' },
}
const target = { id: 11, name: '书源', enabled: 1, is_special: 0 }
const newBook = () => newReport(target, bookRows())

function setup(t, source = {}, proxyStatus = 200) {
  const requests = []
  const data = {
    '/search': { rows: [{ name: '书名', url: '/book' }] },
    '/book': { name: '书名', chapters: [{ name: '收费章', url: '/vip', vip: 1 }, { name: '试读', url: '/chapter', vip: 0 }] },
    '/chapter': { text: '第一段内容。\n第二段内容。' },
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === '/api/read/admin/sources/11') {
      requests.push('规则')
      return Response.json({ source: { ...target, rule_json: JSON.stringify(rule), ...source } })
    }
    if (url === '/api/read/sign') {
      requests.push('签名')
      return Response.json({ key: 'demo', ttl: 3600 })
    }
    const path = new URL(new URL(url, 'https://local.example').searchParams.get('u')).pathname
    requests.push(path)
    assert.equal(new Headers(init.headers).get('x-moe-nocache'), '1')
    return Response.json(data[path], { status: proxyStatus })
  })
  return requests
}
async function check(limit) {
  const report = newBook()
  await diagnoseBook(report, '测试词', new AbortController().signal, limit)
  return report
}

test('搜索跳过仅浏览、未适配、已停用和特殊源，保留发现规则的搜索回退及单源选择', () => {
  const sources = [{}, { searchUrl: '@webjs:missing' }, rule, { ruleExplore: { url: '/q/{{key}}' } }, rule, rule]
    .map((row, id) => ({ ...row, id }))
  const levels = new Map([[0, false], [1, false], [2, false], [3, false], [4, true]])
  const selected = id => chooseSearchSources(sources.filter(canSearchBook), s => s.id, levels, id).map(s => s.id)
  assert.deepEqual(selected(0), [2, 3])
  assert.deepEqual(selected(3), [3])
  assert.deepEqual(selected(4), [2, 3])
  assert.equal(bookAbilities(rule, true)[0].state, '仅浏览')
  assert.equal(bookAbilities(sources[1], false)[0].state, '未适配')
  assert.equal(bookAbilities(sources[0], false)[0].state, '未声明')
})

test('查看能力和已停用源均只读取配置，检查中的分级以服务器返回为准', async t => {
  const calls = setup(t, { enabled: 0, is_special: 1 })
  const report = await check(requestLimit(1, false))
  assert.equal(report.abilities[0].state, '仅浏览')
  assert.match(report.notice, /已停用/)
  assert.deepEqual(calls, ['规则'])
})

test('检查能力、批量上限和单次诊断上限独立，达到上限后停止', async t => {
  const calls = setup(t)
  assert.equal(requestLimit(1, false), 40)
  assert.equal(requestLimit(5, false), 10)
  const initial = await check(requestLimit(1, true))
  assert.deepEqual(calls, ['规则'])
  assert.equal(initial.abilities[0].state, '已适配')
  const report = await check(1)
  assert.deepEqual(calls, ['规则', '规则', '签名'])
  assert.equal(report.rows.find(row => row.key === 'search').text, '达到请求上限')
  assert.equal(report.rows.at(-1).status, 'skip')
})

test('小说诊断按真实阅读链路检查，跳过收费章节，再次运行不复用旧结果', async t => {
  const calls = setup(t)
  for (let i = 0; i < 2; i++) {
    const report = await check(10)
    assert.deepEqual(report.rows.filter(r => r.status === 'fail').map(r => [r.key, r.text]), [])
    assert.equal(report.rows.at(-1).status, 'pass')
    assert.deepEqual(calls.splice(0), ['规则', '签名', '/search', '签名', '/book', '签名', '/book', '签名', '/chapter'])
    const previous = rememberCheck('book', report)
    assert.equal(!!previous, !!i)
    if (previous) {
      assert.equal(previous.revision, report.revision)
      assert.deepEqual(Object.keys(previous.rows.search), ['status', 'elapsed'])
      assert.doesNotMatch(JSON.stringify(previous), /fixture|测试词|书名|规则|试读/)
    }
  }
})

test('换源时详情与目录同页只请求一次，独立目录使用详情解析的实际地址', async t => {
  const paths = []
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/api/read/sign') return Response.json({key:'demo',ttl:600})
    const path = new URL(new URL(url, 'https://local.example').searchParams.get('u')).pathname
    paths.push(path)
    return Response.json({ name:'作品', toc:'/toc', chapters:[{name:'试读',url:'/chapter'}] })
  })
  const signal = new AbortController().signal
  const first = await loadEdition({...rule,sourceId:75},rule.bookSourceUrl+'same',signal)
  assert.equal(first.list[0].name,'试读')
  assert.deepEqual(paths,['/same'])
  const second = await loadEdition({...rule,sourceId:76,ruleBookInfo:{name:'$.name',tocUrl:'$.toc'}},rule.bookSourceUrl+'different',signal)
  assert.equal(second.info.name,'作品')
  assert.deepEqual(paths,['/same','/different','/toc'])
})

test('小说诊断遇到限流停止该源，不继续请求搜索或详情', async t => {
  const calls = setup(t, {rule_json:JSON.stringify({...rule, exploreUrl:'最新::/search', ruleExplore:rule.ruleSearch})}, 429)
  const report = await check(40)
  assert.equal(report.rows.find(r => r.key === 'explore').text, '请求受限')
  assert.equal(report.rows.find(r => r.key === 'search').status, 'skip')
  assert.deepEqual(calls, ['规则','签名','/search'])
})

test('无效规则仅显示固定错误，取消的检查不发出请求', async t => {
  const calls = setup(t, { rule_json: 'invalid-body' })
  const report = await check(10)
  assert.equal(report.rows[0].text, '规则读取失败')
  assert.doesNotMatch(JSON.stringify(report), /invalid-body/)
  await diagnoseBook(newBook(), '词', AbortSignal.abort(), 10)
  assert.deepEqual(calls, ['规则'])
})
