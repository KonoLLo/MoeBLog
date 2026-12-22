import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readBackup,importBackup} from '../web/src/lib/readerBackup.ts'

function storage(){
  const values = new Map()
  return {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}
}
for(const kind of ['book','comic']){
  test(kind+' 备份可跨浏览器合并，重复导入不覆盖本机进度',()=>{
    const source=storage(), target=storage()
    const prefix='moe.shelf.'+kind
    const item={source:'1',id:'abc',title:'一本书',sub:'test'}
    const id=JSON.stringify(['1','abc'])
    source.setItem(prefix,JSON.stringify([item]))
    source.setItem(prefix+'.pos',JSON.stringify({[id]:0.1}))
    const progress=kind==='book'?{srcIndex:0,bookUrl:'abc',chapter:'第一章'}:{sourceKey:'1',comicId:'abc',ep:'第一话'}
    source.setItem('moehub_'+kind+'_progress',JSON.stringify({[id]:{...progress,at:1,title:item.title}}))
    const snapshot=readBackup(kind,source)
    const raw=JSON.stringify(snapshot)
    importBackup(kind,raw,target)
    assert.deepEqual(readBackup(kind,target),snapshot)
    target.setItem(prefix+'.pos',JSON.stringify({[id]:0.9}))
    importBackup(kind,raw,target)
    assert.equal(readBackup(kind,target).positions[id],0.9)
    assert.equal(readBackup(kind,target).items.length,1)
    assert.throws(()=>importBackup(kind==='book'?'comic':'book',raw,target))
    assert.throws(()=>importBackup(kind,JSON.stringify({...snapshot,items:[null]}),target))
    const fail=storage()
    const save=fail.setItem
    fail.setItem=(k,v)=>{if(k.endsWith('.pos'))throw Error();save(k,v)}
    assert.throws(()=>importBackup(kind,raw,fail))
    assert.equal(fail.getItem(prefix),null)
  })
}
