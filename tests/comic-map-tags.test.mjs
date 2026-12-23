import test from 'node:test'
import assert from 'node:assert/strict'
import {reactive} from 'vue'
import {comicMapTagEntries} from '../web/src/lib/comicMapTags.ts'
test('structured-cloned reactive Map tags preserve own string list data without object-key construction',()=>{
  const map=reactive(structuredClone(new Map([['author',['A','A']],['__proto__',['literal']],['genre',['B']]])))
  assert.deepEqual(comicMapTagEntries(map),[['author',['A','A']],['__proto__',['literal']],['genre',['B']]])
  assert.equal(Object.prototype.literal,undefined)
  assert.equal(comicMapTagEntries({author:['A']}),null,'ordinary object route unchanged')
  let touched=0
  const getter=Object.defineProperty([],0,{get(){touched++;return 'x'}})
  const m=new Map([['valid',['A']]])
  Object.defineProperty(m,'entries',{get(){touched++;throw Error('never')}})
  assert.deepEqual(comicMapTagEntries(m),[['valid',['A']]])
  for(const bad of [new Map([[{},['A']]]),new Map([['A','text']]),new Map([['A',[{}]]]),new Map([['A',getter]]),
    new Map([['A',Array(257).fill('A')]]),new Map(Array.from({length:129},(_,i)=>['g'+i,[]])),
    new Map([['A',['x'.repeat(2049)]]])]) assert.deepEqual(comicMapTagEntries(bad),[])
  assert.equal(touched,0)
})
