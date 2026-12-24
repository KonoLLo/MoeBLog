const assert=require('node:assert/strict')
const {test,after}=require('node:test')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const dir=mkdtempSync(join(tmpdir(),'moe-sigma-core-'))
after(()=>rmSync(dir,{recursive:true,force:true}))
const bundle=join(dir,'core.cjs')
require('esbuild').buildSync({stdin:{contents:"export * from './web/src/lib/sigmaRuleCore'; export * from './web/src/lib/sigmaXPathText'; export {jsonPath} from './src/lib/legadoJsonPath'; export {purify,splitRuleRegex} from './web/src/lib/sigmaTextRules'; export {ctxOf,rowContext,jsInput,typedRuleValue,serializeElements} from './web/src/lib/sigmaRuleContext';",resolveDir:join(__dirname,'..'),loader:'ts'},bundle:true,format:'cjs',platform:'node',outfile:bundle,logLevel:'silent'})
const {splitSigmaXPathTextUnion,evaluateSigmaXPathText,resolveSigmaXPathMetadata,resolveSigmaXPathElementLayout,scanSigmaOperators,compileSigmaUniform,compileSigmaTextTree,executeSigmaTextTree,zipSigmaColumns,executeSigmaUniform,jsonPath,purify,splitRuleRegex,ctxOf,rowContext,jsInput,typedRuleValue,serializeElements}=require(bundle)
test('reference lexer preserves quoted attributes, nested JSON predicates, escapes and parentheses',()=>{
  const text='$.items[?(@.name=="a&&b" || @.tag=="[x]")]&&@css:[data-x="a%%b"]&&.escaped\\&\\&'
  assert.deepEqual(scanSigmaOperators(text),{parts:['$.items[?(@.name=="a&&b" || @.tag=="[x]")]','@css:[data-x="a%%b"]','.escaped\\&\\&'],operators:['&&','&&'],balanced:true})
})
test('unverified mixed, malformed, dynamic and replacement rules do not enter new uniform engine',()=>{
  for(const rule of ['a&&b||c','a%%b&&c','a&&','a[&&b','a@js:code&&b','a##text&&b','a{{expr}}&&b','a[)]&&b'])assert.equal(compileSigmaUniform(rule,['&&','||','%%']),undefined)
})
test('reference list merge preserves order, OR short-circuits and interleave policy distinguishes empty anchors',async()=>{
  const observed=[]
  const callback=async rule=>{observed.push(rule);return ({a:[],b:['b1','b2'],c:['c1','c2','c3']})[rule]}
  assert.deepEqual(await executeSigmaUniform(compileSigmaUniform('a||b||c',['||']),callback),['b1','b2'])
  assert.deepEqual(observed,['a','b'])
  assert.deepEqual(await executeSigmaUniform(compileSigmaUniform('a&&b&&c',['&&']),callback),['b1','b2','c1','c2','c3'])
  // Reference JSoup getElements retains the first empty column; JSON/XPath
  // list modes discard it. No actual source or address is evaluated.
  assert.deepEqual(zipSigmaColumns([[],['b1','b2'],['c1','c2','c3']],'preserve'),[])
  assert.deepEqual(zipSigmaColumns([[],['b1','b2'],['c1','c2','c3']],'skip'),['b1','c1','b2','c2'])
  assert.deepEqual(await executeSigmaUniform(compileSigmaUniform('b%%c',['%%']),callback),['b1','c1','b2','c2'])
})

test('compound JSON predicates are explicit ordinary-data opt-in only',()=>{
  const data={items:[{active:true,n:8,name:'A'},{active:false,n:10,name:'B'},{active:true,n:1,name:'C'}]}
  const rule='$.items[?(@.active==true && (@.n>=8 || @.name=="C"))].name'
  assert.deepEqual(jsonPath(data,rule,{logicalFilters:true}),['A','C'])
  assert.equal(jsonPath(data,rule),'')
  assert.throws(()=>jsonPath(data,rule,{logicalFilters:true,requirePath:true,strict:true}))
  assert.throws(()=>jsonPath(data,'$.items[?(@.active==true && test())].name',{logicalFilters:true,strict:true}))
})

test('reference text replacement handles common flags and first match without executing templates',()=>{
  assert.equal(purify('aBc ABC','##(?i)abc##X'),'X X')
  assert.equal(purify('prefix item12 item34','##item(\\d+)##N$1###'),'N12')
  assert.equal(purify('not a matching value','##item(\\d+)##N$1###'),'')
  assert.equal(purify('item12','##item(\\d+)##[$0]/$1'),'[item12]/12')
  assert.equal(purify('item12','##item(?<num>\\d+)##N${num}'),'N12')
  assert.equal(purify('item12','##item(\\d+)##$12'),'122')
  assert.equal(purify('item12','##item(\\d+)##\\$1'),'$1')
  assert.equal(purify('item12','##item(\\d+)##$0###'),'item12')
  assert.deepEqual(splitRuleRegex('tag.a@text{{value##inside}}##old##new'),['tag.a@text{{value##inside}}','old','new'])
})

test('source contexts isolate books and sibling rows while preserving a bounded same-book scope',()=>{
  const a={bookSourceUrl:'https://fixture.invalid',bookSourceName:'A'}
  const b={bookSourceUrl:'https://fixture.invalid',bookSourceName:'B'}
  const first=ctxOf(a,{bookUrl:'one'})
  first.rt.state.variable='source A'
  first.book.values.note='book one'
  first.vars=new Map([['k','root']])
  assert.equal(ctxOf(a,{bookUrl:'one'}).book.values.note,'book one')
  assert.equal(ctxOf(a,{bookUrl:'two'}).book.values.note,undefined)
  assert.equal(ctxOf(b,{bookUrl:'one'}).rt.state.variable,'')
  const row=rowContext(first),other=rowContext(first)
  row.rt.state.variable='row'
  row.book.values.note='row note'
  row.vars.set('k','row')
  row.chapter.values.note='chapter'
  assert.equal(other.rt.state.variable,'source A')
  assert.equal(first.book.values.note,'book one')
  assert.equal(other.vars.get('k'),'root')
  assert.equal(other.chapter.values.note,undefined)
  for(let i=0;i<40;i++)ctxOf(a,{bookUrl:'book-'+i})
  assert.equal(first.rt.books.size,32)
  assert.equal(ctxOf(a,{bookUrl:'one'}).book.values.note,undefined)
})
test('typed row serialization retains JSON scalars; malformed or over-budget payloads cannot populate a typed row',()=>{
  const root={name:'测试',zero:0,ok:false,empty:''}
  const row=rowContext(ctxOf({bookSourceUrl:'https://fixture.invalid',bookSourceName:'test'}))
  assert.deepEqual(typedRuleValue(row,root,jsInput(root)),root)
  assert.equal(typedRuleValue(row,root,'[1,2]'),undefined)
  assert.equal(typedRuleValue(row,root,'invalid'),undefined)
  const oversized={name:'字'.repeat(24000)}
  assert.equal(typedRuleValue(row,oversized,jsInput(oversized)),undefined)
})
test('element message budget rejects incomplete trees instead of silently truncating',()=>{
  const node={nodeType:1,tagName:'DIV',attributes:[],childNodes:[{nodeType:3,textContent:'样例'}]}
  assert.equal(serializeElements([node])[0].tag,'div')
  assert.throws(()=>serializeElements(Array.from({length:6001},()=> 'text')),/未能完整解析/)
  let deep={nodeType:3,textContent:'text'}
  for(let i=0;i<66;i++)deep={nodeType:1,tagName:'DIV',attributes:[],childNodes:[deep]}
  assert.throws(()=>serializeElements([deep]),/未能完整解析/)
})


test('reference JSON/XPath text grouping splits all first-operator occurrences and short-circuits each subgroup',()=>{
  const seen=[]
  const evaluate=rule=>{seen.push(rule);return ({a:'A',b:'B',c:'C',d:'D',empty:''})[rule]}
  const plan=compileSigmaTextTree('a&&b||c&&d',()=>true)
  assert.equal(executeSigmaTextTree(plan,evaluate),'A\nB\nD')
  assert.deepEqual(seen,['a','b','d'])
  seen.length=0
  assert.equal(executeSigmaTextTree(compileSigmaTextTree('empty||b&&c||d',()=>true),evaluate),'B\nC')
  assert.deepEqual(seen,['empty','b','c'])
  for(const rule of ['a&&b%%c','a||b@js:result','a&&b{{x}}','a&&b[','a&&','a&&b##x'])assert.equal(compileSigmaTextTree(rule,()=>true),undefined)
  assert.equal(compileSigmaTextTree('a&&b',p=>p==='a'),undefined)
})


test('XPath static text union preserves original operand order, duplicate matches and quoted pipes',()=>{
  const rule='@xpath://p[contains(text(),"甲|乙")]/text() | //p[2]/text() | //p[2]/text()'
  const parts=['//p[contains(text(),"甲|乙")]/text()','//p[2]/text()','//p[2]/text()']
  assert.deepEqual(splitSigmaXPathTextUnion(rule),parts)
  assert.equal(evaluateSigmaXPathText(rule,part=>part===parts[0]?['甲|乙']:['丙']),'甲|乙\n丙\n丙')
  for(const bad of ['//a/@href | //a/@href','//a | //b','//a/text() || //b/text()','//a[bad/text() | //b/text()','//a/text()@js:result | //b/text()'])assert.equal(splitSigmaXPathTextUnion(bad),undefined)
})

test('XPath metadata compatibility calls the existing evaluator interface only on ordered text operands',()=>{
  const calls=[]
  const rows={'//a[2]/text()':['乙'],'//a[1]/text()':['甲'],'//empty/text()':[],'//last/text()':['末']}
  // Stub native Document.evaluate's result shape; this exercises the actual
  // compatibility and existing evaluator plumbing, not a real browser XPath.
  const doc={evaluate(rule){calls.push(rule);const nodes=(rows[rule]??[]).map(textContent=>({nodeType:3,textContent}));let i=0;return {resultType:4,iterateNext:()=>nodes[i++]??null}}}
  const root={ownerDocument:doc}
  assert.equal(resolveSigmaXPathMetadata(root,'@xpath://a[2]/text() | //a[1]/text() | //a[1]/text()'),'乙\n甲\n甲')
  assert.deepEqual(calls,['//a[2]/text()','//a[1]/text()','//a[1]/text()'])
  calls.length=0
  assert.equal(resolveSigmaXPathMetadata(root,'@xpath://a[2]/text()&&//a[1]/text()||//empty/text()&&//last/text()'),'乙\n甲\n末')
  assert.deepEqual(calls,['//a[2]/text()','//a[1]/text()','//last/text()'])
  calls.length=0
  assert.equal(resolveSigmaXPathMetadata(root,'@xpath://a/@href | //b/@href'),undefined)
  assert.deepEqual(calls,[])
})


test('XPath ordinary text chapter layout uses the existing formatter only for bounded element results',()=>{
  const calls=[]
  const root={ownerDocument:{evaluate(rule){calls.push(rule);let n=0;return {resultType:4,iterateNext:()=>n++===0?{nodeType:1,outerHTML:'<div><p>甲</p><p>乙</p></div>'}:null}}}}
  assert.equal(resolveSigmaXPathElementLayout(root,'@xpath://div',input=>input),'<div><p>甲</p><p>乙</p></div>')
  assert.equal(resolveSigmaXPathElementLayout(root,'@xpath://div/@href',()=>{throw Error('must not format address')}),undefined)
  assert.equal(resolveSigmaXPathElementLayout(root,'@xpath://div/text()',()=>{throw Error('must not format text node')}),undefined)
  assert.equal(resolveSigmaXPathElementLayout(root,'@xpath://div | //p',()=>{throw Error('must not expand union element list')}),undefined)
  assert.deepEqual(calls,['//div'])
})
