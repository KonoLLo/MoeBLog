const assert=require('node:assert/strict')
const {test}=require('node:test')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const vm=require('node:vm')

// Pure, fixed synthetic expressions only. This exercises the repository's
// current runner implementation in an isolated V8 test context. It is not a
// browser-security test, does not execute uploaded rules, and has no network,
// file, DOM, user credential or production integration.
const source=readFileSync(join(__dirname,'../public/workers/book-source-sandbox.html'),'utf8')
const start=source.indexOf('function createRunner(env)')
const end=source.indexOf('var hostWindow = window',start)
assert.ok(start>=0&&end>start,'runner fixture boundaries changed')
const runner=source.slice(start,end).trim()
const flag='moe-book-source-sandbox'
function execute(code,result='',extra={}){
  const context=vm.createContext(Object.create(null))
  // Only emulate the existing message boundary; the actual runner is used
  // unmodified, with no host functions passed to rule code.
  vm.runInContext(
    'var self=globalThis, replies=[], receive; class TextEncoder{encode(v){return Uint8Array.from(unescape(encodeURIComponent(String(v))),c=>c.charCodeAt(0))}};('+runner+')({post:function(v){replies.push(v)},onMessage:function(f){receive=f}});',
    context,{timeout:1000}
  )
  const input={flag,kind:'eval',id:1,code,result,baseUrl:'https://fixture.invalid/',net:{},selectionCache:{},...extra}
  const value=vm.runInContext('receive('+JSON.stringify(input)+');JSON.stringify(replies[replies.length-1])',context,{timeout:1000})
  return JSON.parse(value)
}
function expectResult(code,result,expected,extra){
  const response=execute(code,result,extra)
  assert.equal(response.ok,true,String(response.error||''))
  assert.equal(response.value,expected)
  assert.deepEqual(response.missing,[])
  assert.deepEqual(response.selectionMissing,[])
}
test('actual runner handles expression, final expression and explicit return',()=>{
  expectResult('result.trim().toUpperCase()','  abc  ','ABC')
  expectResult('var v=result.trim(); v+"!"',' abc ','abc!')
  expectResult('return result+"!"','abc','abc!')
})
test('actual runner preserves empty, zero, false, and null result semantics',()=>{
  expectResult('""','sample','')
  expectResult('0','sample','0')
  expectResult('false','sample','false')
  expectResult('null','sample','')
})
test('actual runner returns serialized plain arrays/objects',()=>{
  expectResult('["甲","乙"]','','["甲","乙"]')
  expectResult('({value:0,ok:false})','','{"value":0,"ok":false}')
})
test('actual runner ordinary typed JSON row exposes synthetic scalar values',()=>{
  expectResult('result.name+":"+result.count','{"name":"合成","count":0}','合成:0',{jsonValue:{name:'合成',count:0}})
})
test('actual runner ordinary helper lib remains in local expression scope',()=>{
  expectResult('suffix(result)','abc','abc!',{lib:'function suffix(v){return v+"!"}'})
})
test('actual runner ordinary syntax failure is an error rather than a successful empty value',()=>{
  const r=execute('var !','sample')
  assert.equal(r.ok,false)
  assert.equal(typeof r.error,'string')
})
test('actual runner supports ordinary JSON.parse on a typed synthetic row',()=>{
  expectResult('JSON.parse(result).name','','合成',{jsonValue:{name:'合成'}})
})
test('actual runner source, book and chapter local variables stay separate',()=>{
  const r=execute('source.put("note","甲"); book.putVariable("note","乙"); chapter.putVariable("note","丙"); source.get("note")+book.getVariable("note")+chapter.getVariable("note")','',{
    sourceValues:{}, book:{type:0,values:{},metadata:{name:'合成书',author:'测试'}},chapter:{values:{},title:'测试第一章',index:0}
  })
  assert.equal(r.ok,true,String(r.error||''))
  assert.equal(r.value,'甲乙丙')
  assert.equal(r.sourceValues.note,'甲')
  assert.equal(r.book.values.note,'乙')
  assert.equal(r.chapter.values.note,'丙')
  assert.deepEqual(r.missing,[])
})
test('actual runner reads ordinary synthetic book and chapter context values',()=>{
  expectResult('book.name+":"+chapter.title+":"+chapter.index','','合成书:测试章:0',{
    book:{type:0,values:{},metadata:{name:'合成书'}},chapter:{values:{},title:'测试章',index:0}
  })
})
test('actual runner pure source variable value is returned without affecting unrelated scopes',()=>{
  const r=execute('source.setVariable(result); source.getVariable()','合成状态',{variable:'原值',book:{type:0,values:{note:'保留'}},chapter:{values:{note:'章节'}}})
  assert.equal(r.ok,true);assert.equal(r.value,'合成状态');assert.equal(r.variable,'合成状态')
  assert.equal(r.book.values.note,'保留');assert.equal(r.chapter.values.note,'章节')
  assert.deepEqual(r.missing,[])
})

test('actual runner ordinary chapter-number conversion matches common original title behavior',()=>{
  expectResult('java.toNumChapter(result)','卷一 第一百零二章 标题','第102章')
  expectResult('java.toNumChapter(result)','第１２章 试读','第12章')
  expectResult('java.toNumChapter(result)','第一千二章','第1200章')
  expectResult('java.toNumChapter(result)','第二〇二六章','第2026章')
  expectResult('java.toNumChapter(result)','序言','序言')
  expectResult('java.toNumChapter(result)','第未知章','第-1章')
})
test('actual runner source key alias only exposes an already available public source identifier',()=>{
  expectResult('source.key===source.getKey() && source.key===source.bookSourceUrl','','true',{sourceKey:'https://fixture.invalid/'})
})
test('actual runner converts ordinary traditional text using the complete local t2s dictionary',()=>{
  expectResult('java.t2s(result)','繁體中文閱讀','繁体中文阅读')
  expectResult('java.t2s(result)','第十二章 風起雲湧','第十二章 风起云涌')
  expectResult('java.t2s(result)','皇后與後宮，乾隆與乾燥','皇后与后宫，乾隆与干燥')
  expectResult('java.t2s(result)','頭髮發展，著作與看著','头发发展，著作与看著')
  expectResult('java.t2s(result)','ABC 123 😀\n測試\t文字\n','ABC 123 😀\n测试\t文字\n')
  expectResult('java.t2s(result)','','')
})

// These fixed, local-only fixtures exercise the unchanged selector request
// interface with actual pure selectLocal, not network or uploaded JS rules.
test('ordinary dynamic rule reads synthetic JSON text through the existing local selector',()=>{
  const {mkdtempSync,rmSync}=require('node:fs'),{tmpdir}=require('node:os')
  const dir=mkdtempSync(join(tmpdir(),'moe-pure-js-selector-'))
  try{
    const bundle=join(dir,'selection.cjs')
    require('esbuild').buildSync({entryPoints:[join(__dirname,'../web/src/lib/legadoSelection.ts')],bundle:true,platform:'node',format:'cjs',outfile:bundle,logLevel:'silent'})
    const {selectLocal,selectionKey}=require(bundle)
    const input=JSON.stringify({items:[{name:'甲'},{name:'乙'}],count:0})
    const code='java.getStringList("$.items[*].name").get(1)+":"+java.getString("$.count")'
    const selectionCache=Object.create(null)
    let final
    // Two fixed requests plus final run; no external request accepted.
    for(let i=0;i<3;i++){
      final=execute(code,input,{selectionCache})
      assert.equal(final.ok,true,final.error)
      assert.deepEqual(final.missing,[])
      if(!final.selectionMissing.length)break
      assert.equal(final.selectionMissing.length,1)
      const req=final.selectionMissing[0]
      assert.equal(req.input,input);assert.equal(req.isUrl,false);assert.equal(req.kind,'texts')
      assert.ok(['$.items[*].name','$.count'].includes(req.rule))
      selectionCache[selectionKey(req)]=selectLocal(req)
    }
    assert.equal(final.value,'乙:0')
    assert.deepEqual(final.selectionMissing,[])
  }finally{rmSync(dir,{recursive:true,force:true})}
})

test('dynamic selected elements normalize inline, block, own and preformatted text like Jsoup',()=>{
  const elements=[
    {tag:'p',children:['甲',{tag:'span',children:['乙']},'丙']},
    {tag:'p',children:['丁',{tag:'br'},'戊']},
    {tag:'pre',children:['甲   乙\n丙']},
    {tag:'p',children:['甲',{tag:'script',children:['隐藏']},'乙']},
    {tag:'div',children:['甲',{tag:'p',children:['乙']},'丙',{tag:'script',children:['x']},'丁',{tag:'br'},'戊',{tag:'span',children:['己']},'庚']},
  ]
  expectResult('result.get(0).text()+"|"+result.get(0).ownText()','','甲乙丙|甲丙',{elements})
  expectResult('result.get(1).text()+"|"+result.get(1).ownText()','','丁 戊|丁 戊',{elements})
  expectResult('result.get(2).text()','','甲   乙\n丙',{elements})
  expectResult('result.get(3).text()+"|"+result.get(3).ownText()','','甲 乙|甲乙',{elements})
  expectResult('result.get(4).text()+"|"+result.get(4).ownText()','','甲 乙 丙 丁 戊己庚|甲丙丁 戊庚',{elements})
  expectResult('result.text()','','甲乙丙 丁 戊 甲   乙\n丙 甲 乙 甲 乙 丙 丁 戊己庚',{elements})
})

test('ordinary dynamic HTML element selection uses local safe data and returns text, not markup',()=>{
  const {mkdtempSync,rmSync}=require('node:fs'),{tmpdir}=require('node:os'),{DOMParser}=require('linkedom')
  const dir=mkdtempSync(join(tmpdir(),'moe-pure-js-elements-'))
  const previous=globalThis.DOMParser;globalThis.DOMParser=DOMParser
  try{
    const bundle=join(dir,'selection.cjs')
    require('esbuild').buildSync({entryPoints:[join(__dirname,'../web/src/lib/legadoSelection.ts')],bundle:true,platform:'node',format:'cjs',outfile:bundle,logLevel:'silent'})
    const {selectLocal,selectionKey}=require(bundle)
    const input='<p>甲<span>乙</span>丙</p><p>丁<br>戊</p>'
    const code='java.getElements("p").text()'
    const request=execute(code,input)
    assert.equal(request.ok,true,request.error);assert.deepEqual(request.missing,[])
    assert.equal(request.selectionMissing.length,1)
    const req=request.selectionMissing[0]
    assert.equal(req.input,input);assert.equal(req.kind,'elements');assert.equal(req.isUrl,false);assert.equal(req.rule,'p')
    const selectionCache={[selectionKey(req)]:selectLocal(req)}
    expectResult(code,input,'甲乙丙 丁 戊',{selectionCache})
  }finally{globalThis.DOMParser=previous;rmSync(dir,{recursive:true,force:true})}
})
