import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {spreadStart,spreadEnd,adjacentSpread,coverRetainedIndices} from '../web/src/lib/comicReading.ts'

test('双页首页单图以原图索引统一首尾、恢复、正反相邻，从不跳图或重复',()=>{
  for(let length=1;length<=275;length++)for(const count of [1,2])for(const solo of [false,true]){
    const seen=[]
    let previous=-1
    for(let start=0;start<length;start=adjacentSpread(start,length,count,1,solo)){
      assert.equal(adjacentSpread(start,length,count,-1,solo),previous)
      const end=spreadEnd(start,length,count,solo)
      for(let i=start;i<end;i++){
        seen.push(i)
        assert.equal(spreadStart(i,length,count,solo),start)
      }
      previous=start
    }
    assert.deepEqual(seen,Array.from({length},(_,i)=>i))
  }
  assert.equal(spreadStart(-1,0,2,true),0)
  assert.equal(spreadEnd(0,0,2,true),0)
  assert.equal(spreadEnd(0,274,2,true),1)
  assert.equal(spreadStart(273,274,2,true),273)
  assert.equal(spreadEnd(273,274,2,true),274)
  assert.equal(spreadStart(4,5,2,true),3)
  assert.equal(spreadEnd(3,5,2,true),5)
  // Same anchor is contained in both regroupings, no repeated-switch drift.
  for(let i=0;i<274;i++)for(const solo of [false,true]){
    const first=spreadStart(i,274,2,solo)
    assert.ok(first<=i&&spreadEnd(first,274,2,solo)>i)
  }
})
test('单图设置重排只保留两个当前+下一屏范围内已解码图，最多五张',()=>{
  for(let len=1;len<=275;len++)for(let anchor=0;anchor<len;anchor++){
    const allDecoded=Array.from({length:len},(_,i)=>i)
    const retained=coverRetainedIndices(anchor,len,allDecoded)
    assert.ok(retained.length<=5)
    for(const solo of [false,true]){
      let start=spreadStart(anchor,len,2,solo)
      let end=spreadEnd(spreadEnd(start,len,2,solo),len,2,solo)
      for(let i=start;i<end;i++)assert.ok(retained.includes(i))
    }
    const subset=allDecoded.filter(i=>i%2===0)
    assert.deepEqual(coverRetainedIndices(anchor,len,subset),retained.filter(i=>i%2===0))
  }
  assert.deepEqual(coverRetainedIndices(2,274,[2,3,4,5]),[2,3,4,5])
  assert.deepEqual(coverRetainedIndices(0,274,[0,1,2,3,4,5]),[0,1,2,3])
})


test('结束默认分组的临时保留但不换页时，复用实际解码就绪状态，保留原预取闸门',()=>{
  const source=readFileSync(new URL('../web/src/views/ComicView.vue',import.meta.url),'utf8')
  const body=source.slice(source.indexOf('function clearCoverTransition()'),source.indexOf('const decodedReaderPages',source.indexOf('function clearCoverTransition()')))
  const scope={coverAnchor:{value:137},coverRetained:{value:[136,137,138,139,140]},singleCover:{value:false},
    rprefs:{pages:2},readyPages:new Set([135]),page:{value:136},images:{value:Array(274)},
    spreadEnd,decodedReaderPages:new Set([136,137,140])}
  vm.runInNewContext(body+';clearCoverTransition()',scope)
  assert.equal(scope.coverAnchor.value,null)
  assert.equal(scope.coverRetained.value.length,0)
  assert.deepEqual([...scope.readyPages],[136,137])
})
