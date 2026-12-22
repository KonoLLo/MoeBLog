import * as addresses from '../web/src/lib/legadoAddress.ts'
import { shencouCover } from '../web/src/lib/shencouCover.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { jsonPath, combine, xpath, isXPathRule, readIndexes } from '../web/src/lib/legadoRules.ts'
test('路径支持切片、递归、过滤及通配，拒绝执行脚本', () => {
  const root = {
    data: [
      { id: 0, price: 2 },
      { id: 1, price: 3 },
    ],
  }
  assert.deepEqual(jsonPath(root, '$.data[*].id'), [0, 1])
  assert.deepEqual(jsonPath(root, '$..id'), [0, 1])
  assert.deepEqual(jsonPath(root, '$.data[?(@.price>=3)].id'), [1])
  assert.deepEqual(jsonPath(root, '$.data[0:1].id'), [0])
  assert.equal(jsonPath(root, '$.data[-1].id'), 1)
  assert.equal(jsonPath(root, '$.data[-3].id'), '')
  assert.equal(jsonPath(root, '$.data[?(evil())]'), '')
  assert.equal(jsonPath(root, '$.constructor'), '')
})
test('JSON 数组多下标保留指定顺序，忽略越界项并区分带逗号的字段名', () => {
  const root = { rows: [{ id: 0 }, { id: 1 }, { id: 2 }], '0,1': '字段' }
  assert.deepEqual(jsonPath(root, '$.rows[-1, 0, 8].id'), [2, 0])
  assert.equal(jsonPath(root, "$['0,1']"), '字段')
})

test('组合符保持引号和括号中的原文', () => {
  assert.deepEqual(combine('[class="a||b"]@text||a@title'), {
    left: '[class="a||b"]@text',
    right: 'a@title',
    op: '||',
  })
})

test('并行提取书目时每行的 @put 和 @get 独立', async () => {
  const { readFileSync } = await import('node:fs')
  const { runInNewContext } = await import('node:vm')
  const ts = await import('typescript')
  const text = readFileSync(new URL('../web/src/lib/bookSource.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(text + '\nexport { pickBooks }', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  runInNewContext(outputText, {
    exports, URL,
    require: (name) => (name === './shencouCover' ? { shencouCover } : name === './legadoRules' ? { jsonPath, combine, xpath, isXPathRule, readIndexes } : name === './legadoAddress' ? addresses : {}),
  })
  const rows = await exports.pickBooks(
    { src: {}, rt: { state: { variable: '', loginHeader: '', loginInfo: {} }, books: new Map() }, book: { type: 8, values: {} } },
    [
      { id: 'one', name: '甲' },
      { id: 'two', name: '乙' },
    ],
    {
      name: '@put:{"key":"$.id"}$.name',
      bookUrl: '@get:{key}',
    },
    'https://example.org',
  )
  assert.deepEqual(
    Array.from(rows, (x) => x.url),
    ['https://example.org/one', 'https://example.org/two'],
  )
})

test('复杂 JSONPath：带方括号、引号、逗号的字段，属性联合及递归',()=>{
  const root={"a]b":{'"quoted"':'yes'},'a,b':1,'b.c':2,'旧 字段':3,rows:[{'key]':4},{'key]':5}]}
  assert.equal(jsonPath(root,'$["a]b"]["\\"quoted\\""]'),'yes')
  assert.deepEqual(jsonPath(root,"$['a,b','b.c']"),[1,2])
  assert.deepEqual(jsonPath(root,"$..['key]']"),[4,5])
  assert.equal(jsonPath(root,'$.旧 字段'),3)
  assert.equal(jsonPath(root,"$['a,b']"),1)
  assert.equal(jsonPath({"a'quote":7},"$['a\\'quote']"),7)
  assert.equal(jsonPath(root,"$['unterminated]"),'')
})
test('复杂 JSONPath：正负步长、倒序切片和过滤器中的引号/嵌套字段',()=>{
  const root={rows:[0,1,2,3,4,5],data:[
    {x:{'name]':'a]b',price:1},name:'甲'},
    {x:{'name]':'z',price:3},name:'乙'},
    {x:{'name]':'a]b',price:5},name:'丙'},
  ]}
  assert.deepEqual(jsonPath(root,'$.rows[1:5:2]'),[1,3])
  assert.deepEqual(jsonPath(root,'$.rows[::-1]'),[5,4,3,2,1,0])
  assert.deepEqual(jsonPath(root,'$.rows[-1:0:-2]'),[5,3,1])
  assert.deepEqual(jsonPath(root,'$.rows[100:-100:-2]'),[5,3,1])
  assert.deepEqual(jsonPath(root,'$.rows[?(@>=4)]'),[4,5])
  assert.deepEqual(jsonPath(root,"$.data[?(@.x['name]']=='a]b')].name"),['甲','丙'])
  assert.deepEqual(jsonPath(root,'$.data[?(@.x.price>=3)].name'),['乙','丙'])
  assert.equal(jsonPath(root,'$.rows[::0]'),'')
  assert.equal(jsonPath(root,'$.data[?(@.x.price>=3||evil())]'),'')
})
test('JSONPath 大数据预算到达时完整失败而非反复遍历或返回部分结果',()=>{
  assert.equal(jsonPath({items:Array.from({length:60000},(_,i)=>({id:i}))},'$.items[*].id'),'')
  assert.equal(jsonPath({a:1},'$'+'.a'.repeat(129)),'')
})

test('XPath 识别绝对路径、相对路径、轴语法，不误判 CSS 伪元素；失败可回退',()=>{
  for(const expr of ['/html/body/a','./div/a','../a','//a','ancestor::section','following-sibling::p','@xpath:normalize-space(//h1)'])assert.equal(isXPathRule(expr),true,expr)
  for(const expr of ['div::before','a[href]','.class','@css:a'])assert.equal(isXPathRule(expr),false,expr)
  const node={nodeName:'a',textContent:'标题'}
  const seen=[]
  const root={ownerDocument:{evaluate:(expr,ctx)=>{
    seen.push({expr,ctx})
    if(expr==='invalid')throw Error('bad expression')
    if(expr.startsWith('normalize-space'))return {resultType:2,stringValue:'标题'}
    let index=0;return {resultType:4,iterateNext:()=>index++===0?node:null}
  }}}
  assert.deepEqual(xpath(root,'/html/body/a'),[node])
  assert.deepEqual(xpath(root,'@xpath:normalize-space(//h1)'),['标题'])
  assert.deepEqual(xpath(root,'@xpath:invalid'),[])
  assert.equal(seen[0].ctx,root)
  assert.deepEqual(xpath({},'//a'),[])
  assert.throws(()=>xpath({ownerDocument:{evaluate:()=>({resultType:4,iterateNext:()=>node})}},'//a'),/无法完整解析/)
})
