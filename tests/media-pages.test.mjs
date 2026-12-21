import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mediaPages} from '../web/src/lib/mediaPages.ts'
import {choose} from '../web/src/lib/discoveryRows.ts'

test('每批 20 条时按 18 条翻页，回翻不丢余项',async()=>{
  const read=mediaPages(String)
  const data=Array.from({length:43},(_,i)=>i+1)
  const requests=[]
  const show=page=>read(page,new AbortController().signal,async n=>{
    requests.push(n)
    return {items:data.slice((n-1)*20,n*20),more:n<3}
  })
  const a=await show(1),b=await show(2),c=await show(3)
  assert.deepEqual([a.items.length,b.items.length,c.items.length],[18,18,7])
  assert.deepEqual([...a.items,...b.items,...c.items],data)
  assert.equal(c.more,false)
  assert.deepEqual((await show(2)).items,b.items)
  assert.deepEqual(requests,[1,2,3])
})

test('源站重复返回相同内容时去重并停止',async()=>{
  const read=mediaPages(String)
  let requests=0
  const result=await read(1,new AbortController().signal,async()=>{
    requests++
    return {items:[1,1,2],more:true}
  })
  assert.deepEqual(result,{items:[1,2],more:false})
  assert.equal(requests,2)
})

test('书源分类保留原名，显式榜单和更新分开',()=>{
  const rows=choose(['校园','月票榜','新书上架'],String)
  assert.deepEqual(rows.map(x=>[x.title,x.ranked]),[['新书上架',false],['月票榜',true]])
  assert.equal(choose(['总点击榜'],String)[0].ranked,true)
  assert.equal(choose(['编辑推荐'],String)[0].ranked,false)
  assert.equal(choose(['即時熱門'],String,()=>true)[0].ranked,true)
})
