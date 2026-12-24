const assert = require('node:assert/strict')
const { test, before, beforeEach, after } = require('node:test')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { DOMParser } = require('linkedom')
const dir = mkdtempSync(join(tmpdir(), 'moe-book-pipeline-'))
// linkedom treats fragments differently from browser DOMParser; normalize
// synthetic fragments to an HTML document. No remote resource is loaded.
globalThis.DOMParser = class {
  parseFromString(input, mime) {
    return new DOMParser().parseFromString(/<html(?:\s|>)/i.test(input)
      ? input : '<html><head></head><body>'+input+'</body></html>', mime)
  }
}
const originalFetch = globalThis.fetch
const routes = new Map()
const calls = []
const origin = 'https://fixture.invalid'
let unexpected = 0
// All responses are in-memory synthetic material. Never contact any server.
globalThis.fetch = async (input, init) => {
  if (init?.signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
  const address = new URL(String(input), 'https://local.invalid')
  if (address.origin === 'https://local.invalid' && address.pathname === '/api/read/sign')
    return Response.json({ key: 'in-memory-fixture', ttl: 3600 })
  if (address.origin === 'https://local.invalid' && address.pathname === '/proxy/fetch') {
    const url = address.searchParams.get('u')
    const entry = routes.get(url)
    if (entry) { calls.push(url); return entry() }
  }
  unexpected++
  throw Error('Unexpected request in network-disabled fixture')
}
const bundle = join(dir,'fixture.cjs')
require('esbuild').buildSync({
  stdin:{contents: "export * from './web/src/lib/bookSource'; export { cacheClear } from './web/src/lib/sessionCache'; export * from './src/lib/bookImport'; export * from './web/src/lib/bookLoadStatus'; export * from './web/src/lib/bookDiagnostics'; export {measure} from './web/src/lib/mediaRuntime'; export {bookQueryAll} from './web/src/lib/bookCssText'; export {chapterTitleText} from './web/src/lib/legadoSelection'; export {resolveStaticOrdinaryRawAttribute} from './web/src/lib/sigmaStaticResolver';",resolveDir:join(__dirname,'..'),loader:'ts'},
  bundle:true,platform:'node',format:'cjs',outfile:bundle,alias:{'@':join(__dirname,'../web/src')},logLevel:'silent',
})
const book = require(bundle)
const respond = (path, payload, status=200) => routes.set(origin+path,() => typeof payload==='string'
  ? new Response(payload,{status,headers:{'content-type':'text/html; charset=utf-8'}})
  : new Response(JSON.stringify(payload),{status,headers:{'content-type':'application/json; charset=utf-8'}}))
const source = (overrides={}) => ({
  bookSourceUrl:origin, bookSourceName:'本地合成书源',
  exploreUrl:'新书::/category?page={{page}}\n推荐::/ranking',
  ruleExplore:{bookList:'@css:.card',name:'.name@text',author:'.author@text',bookUrl:'a@href'},
  searchUrl:'/search?q={{key}}&page={{page}}',
  ruleSearch:{bookList:'@css:.card',name:'.name@text',author:'.author@text',bookUrl:'a@href'},
  ruleBookInfo:{name:'h1@text',author:'.author@text',intro:'.intro@text',tocUrl:'a.toc@href'},
  ruleToc:{chapterList:'.chapter',chapterName:'@text',chapterUrl:'href',nextTocUrl:'a.next@href'},
  ruleContent:{content:'.content@html',nextContentUrl:'a.next@href'},
  ...overrides
})
beforeEach(()=>{routes.clear();calls.length=0;book.cacheClear()})
after(()=>{globalThis.fetch=originalFetch;rmSync(dir,{recursive:true,force:true});assert.equal(unexpected,0)})
const fixtureCard=(name='样例小说',author='样例作者',url='/book')=>'<div class="card"><a href="'+url+'"><span class="name">'+name+'</span></a><span class="author">'+author+'</span></div>'
test('parse ordinary static category formats with ordering and valid entries', async()=>{
  assert.deepEqual(await book.parseExploreUrl(source()),[{name:'新书',url:'/category?page={{page}}'},{name:'推荐',url:'/ranking'}])
  assert.deepEqual(await book.parseExploreUrl(source({exploreUrl:JSON.stringify([{title:'新书',url:'/new'},{name:'推荐',url:'/top'},{title:'无地址'}])})),[{name:'新书',url:'/new'},{name:'推荐',url:'/top'}])
})
test('HTML fixture follows category, search, book info, directory and chapter body',async()=>{
  const s=book.validateBookImport(source()).value.rule
  respond('/category?page=1',fixtureCard())
  respond('/search?q='+encodeURIComponent('样例')+'&page=1',fixtureCard())
  respond('/book','<h1>样例小说</h1><div class="author">样例作者</div><div class="intro">原创测试简介</div><a class="toc" href="/toc">目录</a>')
  respond('/toc','<a class="chapter" href="/c1">第1章</a><a class="next" href="/toc2">下一页</a>')
  respond('/toc2','<a class="chapter" href="/c2">第2章</a>')
  respond('/c1','<div class="content"><p>合成第一段文本。</p></div><a class="next" href="/c1p2">下一页</a>')
  respond('/c1p2','<div class="content"><p>合成第二段文本。</p></div><a class="next" href="/c2">下一章</a>')
  const cat=(await book.parseExploreUrl(s))[0]
  const discovered=await book.explore(s,cat.url,1)
  assert.equal(discovered[0].name,'样例小说')
  assert.equal(discovered[0].url,origin+'/book')
  const searched=await book.search(s,'样例',1)
  assert.deepEqual(searched,discovered)
  const detail=await book.bookInfo(s,searched[0].url)
  assert.equal(detail.name,'样例小说'); assert.equal(detail.intro,'原创测试简介');assert.equal(detail.tocUrl,origin+'/toc')
  const toc=await book.toc(s,searched[0].url,detail.tocUrl)
  assert.deepEqual(toc.map(x=>x.name),['第1章','第2章'])
  const html=await book.chapterContent(s,toc[0],{nextChapterUrls:[toc[1].url]})
  assert.match(html,/合成第一段文本/);assert.match(html,/合成第二段文本/)
  assert.ok(!calls.includes(origin+'/c2'),'never read following chapter as this one')
})
test('JSON fixture follows search, category, details, chapter list and text',async()=>{
  const list={items:[{name:'合成书',author:'合成作者',link:'/jbook'}]}
  const rule={bookList:'$.items',name:'$.name',author:'$.author',bookUrl:'$.link'}
  const s=source({ruleExplore:rule,ruleSearch:rule,ruleBookInfo:{name:'$.name',author:'$.author',intro:'$.intro',tocUrl:'$.toc'},ruleToc:{chapterList:'$.chapters',chapterName:'$.name',chapterUrl:'$.link'},ruleContent:{content:'$.body'}})
  respond('/category?page=1',list)
  respond('/search?q=x&page=1',list)
  respond('/jbook',{name:'合成书',author:'合成作者',intro:'合成简介',toc:'/jtoc'})
  respond('/jtoc',{chapters:[{name:'第一章',link:'/jc1'}]})
  respond('/jc1',{body:'本地生成的测试段落。'})
  const c=await book.explore(s,'/category?page={{page}}')
  const r=await book.search(s,'x')
  assert.equal(c[0].name,'合成书');assert.deepEqual(r,c)
  const d=await book.bookInfo(s,r[0].url)
  assert.equal(d.tocUrl,origin+'/jtoc')
  const t=await book.toc(s,r[0].url,d.tocUrl)
  assert.equal(t[0].name,'第一章')
  assert.match(await book.chapterContent(s,t[0]),/本地生成的测试段落/)
})
test('empty classification result can be loaded normally without fabricating rows',async()=>{
  respond('/category?page=1','<p>无结果</p>')
  assert.deepEqual(await book.explore(source(),'/category?page={{page}}'),[])
})
test('import validates ordinary shape, preserves flags and reports missing rules',()=>{
  const s=source({enabled:false,enabledExplore:false})
  const result=book.validateBookImport(s)
  assert.equal(result.value.enabled,false);assert.deepEqual(result.value.rule,s)
  assert.deepEqual(book.bookImportRows([s]),[s])
  assert.deepEqual(book.bookImportRows({sources:[s]}),[s])
  assert.deepEqual(book.bookImportRows(s),[s])
  assert.ok(book.validateBookImport(null).reason)
  assert.ok(book.validateBookImport({bookSourceName:'a',bookSourceUrl:12}).reason)
  assert.ok(book.validateBookImport({...s,ruleContent:[{}]}).reason)
  const empty=book.validateBookImport({...s,ruleExplore:[],ruleSearch:[]})
  assert.equal(empty.value.rule.ruleExplore,null);assert.equal(empty.value.rule.ruleSearch,null)
  assert.equal(empty.value.warnings.filter(w=>w.includes('空数组')).length,2)
  assert.ok(book.validateBookImport({...s,bookSourceType:1}).reason)
  assert.ok(book.validateBookImport({bookSourceName:'仅导入',bookSourceUrl:origin}).value.warnings.length)
})
test('classification respects discovery disabled and rejects malformed rows without fetching',async()=>{
  assert.deepEqual(await book.parseExploreUrl(source({enabledExplore:false})),[])
  assert.deepEqual(await book.parseExploreUrl(source({exploreUrl:JSON.stringify([{name:'正常',url:'/new'},{name:'错误',url:{}},{name:{},url:'/other'}])})),[{name:'正常',url:'/new'}])
  assert.deepEqual(calls,[])
})
test('classification errors remain distinct from empty results and never expose raw details',()=>{
  assert.equal(book.bookLoadFailure(new DOMException('limit','TimeoutError')),'timeout')
  assert.equal(book.bookLoadFailure(Error('源站返回 403')),'denied')
  assert.equal(book.bookLoadFailure(Error('该书源需要登录')),'login')
  assert.equal(book.bookLoadFailure(Error('源站返回 429')),'limited')
  assert.equal(book.bookLoadFailure(Error('规则解析失败')),'rule')
  assert.equal(book.bookLoadFailure(new DOMException('取消','AbortError')),undefined)
  assert.ok(book.doNotRetryBookLoad('denied'));assert.ok(book.doNotRetryBookLoad('login'));assert.ok(book.doNotRetryBookLoad('limited'))
  assert.notEqual(book.bookLoadMessage('精选',['empty']),book.bookLoadMessage('精选',['timeout']))
  assert.match(book.bookLoadMessage('分类',['empty','rule','empty']),/未返回书目、规则或解析异常/)
})
test('complete directory at limit is valid; extra undiscovered page is not fetched',async()=>{
  const s=source()
  for(let i=1;i<=20;i++)respond('/toc'+i,'<a class="chapter" href="/chapter'+i+'">第'+i+'章</a>'+(i<20?'<a class="next" href="/toc'+(i+1)+'">下一页</a>':''))
  assert.equal((await book.toc(s,origin+'/book',origin+'/toc1')).length,20)
  respond('/toc20','<a class="chapter" href="/chapter20">第20章</a><a class="next" href="/toc21">下一页</a>')
  respond('/toc21','<a class="chapter" href="/chapter21">第21章</a>')
  await assert.rejects(book.toc(s,origin+'/book',origin+'/toc1',{fresh:true}),/未能完整载入/)
  assert.ok(!calls.includes(origin+'/toc21'))
})
test('chapter at limit succeeds if terminal or followed by next chapter; incomplete data is not cached',async()=>{
  const s=source()
  for(let i=1;i<=20;i++)respond('/p'+i,'<div class="content"><p>合成内容 '+i+'</p></div><a class="next" href="/p'+(i+1)+'">下一页</a>')
  respond('/p21','<div class="content"><p>额外页面</p></div>')
  await assert.rejects(book.content(s,origin+'/p1'),/未能完整载入/)
  assert.ok(!calls.includes(origin+'/p21'))
  respond('/p20','<div class="content"><p>终点</p></div><a class="next" href="/p21">下一章</a>')
  const complete=await book.content(s,origin+'/p1',{nextChapterUrls:[origin+'/p21']})
  assert.match(complete,/终点/)
  assert.ok(!calls.includes(origin+'/p21'))
})
test('ordinary text replacement without an explicit replacement deletes only the specified test marker',async()=>{
  const s=source({ruleContent:{content:'$.body',replaceRegex:'##\\[测试标记\\]'}})
  respond('/clean',{body:'前段[测试标记]后段'})
  const html=await book.content(s,origin+'/clean')
  assert.match(html,/前段后段/)
  assert.doesNotMatch(html,/测试标记/)
})
test('JSON text metadata uses newline-separated values without changing address semantics',async()=>{
  const s=source({ruleSearch:{bookList:'$.items',name:'$.name',author:'$.authors',bookUrl:'$.link'},ruleBookInfo:{name:'$.name',kind:'$.genres',intro:'$.intro',tocUrl:'$.toc'}})
  respond('/search?q=x&page=1',{items:[{name:'合成书',authors:['甲','乙'],link:'/meta'}]})
  respond('/meta',{name:'合成书',genres:['类别甲','类别乙'],intro:['段一','段二'],toc:'/toc'})
  const r=await book.search(s,'x')
  assert.equal(r[0].author,'甲\n乙');assert.equal(r[0].url,origin+'/meta')
  const d=await book.bookInfo(s,r[0].url)
  assert.equal(d.kind,'类别甲\n类别乙');assert.equal(d.intro,'段一\n段二')
  assert.equal(d.tocUrl,origin+'/toc')
})
test('directory continuation failure is reported instead of silently caching partial directory',async()=>{
  const s=source()
  respond('/longtoc','<a class="chapter" href="/chapter1">第1章</a><a class="next" href="/longtoc2">下一页</a>')
  respond('/longtoc2','不可用',503)
  await assert.rejects(book.toc(s,origin+'/book',origin+'/longtoc'),/未能完整载入/)
  respond('/longtoc2','<a class="chapter" href="/chapter2">第2章</a>')
  assert.deepEqual((await book.toc(s,origin+'/book',origin+'/longtoc')).map(c=>c.name),['第1章','第2章'])
})
test('empty intermediate chapter page cannot be silently skipped',async()=>{
  const s=source()
  respond('/partial','<div class="content"><p>合成第一段</p></div><a class="next" href="/partial2">下一页</a>')
  respond('/partial2','<a class="next" href="/partial3">下一页</a>')
  respond('/partial3','<div class="content"><p>合成末段</p></div>')
  await assert.rejects(book.content(s,origin+'/partial'),/未能完整载入/)
  assert.ok(!calls.includes(origin+'/partial3'))
})
test('reader can still display known chapters with an explicit incomplete directory flag',async()=>{
  const s=source()
  respond('/toc-partial','<a class="chapter" href="/chapter1">第1章</a><a class="next" href="/toc-partial2">下一页</a>')
  respond('/toc-partial2','不可用',503)
  const result=await book.tocResult(s,origin+'/book',origin+'/toc-partial')
  assert.deepEqual(result.chapters.map(c=>c.name),['第1章'])
  assert.match(result.warning,/未能完整载入/)
  respond('/toc-partial2','<a class="chapter" href="/chapter2">第2章</a>')
  const recovered=await book.tocResult(s,origin+'/book',origin+'/toc-partial')
  assert.deepEqual(recovered.chapters.map(c=>c.name),['第1章','第2章'])
  assert.equal(recovered.warning,undefined)
})

test('partial directory pagination requires a known next-chapter boundary',()=>{
  assert.equal(book.canLoadBookBody(true,true,[]),false)
  assert.equal(book.canLoadBookBody(true,true,['https://fixture.invalid/next']),true)
  assert.equal(book.canLoadBookBody(true,false,[]),true)
  assert.equal(book.canLoadBookBody(false,true,[]),true)
})
test('static CSS and JSON alternative/combined list rules follow ordinary selection semantics',async()=>{
  const s=source({ruleExplore:{bookList:'.missing||.card',name:'.missing@text||.name@text',author:'.author@text',bookUrl:'a@href'}})
  respond('/categories',fixtureCard('一','甲','/one')+fixtureCard('二','乙','/two'))
  const html=await book.explore(s,'/categories')
  assert.deepEqual(html.map(b=>b.name),['一','二'])
  const j=source({ruleSearch:{bookList:'$.missing||$.first&&$.second',name:'$.name',author:'$.author',bookUrl:'$.url'}})
  respond('/search?q=x&page=1',{first:[{name:'甲',author:'测试',url:'/one'}],second:[{name:'乙',author:'测试',url:'/two'}]})
  const json=await book.search(j,'x')
  assert.deepEqual(json.map(b=>b.name),['甲','乙'])
})
test('ordinary chapter list keeps explicit reverse direction and volume separation',async()=>{
  const s=source({ruleToc:{chapterList:'-$.chapters',chapterName:'$.name',chapterUrl:'$.link',isVolume:'$.volume'}})
  respond('/ordered',{chapters:[{name:'第2章',link:'/two'},{name:'第1章',link:'/one'}]})
  const r=await book.toc(s,origin+'/book',origin+'/ordered')
  assert.deepEqual(r.map(c=>c.name),['第1章','第2章'])
})

test('Sigma static textual metadata collects every match; a URL remains one address',async()=>{
  const s=source({ruleBookInfo:{name:'h1@text',author:'.writer@text',intro:'@css:.para@text',tocUrl:'a.toc@href'}})
  respond('/metadata','<h1>合成书</h1><span class="writer">甲</span><span class="writer">乙</span><div class="para">第一段</div><div class="para">第二段</div><a class="toc" href="/first">一</a><a class="toc" href="/second">二</a>')
  const detail=await book.bookInfo(s,origin+'/metadata')
  assert.equal(detail.author,'甲\n乙')
  assert.equal(detail.intro,'第一段\n第二段')
  assert.equal(detail.tocUrl,origin+'/first')
})
test('Sigma textNodes trims individual nodes and ignores blank direct children',async()=>{
  const s=source({ruleBookInfo:{name:'h1@text',intro:'.para@textNodes'}})
  respond('/text-nodes','<h1>合成书</h1><div class="para">  甲  <b>仅子元素</b> \n  <span>仅子元素</span>  乙  </div>')
  const detail=await book.bookInfo(s,origin+'/text-nodes')
  assert.equal(detail.intro,'甲\n乙')
})
test('Sigma explicit first-match textual replacement extracts the first matching fragment',async()=>{
  const s=source({ruleContent:{content:'$.body',replaceRegex:'##检验(\\d+)##编号$1###'}})
  respond('/first-match',{body:'前段检验12中间检验34后段'})
  const html=await book.content(s,origin+'/first-match')
  assert.match(html,/编号12/)
  assert.doesNotMatch(html,/前段|后段|检验34|编号34/)
})
test('Sigma ownText metadata collapses direct whitespace without including nested text',async()=>{
  const s=source({ruleBookInfo:{name:'h1@text',intro:'.para@ownText'}})
  respond('/own-text','<h1>合成书</h1><div class="para">  甲   <b>仅子元素</b> \n 乙  </div>')
  assert.equal((await book.bookInfo(s,origin+'/own-text')).intro,'甲 乙')
})
test('documented first-match replacement does not invent output if no text matches',async()=>{
  const s=source({ruleContent:{content:'$.body',replaceRegex:'##检验(\\d+)##编号$1###'}})
  respond('/first-no-match',{body:'未出现合成标记'})
  assert.equal(await book.content(s,origin+'/first-no-match'),'')
})

test('Sigma plain discovery accepts ordinary double-ampersand and newline separators',async()=>{
  const s=source({exploreUrl:'新书::/new&&排行::/top\n完结::/finished'})
  assert.deepEqual(await book.parseExploreUrl(s),[
    {name:'新书',url:'/new'},{name:'排行',url:'/top'},{name:'完结',url:'/finished'},
  ])
})
test('Sigma discovery distinguishes navigation labels from interactive category controls',async()=>{
  const s=source({exploreUrl:JSON.stringify([
    {title:'只读分类',url:'/new',type:'url'},
    {title:'旧格式分类',url:'/top'},
    {title:'控制项',url:'/not-a-category',type:'button',action:'not executed'},
    {title:'说明标签',url:'/not-a-category',type:'text'}
  ])})
  assert.deepEqual(await book.parseExploreUrl(s),[{name:'只读分类',url:'/new'},{name:'旧格式分类',url:'/top'}])
  assert.deepEqual(calls,[])
})
test('ordinary category separators do not split quoted URL option text',async()=>{
  const s=source({exploreUrl:'分类一::/new?x=1&&y=2,{"body":"aa&&bb::cc"}&&分类二::/top'})
  assert.deepEqual(await book.parseExploreUrl(s),[{name:'分类一',url:'/new?x=1&&y=2,{"body":"aa&&bb::cc"}'},{name:'分类二',url:'/top'}])
})
test('Sigma ordinary JSON root list can be read as text without adding address behavior',async()=>{
  const s=source({ruleContent:{content:'@json:$'}})
  respond('/json-root',['合成第一段','合成第二段'])
  const body=await book.content(s,origin+'/json-root')
  assert.match(body,/合成第一段/)
  assert.match(body,/合成第二段/)
})
test('ordinary JSONPath literal filters and slices operate on synthetic data',async()=>{
  const rule={name:'$.name',author:'$.author',bookUrl:'$.url',bookList:'$.items[?(@.visible==true)]'}
  const s=source({ruleSearch:rule,ruleExplore:{...rule,bookList:'$.items[0:2]'}})
  const payload={items:[{name:'甲',author:'测试',url:'/one',visible:false},{name:'乙',author:'测试',url:'/two',visible:true},{name:'丙',author:'测试',url:'/three',visible:true}]}
  respond('/search?q=x&page=1',payload)
  respond('/category',payload)
  assert.deepEqual((await book.search(s,'x')).map(x=>x.name),['乙','丙'])
  assert.deepEqual((await book.explore(s,'/category')).map(x=>x.name),['甲','乙'])
})
test('JSON root paragraphs remain text, not renderable HTML',async()=>{
  const s=source({ruleContent:{content:'@json:$'}})
  respond('/json-plain',['合成 <b>文字</b>','下一段'])
  const body=await book.content(s,origin+'/json-plain')
  assert.doesNotMatch(body,/<b>/)
  assert.match(body,/&lt;b&gt;/)
})

test('Sigma ordinary replacement supports Java leading case-insensitive flag on local text',async()=>{
  const s=source({ruleContent:{content:'$.body',replaceRegex:'##(?i)sample##标记'}})
  respond('/regex-i',{body:'前 SAMPLE 后 sample'})
  const html=await book.content(s,origin+'/regex-i')
  assert.equal((html.match(/标记/g)||[]).length,2)
  assert.doesNotMatch(html,/sample/i)
})
test('Sigma ordinary replacement supports dotall and multiline flags',async()=>{
  const a=source({ruleContent:{content:'$.body',replaceRegex:'##(?s)BEGIN.*?END##'}})
  respond('/regex-s',{body:'保留第一段\nBEGIN\n合成内部文字\nEND\n保留末段'})
  const first=await book.content(a,origin+'/regex-s')
  assert.match(first,/保留第一段/);assert.match(first,/保留末段/);assert.doesNotMatch(first,/合成内部文字/)
  const b=source({ruleContent:{content:'$.body',replaceRegex:'##(?m)^标记.*$##'}})
  respond('/regex-m',{body:'保留\n标记测试行\n末行'})
  const second=await book.content(b,origin+'/regex-m')
  assert.match(second,/保留/);assert.match(second,/末行/);assert.doesNotMatch(second,/标记测试行/)
})
test('ordinary text flags also work in explicit first-match form without producing invented matches',async()=>{
  const s=source({ruleContent:{content:'$.body',replaceRegex:'##(?i)sample(\\d+)##编号$1###'}})
  respond('/regex-first',{body:'前 SAMPLE12 后 sample34'})
  const html=await book.content(s,origin+'/regex-first')
  assert.match(html,/编号12/);assert.doesNotMatch(html,/sample|编号34/i)
})
test('unsupported leading text regex flags fail closed without rewriting text',async()=>{
  const s=source({ruleContent:{content:'$.body',replaceRegex:'##(?x)合成##修改'}})
  respond('/unsupported-regex',{body:'合成文字仍保持原样'})
  const html=await book.content(s,origin+'/unsupported-regex')
  assert.match(html,/合成文字仍保持原样/)
  assert.doesNotMatch(html,/修改/)
})
test('Sigma legacy JSON-string rule objects import as ordinary static data',async()=>{
  const raw=source({ruleSearch:JSON.stringify({bookList:'.card',name:'.name@text',author:'.author@text',bookUrl:'a@href'}),ruleExplore:'null'})
  const checked=book.validateBookImport(raw)
  assert.ok(checked.value)
  assert.equal(checked.value.rule.ruleSearch.bookList,'.card')
  assert.equal(checked.value.rule.ruleExplore,null)
  respond('/search?q=x&page=1',fixtureCard('静态样例书','测试作者','/book'))
  assert.equal((await book.search(checked.value.rule,'x'))[0].name,'静态样例书')
})
test('legacy encoded rules with non-static data remain unsupported rather than activated',()=>{
  for(const ruleSearch of [JSON.stringify({bookList:'@js:sample'}),JSON.stringify([{bookList:'.card'}]),'not JSON']){
    assert.ok(book.validateBookImport(source({ruleSearch})).reason)
  }
  assert.ok(book.validateBookImport(source({ruleSearch:JSON.stringify({bookList:'.card'}),jsLib:'non-executed fixture'})).reason)
  assert.deepEqual(calls,[])
})
test('Sigma bare child index selects ordinary textual metadata in current row',async()=>{
  const s=source({ruleSearch:{bookList:'.card',name:'[1]@text',author:'[0]@text',bookUrl:'a@href'}})
  respond('/search?q=x&page=1','<div class="card"><span>测试作者</span><a href="/book">合成标题</a></div>')
  const results=await book.search(s,'x')
  assert.deepEqual(results.map(b=>[b.name,b.author,b.url]),[['合成标题','测试作者',origin+'/book']])
})
test('Sigma nested bare child indexes preserve order in ordinary text metadata',async()=>{
  const s=source({ruleBookInfo:{name:'h1@text',intro:'class.group@[0,2]@text'}})
  respond('/nested-index','<h1>测试</h1><div class="group"><span>甲</span><span>乙</span><span>丙</span></div>')
  assert.equal((await book.bookInfo(s,origin+'/nested-index')).intro,'甲\n丙')
})
test('legacy list index inclusion, exclusion and reverse order agree with Sigma examples',async()=>{
  const html=fixtureCard('甲','测试','/one')+fixtureCard('乙','测试','/two')+fixtureCard('丙','测试','/three')
  respond('/index-list',html)
  const base={name:'.name@text',author:'.author@text',bookUrl:'a@href'}
  for(const [bookList,expected] of [['class.card.0:2',['甲','丙']],['class.card[!1]',['甲','丙']],['class.card[-1:0]',['丙','乙','甲']]]){
    book.cacheClear()
    const s=source({ruleExplore:{...base,bookList}})
    assert.deepEqual((await book.explore(s,'/index-list')).map(r=>r.name),expected)
  }
})

test('book diagnostics retain only latest fixed vocabulary and numeric metadata per stage',()=>{
  const first={source:1,stage:'正文',state:'无结果',at:100,ms:14,raw:'private fixture'}
  const next={source:1,stage:'正文',state:'正常',at:200,ms:20,raw:'private fixture'}
  const extra={source:1,stage:'目录',state:'内容不完整',at:150,ms:44}
  const bad={source:1,stage:'raw fixture',state:'private fixture',at:300,ms:1}
  const rows=book.mergeBookDiagnostics([first,extra,bad],next)
  assert.deepEqual(rows,[{source:1,stage:'正文',state:'正常',at:200,ms:20},extra])
  assert.doesNotMatch(book.bookDiagnosticsCsv(rows),/private|raw/)
  assert.match(book.bookDiagnosticsCsv(rows),/1,目录,内容不完整,150,44/)
})
test('book diagnostics storage is bounded and invalid rows never become accepted states',()=>{
  const fixture=Array.from({length:800},(_,i)=>({source:i+1,stage:'搜索',state:'正常',at:i+1,ms:1}))
  const list=book.mergeBookDiagnostics(fixture,{source:801,stage:'搜索',state:'正常',at:801,ms:1})
  assert.equal(list.length,800)
  assert.equal(list[0].source,801)
  assert.ok(!list.some(r=>r.source===1))
  assert.deepEqual(book.mergeBookDiagnostics({not:'a list'},{source:0,stage:'搜索',state:'正常',at:1,ms:1}),[])
})

// Host-side JS adapter fixture: no JS expression is evaluated. The named
// canned outputs model the sandbox return boundary. All network remains
// disabled except the existing synthetic in-memory response map above.
const jsBundle=join(dir,'js-host-fixture.cjs')
let jsBook
before(async()=>{await require('esbuild').build({
  stdin:{contents:"export * from './web/src/lib/bookSource'; export {cacheClear} from './web/src/lib/sessionCache';",resolveDir:join(__dirname,'..'),loader:'ts'},
  bundle:true,platform:'node',format:'cjs',outfile:jsBundle,alias:{'@':join(__dirname,'../web/src')},logLevel:'silent',
  plugins:[{name:'fixture-only-js-result',setup(build){
    build.onResolve({filter:/^\.\/bookSourceSandbox$/},()=>({path:'fixed-result',namespace:'fixture-js'}))
    build.onLoad({filter:/.*/,namespace:'fixture-js'},()=>({contents:'export async function evalBookSourceJs(code,result,baseUrl,options){return globalThis.__moeFixtureJsResult(code,result,options)}'}))
  }}]
});jsBook=require(jsBundle)})
let jsOutputs
beforeEach(()=>{
  jsBook.cacheClear()
  jsOutputs=new Map()
  globalThis.__moeFixtureJsResult=(name,result,options)=>{
    if(!jsOutputs.has(name))throw Error('Only named synthetic JS outputs are allowed')
    const entry=jsOutputs.get(name)
    return typeof entry==='function'?entry(result,options):entry
  }
})
after(()=>{delete globalThis.__moeFixtureJsResult})

test('Sigma suffix JS empty value is not silently replaced by original metadata',async()=>{
  const s=source({ruleBookInfo:{name:'h1@text',intro:'.intro@text<js>empty-output</js>'}})
  respond('/js-empty','<h1>合成书</h1><p class="intro">不应冒充脚本结果</p>')
  jsOutputs.set('empty-output','')
  const info=await jsBook.bookInfo(s,origin+'/js-empty')
  assert.equal(info.intro,'')
})
test('Sigma suffix JS empty list-row name is filtered, never restored from raw selector',async()=>{
  const s=source({ruleSearch:{bookList:'.card',name:'.name@text@js:empty-name',author:'.author@text',bookUrl:'a@href'}})
  respond('/search?q=x&page=1',fixtureCard())
  jsOutputs.set('empty-name','')
  assert.deepEqual(await jsBook.search(s,'x'),[])
})
test('host JS adapter recognizes serialized arrays and passes a typed synthetic row context',async()=>{
  const s=source({ruleSearch:{bookList:'<js>list-output</js>',name:'@js:row-name',author:'$.author',bookUrl:'$.link'}})
  respond('/search?q=x&page=1','<p>neutral input</p>')
  jsOutputs.set('list-output',JSON.stringify([{name:'合成条目',author:'测试',link:'/fixture-book'}]))
  jsOutputs.set('row-name',(text,options)=>{
    assert.equal(JSON.parse(text).name,'合成条目')
    assert.deepEqual(options.jsonValue,{name:'合成条目',author:'测试',link:'/fixture-book'})
    return '合成条目'
  })
  const result=await jsBook.search(s,'x')
  assert.equal(result[0].name,'合成条目');assert.equal(result[0].url,origin+'/fixture-book')
})
test('host JS adapter preserves explicit serialized zero and false as textual values',async()=>{
  const s=source({ruleBookInfo:{name:'@js:zero-output',author:'@js:false-output'}})
  respond('/js-scalars','<p>neutral</p>')
  jsOutputs.set('zero-output','0');jsOutputs.set('false-output','false')
  const detail=await jsBook.bookInfo(s,origin+'/js-scalars')
  assert.equal(detail.name,'0');assert.equal(detail.author,'false')
})
test('host JS list adapter carries only the existing synthetic element representation and honors empty returned lists',async()=>{
  const s=source({ruleSearch:{bookList:'.card@js:empty-list',name:'.name@text',bookUrl:'a@href'}})
  respond('/search?q=x&page=1',fixtureCard())
  jsOutputs.set('empty-list',(_text,options)=>{
    assert.equal(options.elements.length,1)
    assert.equal(options.elements[0].tag,'div')
    return '[]'
  })
  assert.deepEqual(await jsBook.search(s,'x'),[])
})
test('ordinary discovery label punctuation cannot swallow the later category definition',async()=>{
  const s=source({exploreUrl:'[未闭合的标签::/new\n普通标签::/top'})
  assert.deepEqual(await book.parseExploreUrl(s),[{name:'[未闭合的标签',url:'/new'},{name:'普通标签',url:'/top'}])
})

test('measurement marks incomplete and timeout results without treating cancellation as failure',async()=>{
  const previous=globalThis.sessionStorage
  const memory=new Map()
  globalThis.sessionStorage={getItem:key=>memory.get(key)??null,setItem:(key,value)=>memory.set(key,value)}
  try{
    await book.measure('小说',42,'目录',async()=>({chapters:['known'],warning:'partial'}),v=>v.chapters.length>0,v=>!!v.warning)
    assert.equal(book.readBookDiagnostics()[0].state,'内容不完整')
    await assert.rejects(book.measure('小说',42,'目录',async()=>{throw new DOMException('请求超时','TimeoutError')}),{name:'TimeoutError'})
    assert.equal(book.readBookDiagnostics()[0].state,'请求超时')
    await assert.rejects(book.measure('小说',42,'目录',async()=>{throw new DOMException('取消','AbortError')}),{name:'AbortError'})
    assert.equal(book.readBookDiagnostics()[0].state,'请求超时')
  }finally{if(previous===undefined)delete globalThis.sessionStorage;else globalThis.sessionStorage=previous}
})

test('server error labels distinguish upstream, gateway and unknown without guessing or leaking body',async()=>{
  for(const [marker,expected,state] of [['upstream','源站服务异常','upstream_error'],['gateway','本站转发异常','gateway_error'],['','服务异常（来源未确认）','server_error']]){
    book.cacheClear()
    const headers={'content-type':'application/json'}
    if(marker)headers['x-moe-response-origin']=marker
    routes.set(origin+'/book',()=>new Response(JSON.stringify({error:'synthetic detail never displayed'}),{status:500,headers}))
    await assert.rejects(book.bookInfo(source(),origin+'/book'),error=>{
      assert.equal(error.message,expected+' · HTTP 500')
      assert.equal(book.bookLoadFailure(error),state)
      return true
    })
  }
})

test('legacy trailing JSON category commas are normalized without altering address strings',async()=>{
  const text='[{"title":"一组","url":"/list?value=,]","style":{"layout_flexGrow":1,},},{"title":"二组","url":"/next/{{page}}.html"},]'
  assert.deepEqual(await book.parseExploreUrl(source({exploreUrl:text})),[
    {name:'一组',url:'/list?value=,]'},
    {name:'二组',url:'/next/{{page}}.html'}
  ])
  assert.deepEqual(await book.parseExploreUrl(source({exploreUrl:'[{"title":"损坏","url":},]'})),[])
})

test('Jsoup literal text selectors support siblings and nested negation without leaking temporary markers',async()=>{
  const doc=new DOMParser().parseFromString('<html><body><dl id="catalog"><dt>前言</dt><dd><a>序</a></dd><dt> Chap<span>ters</span> </dt><dd><a>第一章</a></dd><dt>其他</dt><dd><a>第二章</a></dd></dl><div id="body"><p>原创段落</p><p>示例广告</p><p>保留正文</p><p><script>示例广告</script>保留文本</p></div></body></html>','text/html')
  assert.deepEqual(book.bookQueryAll(doc,'#catalog dt:contains(chapters) ~ dd a').map(n=>n.textContent),['第一章','第二章'])
  assert.deepEqual(book.bookQueryAll(doc,'#body p:not(:contains("示例广告"))').map(n=>n.textContent),['原创段落','保留正文','示例广告保留文本'])
  assert.equal(doc.toString().includes('data-moe-ct-'),false)
  const s=source({ruleToc:{chapterList:'@css:#catalog dt:contains(章节) ~ dd a',chapterName:'@text',chapterUrl:'href'},
    ruleContent:{content:'@css:#body p:not(:contains(示例广告))@text',nextContentUrl:''}})
  respond('/toc','<dl id="catalog"><dt>其他</dt><dd><a href="/skip">不要</a></dd><dt>章节</dt><dd><a href="/chapter">第一章</a></dd></dl>')
  respond('/chapter','<div id="body"><p>示例广告</p><p>原创测试正文。</p></div>')
  const toc=await book.toc(s,origin+'/book',origin+'/toc')
  assert.deepEqual(toc.map(x=>x.name),['第一章'])
  const html=await book.chapterContent(s,toc[0])
  assert.match(html,/原创测试正文/);assert.doesNotMatch(html,/示例广告/)
})

test('Sigma static Jsoup text-list interleave drops empty columns and retains individual direct-text groups',async()=>{
  const s=source({ruleBookInfo:{name:'h1@text',intro:'.missing@text%%.left@text%%.right@text'}})
  respond('/text-interleave','<h1>合成书</h1><p class="left">甲</p><p class="left">乙</p><p class="right">一</p><p class="right">二</p><p class="right">三</p>')
  assert.equal((await book.bookInfo(s,origin+'/text-interleave')).intro,'甲\n一\n乙\n二')
})

test('Sigma static JSON text accepts literal AND/OR filters without executing expressions',async()=>{
  const data={name:'合成书',items:[{visible:true,kind:'text',score:4,title:'甲'},{visible:false,kind:'text',score:10,title:'排除'},{visible:true,kind:'audio',score:9,title:'乙'},{visible:true,kind:'audio',score:1,title:'排除'}]}
  const rule='$.items[?(@.visible==true && (@.kind=="text" || @.score>=8))].title'
  const s=source({ruleBookInfo:{name:'$.name',intro:rule}})
  respond('/json-logical',data)
  assert.equal((await book.bookInfo(s,origin+'/json-logical')).intro,'甲\n乙')
  // Only ordinary metadata opts in; the existing sandbox/default interpreter
  // must not acquire a new selector capability through this change.
})

test('directory continuation parse failure is explicit and preserves only known chapters',async()=>{
  const s=source()
  respond('/toc','<a class="chapter" href="/c1">第一章</a><a class="next" href="/toc2">下一页</a>')
  routes.set(origin+'/toc2',()=>new Response('{"invalid":',{headers:{'content-type':'application/json'}}))
  const result=await book.tocResult(s,origin+'/book',origin+'/toc')
  assert.deepEqual(result.chapters.map(c=>c.name),['第一章'])
  assert.match(result.warning,/未能完整载入/)
})
test('directory empty middle page cannot be mistaken for a complete directory',async()=>{
  const s=source()
  respond('/toc','<a class="chapter" href="/c1">第一章</a><a class="next" href="/toc2">下一页</a>')
  respond('/toc2','<a class="next" href="/toc3">下一页</a>')
  const result=await book.tocResult(s,origin+'/book',origin+'/toc')
  assert.deepEqual(result.chapters.map(c=>c.name),['第一章'])
  assert.match(result.warning,/未能完整载入/)
  assert.ok(!calls.includes(origin+'/toc3'))
})

test('Sigma Jsoup text metadata uses zero-based sibling index, rather than global match offset',async()=>{
  const s=source({ruleBookInfo:{name:'h1@text',author:'@css:li.candidate:eq(1)@text',intro:'@css:li.candidate:gt(0)@text'}})
  respond('/sibling-index','<h1>合成书</h1><ul><li class="candidate">甲首</li><li class="candidate">甲乙</li></ul><ul><li>其他</li><li class="candidate">乙丙</li></ul>')
  const info=await book.bookInfo(s,origin+'/sibling-index')
  assert.equal(info.author,'甲乙\n乙丙')
  assert.equal(info.intro,'甲乙\n乙丙')
})

test('Sigma static metadata normalizes block whitespace but preserves inline adjacency and omits script data',async()=>{
  const s=source({ruleBookInfo:{name:'h1@text',intro:'#note@text'}})
  respond('/normalized-metadata','<h1>合成书</h1><div id="note">甲<span>乙</span>  丙 \n <p>丁</p><p>戊</p><script>非正文</script></div>')
  assert.equal((await book.bookInfo(s,origin+'/normalized-metadata')).intro,'甲乙 丙 丁 戊')
})


test('Sigma mixed JSON metadata combines groups by first operator without losing the final field',async()=>{
  const s=source({ruleBookInfo:{name:'$.name',intro:'$.a&&$.b||$.c&&$.d',kind:'$.missing||$.b&&$.d||$.c',tocUrl:'$.toc'}})
  respond('/mixed-json',{name:'合成书',a:'甲',b:'乙',c:'不要选中',d:'丁',toc:'/toc'})
  const result=await book.bookInfo(s,origin+'/mixed-json')
  assert.equal(result.intro,'甲\n乙\n丁')
  assert.equal(result.kind,'乙\n丁')
  assert.equal(result.tocUrl,origin+'/toc')
})

test('Sigma mixed JSON text keeps predicate operators nested and preserves zero and false',async()=>{
  const s=source({ruleBookInfo:{name:'$.name',intro:'$.items[?(@.active==true && (@.title=="甲||乙" || @.title=="丙"))].title&&$.zero||$.fallback&&$.ok'}})
  respond('/mixed-json-predicate',{name:'合成书',items:[{active:true,title:'甲||乙'},{active:false,title:'丙'},{active:true,title:'丙'}],zero:0,ok:false,fallback:'不要选中'})
  const result=await book.bookInfo(s,origin+'/mixed-json-predicate')
  assert.equal(result.intro,'甲||乙\n丙\n0\nfalse')
})

test('ordinary book metadata routes XPath text union through the isolated ordered merge while keeping the toc address ordinary',async()=>{
  const previous=globalThis.DOMParser,calls=[]
  globalThis.DOMParser=class extends previous{
    parseFromString(input,mime){
      const doc=super.parseFromString(input,mime)
      // Fixed evaluator stub because linkedom does not support native XPath.
      // This is an end-to-end routing fixture, not browser XPath validation.
      if(input.includes('xpathfixture'))doc.evaluate=rule=>{
        calls.push(rule)
        const nodes=rule==='//p[1]/text()'?[doc.querySelector('p.first').firstChild]:rule==='//p[2]/text()'?[doc.querySelector('p.second').firstChild]:[]
        let i=0;return {resultType:4,iterateNext:()=>nodes[i++]??null}
      }
      return doc
    }
  }
  try{
    const s=source({ruleBookInfo:{name:'h1@text',intro:'@xpath://p[2]/text() | //p[1]/text() | //p[1]/text()',tocUrl:'.toc@href'}})
    respond('/xpath-meta','<h1>合成书</h1><p class="first">甲</p><p class="second">乙</p><a class="toc" href="/toc">目录</a><i> xpathfixture </i>')
    const result=await book.bookInfo(s,origin+'/xpath-meta')
    assert.equal(result.intro,'乙\n甲\n甲')
    assert.equal(result.tocUrl,origin+'/toc')
    assert.deepEqual(calls,['//p[2]/text()','//p[1]/text()','//p[1]/text()'])
  }finally{globalThis.DOMParser=previous}
})


test('ordinary text XPath element chapter retains paragraph layout but does not introduce resource-bearing markup',async()=>{
  const previous=globalThis.DOMParser,calls=[]
  globalThis.DOMParser=class extends previous{
    parseFromString(input,mime){
      const doc=super.parseFromString(input,mime)
      if(input.includes('xpathbodyfixture'))doc.evaluate=rule=>{
        calls.push(rule);const nodes=rule==='//div[@id="body"]'?[doc.querySelector('#body')]:[];let i=0
        return {resultType:4,iterateNext:()=>nodes[i++]??null}
      }
      return doc
    }
  }
  try{
    const s=source({ruleContent:{content:'@xpath://div[@id="body"]'}})
    respond('/xpath-chapter','<div id="body"><p>原创第一段</p><p>原创第二段<strong>加粗</strong></p><img src="https://fixture.invalid/image"><script>不可显示</script><a href="/other">文字链接</a></div><i>xpathbodyfixture</i>')
    const html=await book.content(s,origin+'/xpath-chapter')
    assert.match(html,/<p>原创第一段<\/p>/)
    assert.match(html,/<p>原创第二段<strong>加粗<\/strong><\/p>/)
    assert.match(html,/文字链接/)
    assert.doesNotMatch(html,/<img|<script|<a\b|href=|src=|不可显示/)
    assert.deepEqual(calls,['//div[@id="body"]'])
  }finally{globalThis.DOMParser=previous}
})


test('ordinary chapter-title numeric :matches selects text without evaluating arbitrary regular expressions',()=>{
  const html='<div class="content"><p>序言</p><p>第12章 测试标题</p><p>原创第一段</p></div>'
  assert.equal(book.chapterTitleText('div.content p:matches(第[0-9]+章)@text',html),'第12章 测试标题')
  assert.equal(book.chapterTitleText('div.content p:matches(第\\d+章)@text',html),'第12章 测试标题')
  assert.equal(book.chapterTitleText('p:matches((.*)+)@text',html),'')
  assert.equal(book.chapterTitleText('p:matches(第[0-9]+章)@href',html),'')
  assert.equal(book.chapterTitleText('p:matches(第[0-9]+章)@text',html+'<p>第13章</p>'),'')
})


test('Sigma mixed legacy and CSS textual metadata supports ordinary intermediate selectors',async()=>{
  const s=source({ruleBookInfo:{name:'class.info@h1.0@text',author:'class.info@p.1@span@text',intro:'class.info@p.2@text',tocUrl:'a.toc@href'}})
  respond('/hybrid-meta','<div class="info"><h1>合成标题</h1><p>不要</p><p><span>合成作者</span></p><p>合成简介</p></div><a class="toc" href="/toc">目录</a>')
  const result=await book.bookInfo(s,origin+'/hybrid-meta')
  assert.equal(result.name,'合成标题');assert.equal(result.author,'合成作者');assert.equal(result.intro,'合成简介');assert.equal(result.tocUrl,origin+'/toc')
})

test('Sigma mixed legacy and CSS body text retains direct text without introducing markup',async()=>{
  const s=source({ruleContent:{content:'class.body@div.1@textNodes'}})
  respond('/hybrid-body','<section class="body"><div>不要读</div><div>原创第一段<span>嵌套</span>原创第二段 &lt;img src="https://fixture.invalid/file"&gt;</div></section>')
  const html=await book.content(s,origin+'/hybrid-body')
  assert.match(html,/原创第一段/);assert.match(html,/原创第二段/);assert.match(html,/&lt;/)
  assert.doesNotMatch(html,/<img|不要读|嵌套/)
})


test('ordinary mixed metadata can read image alt as book title without requesting its image',async()=>{
  const s=source({ruleBookInfo:{name:'class.info@img@alt'}})
  respond('/hybrid-alt','<div class="info"><img src="/never-requested" alt="合成书名"></div>')
  const result=await book.bookInfo(s,origin+'/hybrid-alt')
  assert.equal(result.name,'合成书名');assert.ok(!calls.includes(origin+'/never-requested'))
})

test('ordinary hybrid book list recovery exposes only same-origin reading links without covers or extra requests',async()=>{
  const s=source({ruleSearch:{bookList:'class.results@a',name:'@text',bookUrl:'@href',coverUrl:'img@src'}})
  respond('/search?q=x&page=1','<div class="results"><a href="/book/1">合成书一</a><a href="https://other.invalid/book/2">外部书</a><a href="/book/3?token=private">带凭据</a><a href="/book/4,{&quot;method&quot;:&quot;POST&quot;}">请求选项</a><a href="javascript:void(0)">无效</a><a href="/book/5"><img src="/not-requested">合成书二</a></div>')
  const books=await book.search(s,'x',1)
  assert.deepEqual(books.map(x=>[x.name,x.url,x.cover,x.staticListOnly]),[['合成书一',origin+'/book/1','',true],['合成书二',origin+'/book/5','',true]])
  assert.deepEqual(calls,[origin+'/search?q=x&page=1'])
})
test('legacy/CSS hybrid href recovery for existing static book rows preserves ordinary same-origin scope',async()=>{
  const s=source({ruleSearch:{bookList:'.card',name:'.name@text',bookUrl:'class.link@a@href'}})
  respond('/search?q=x&page=1','<div class="card"><p class="name">合成书</p><div class="link"><a href="/detail">打开</a></div></div><div class="card"><p class="name">跨域</p><div class="link"><a href="https://other.invalid/detail">打开</a></div></div>')
  assert.deepEqual((await book.search(s,'x',1)).map(x=>[x.name,x.url]),[['合成书',origin+'/detail']])
})
test('ordinary hybrid static toc recovers only user-selectable same-origin chapters, no automatic pagination',async()=>{
  const s=source({ruleToc:{chapterList:'class.list@a',chapterName:'@text',chapterUrl:'@href'}})
  respond('/hybrid-toc','<div class="list"><a href="/chapter1">第一章</a><a href="https://other.invalid/chapter2">外部章节</a><a href="/chapter3">第三章</a></div>')
  const rows=await book.toc(s,origin+'/book',origin+'/hybrid-toc')
  assert.deepEqual(rows.map(x=>[x.name,x.url]),[['第一章',origin+'/chapter1'],['第三章',origin+'/chapter3']])
  assert.deepEqual(calls,[origin+'/hybrid-toc'])
  const withPagination=source({ruleToc:{chapterList:'class.list@a',chapterName:'@text',chapterUrl:'@href',nextTocUrl:'a.not-present@href'}})
  book.cacheClear();assert.deepEqual((await book.tocResult(withPagination,origin+'/book',origin+'/hybrid-toc')).chapters,[])
})


test('hybrid detail directory entry is restricted to same-origin static href without fetching it',async()=>{
  const s=source({ruleBookInfo:{name:'h1@text',tocUrl:'class.more@a@href'}})
  respond('/hybrid-detail','<h1>合成书</h1><div class="more"><a href="/toc">目录入口</a></div>')
  assert.equal((await book.bookInfo(s,origin+'/hybrid-detail')).tocUrl,origin+'/toc')
  assert.deepEqual(calls,[origin+'/hybrid-detail'])
  respond('/hybrid-detail-external','<h1>合成书</h1><div class="more"><a href="https://other.invalid/toc">目录</a></div>')
  assert.equal((await book.bookInfo(s,origin+'/hybrid-detail-external')).tocUrl,'')
  assert.ok(!calls.some(x=>x.includes('other.invalid')))
})


test('hybrid raw cover and pagination attributes can be inspected without enabling automatic requests',()=>{
 const doc=new DOMParser().parseFromString('<html><body><div class="cover"><img src="/cover.png"></div><div class="pages"><a href="/page2">下一页</a></div></body></html>','text/html')
 assert.equal(book.resolveStaticOrdinaryRawAttribute(doc,'class.cover@img@src','src'),'/cover.png')
 assert.equal(book.resolveStaticOrdinaryRawAttribute(doc,'class.pages@a@href','href'),'/page2')
 assert.equal(book.resolveStaticOrdinaryRawAttribute(doc,'class.pages@a@href@js:result','href'),undefined)
 assert.deepEqual(calls,[])
})
