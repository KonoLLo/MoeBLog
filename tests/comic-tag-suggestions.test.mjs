import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { comicTagSuggestions } from '../web/src/lib/comicTagSuggestions.ts'

test('本地原创漫画标签建议只匹配当前最后一词，不触发搜索且保持文本上限', () => {
  assert.deepEqual(comicTagSuggestions('fan'),[{value:'fantasy ',label:'fantasy',detail:'奇幻'}])
  assert.deepEqual(comicTagSuggestions('故事 运'),[{value:'故事 sports ',label:'sports',detail:'运动'}])
  assert.deepEqual(comicTagSuggestions('FAN'),[{value:'fantasy ',label:'fantasy',detail:'奇幻'}])
  for (const invalid of ['', 'f', 'fantasy ', 'fantasy','other:fan','https://fan','\u0000fan','a'.repeat(41)]) {
    assert.deepEqual(comicTagSuggestions(invalid),[])
  }
  assert.deepEqual(comicTagSuggestions('abcdefghijklmnopqrstuvwxzyabcdefghij fan'),[])
  assert.ok(comicTagSuggestions('sci').length<=6)
})
test('源开关只接受自有静态 true，不调用 getter、不继承设置', () => {
  const code=readFileSync(new URL('../public/workers/venera-worker.js',import.meta.url),'utf8')
  const fn=code.slice(code.indexOf('function sourceTagSuggestions('), code.indexOf('function sourceImageModes('))
  const {sourceTagSuggestions:enabled}=vm.runInNewContext(fn+';({sourceTagSuggestions})')
  assert.equal(enabled({search:{enableTagsSuggestions:true}}),true)
  for(const value of [false, 'true', 1, null, undefined])assert.equal(enabled({search:{enableTagsSuggestions:value}}),false)
  let called=0
  const top=Object.defineProperty({},'search',{get(){called++;return {enableTagsSuggestions:true}}})
  const inner={search:Object.defineProperty({},'enableTagsSuggestions',{get(){called++;return true}})}
  assert.equal(enabled(top),false)
  assert.equal(enabled(inner),false)
  assert.equal(enabled({search:Object.create({enableTagsSuggestions:true})}),false)
  assert.equal(called,0)
})
