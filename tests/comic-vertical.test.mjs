import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import ts from 'typescript'
import { readFileSync } from 'node:fs'
import { verticalPageFits,verticalSwipeStep,swipeStep } from '../web/src/lib/comicReading.ts'
const rect=(left,top,width,height)=>({left,top,width,height,right:left+width,bottom:top+height})
const fits=()=>({width:390,height:844,scale:1,offsetLeft:0,offsetTop:0,scrollWidth:390,scrollHeight:844,
  scrollLeft:0,scrollTop:0,image:rect(60,120,270,540),container:rect(12,52,366,730)})
test('真实可视fit判定对长图、溢出、滚动、缩放、可视偏移、无效几何严格拒绝',()=>{
  assert.equal(verticalPageFits(fits()),true)
  for(const patch of [
    {scale:1.2},{scrollHeight:900},{scrollWidth:600},{scrollTop:20},{scrollTop:-5},{scrollLeft:10},
    {offsetTop:10},{offsetLeft:10},{height:500},{width:0},{scrollHeight:0},
    {image:rect(60,120,270,900)},{image:rect(60,10,270,540)},{image:rect(60,120,0,0)},
    {container:rect(12,52,366,900)},{scale:NaN}
  ]) assert.equal(verticalPageFits({...fits(),...patch}),false,JSON.stringify(patch))
})
test('竖向翻页手势只接收主竖轴有效短时滑动，旧横向行为保留',()=>{
  assert.equal(verticalSwipeStep(10,-160,200,844),1)
  assert.equal(verticalSwipeStep(10,160,200,844),-1)
  for(const [dx,dy,ms,h] of [[150,10,200,844],[90,120,200,844],[0,30,200,844],[0,160,700,844],[0,160,-1,844],[0,160,200,0],[NaN,160,200,844]])
    assert.equal(verticalSwipeStep(dx,dy,ms,h),0)
  assert.equal(swipeStep(-150,10,200,390,false),1)
  assert.equal(swipeStep(-150,10,200,390,true),-1)
  assert.equal(swipeStep(10,-150,200,390,false),0)
})
test('竖向点按只在启用状态走上下轴、忽略RTL，关闭侧点只显隐',()=>{
  const source=readFileSync(new URL('../web/src/views/ComicView.vue',import.meta.url),'utf8')
  const fn=source.slice(source.indexOf('function comicTap('),source.indexOf('let swipe:',source.indexOf('function comicTap(')))
  let active=true,axis
  const turns=[],scope={tocOpen:{value:false},setOpen:{value:false},ignoreClickUntil:0,
    rprefs:{pages:1,zoom:100,rtl:true},chromeVisible:{value:true},tapToTurnPages:{value:true},
    verticalGestureActive:()=>active,tapZone:(event,vertical)=>{axis=vertical;return event.zone},goPage:n=>turns.push(n)}
  const tap=vm.runInNewContext(ts.transpile(fn,{target:ts.ScriptTarget.ES2022})+';comicTap',scope)
  tap({zone:1,timeStamp:1});assert.equal(axis,true);assert.deepEqual(turns,[1])
  tap({zone:-1,timeStamp:2});assert.deepEqual(turns,[1,-1])
  scope.tapToTurnPages.value=false;tap({zone:1,timeStamp:3});assert.equal(scope.chromeVisible.value,false);assert.deepEqual(turns,[1,-1])
  active=false;scope.tapToTurnPages.value=true;tap({zone:1,timeStamp:4});assert.equal(axis,false);assert.deepEqual(turns,[1,-1,-1])
})
