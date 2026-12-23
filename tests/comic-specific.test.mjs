import test from 'node:test'
import assert from 'node:assert/strict'
import {comicSpecificKey,getComicSpecific,setComicSpecific,COMIC_SPECIFIC_KEY,COMIC_SPECIFIC_LIMIT} from '../web/src/lib/comicSpecificPrefs.ts'
const fakeStorage=()=>{let raw=null;return{getItem(key){assert.equal(key,COMIC_SPECIFIC_KEY);return raw},setItem(key,value){assert.equal(key,COMIC_SPECIFIC_KEY);raw=value}}}
test('作品摘要同名不同源隔离；未知或凭据源不产生摘要、不记录原始ID',async()=>{
  const a=await comicSpecificKey('test-a','same',true,true), b=await comicSpecificKey('test-b','same',true,true)
  assert.match(a,/^[a-f0-9]{64}$/);assert.notEqual(a,b)
  assert.equal(await comicSpecificKey('test-a','same',true,true),a)
  assert.equal(await comicSpecificKey('a','b',false,true),null)
  assert.equal(await comicSpecificKey('a','b',true,false),null)
  assert.equal(await comicSpecificKey('a','x'.repeat(513),true,true),null)
  const store=fakeStorage()
  assert.equal(getComicSpecific(store,a),undefined)
  setComicSpecific(store,a,{})
  setComicSpecific(store,a,{pages:2,rtl:true,singleCover:true})
  setComicSpecific(store,a,{zoom:120})
  setComicSpecific(store,b,{pages:0})
  assert.deepEqual(getComicSpecific(store,a),{pages:2,rtl:true,singleCover:true,zoom:120})
  assert.deepEqual(getComicSpecific(store,b),{pages:0})
  assert.doesNotMatch(store.getItem(COMIC_SPECIFIC_KEY),/test-a|same/)
  setComicSpecific(store,a,null)
  assert.equal(getComicSpecific(store,a),undefined)
  assert.deepEqual(getComicSpecific(store,b),{pages:0})
})
test('坏字段、原型、类型、非法数值和重复条目严格拒绝，不破坏其余记录',()=>{
  const store=fakeStorage(),key='a'.repeat(64)
  setComicSpecific(store,key,{pages:1})
  const clean=store.getItem(COMIC_SPECIFIC_KEY)
  for(const patch of [{zoom:101},{pages:4},{rtl:'false'},{width:10},{gap:7},{secret:'abc'},JSON.parse('{"__proto__":{"pages":0}}')]){
    assert.throws(()=>setComicSpecific(store,key,patch));assert.equal(store.getItem(COMIC_SPECIFIC_KEY),clean)
  }
  for(const raw of ['bad','x'.repeat(32769),JSON.stringify([{key,patch:{x:1}}]),JSON.stringify([{key,patch:{}},{key,patch:{}}])]){
    store.setItem(COMIC_SPECIFIC_KEY,raw)
    assert.throws(()=>getComicSpecific(store,key));assert.throws(()=>setComicSpecific(store,key,{}))
    assert.equal(store.getItem(COMIC_SPECIFIC_KEY),raw)
  }
})
test('存储容量上限、显式清除、写失败不会假装成功',()=>{
  const store=fakeStorage()
  for(let i=0;i<COMIC_SPECIFIC_LIMIT;i++)setComicSpecific(store,i.toString(16).padStart(64,'0'),{pages:0})
  const full=store.getItem(COMIC_SPECIFIC_KEY),extra='f'.repeat(64)
  assert.throws(()=>setComicSpecific(store,extra,{}));assert.equal(store.getItem(COMIC_SPECIFIC_KEY),full)
  setComicSpecific(store,'0'.repeat(64),null)
  setComicSpecific(store,extra,{pages:2})
  assert.deepEqual(getComicSpecific(store,extra),{pages:2})
  assert.throws(()=>setComicSpecific({getItem:store.getItem,setItem(){throw Error('QuotaExceeded')}},extra,{pages:1}))
  assert.deepEqual(getComicSpecific(store,extra),{pages:2})
})
