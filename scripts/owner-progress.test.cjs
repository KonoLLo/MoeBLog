const assert = require('node:assert/strict')
const { test, after } = require('node:test')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { parseHTML } = require('linkedom')
const { window, document } = parseHTML('<html><body><div id="app"></div></body></html>')
Object.assign(globalThis,{ window,document,HTMLElement:window.HTMLElement,Element:window.Element,SVGElement:window.SVGElement,Node:window.Node })
const local = new Map([['moehub_book_progress','guest-history']])
globalThis.localStorage={getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)}
const dir=mkdtempSync(join(tmpdir(),'moeblog-owner-progress-'))
after(()=>rmSync(dir,{recursive:true,force:true}))
const outfile=join(dir,'fixture.cjs')
const root=join(__dirname,'../web/src')
require('esbuild').buildSync({
  stdin:{contents:`export {useOwnerProgress} from './lib/ownerProgress'; export {createApp,h,nextTick} from 'vue';`,resolveDir:root},
  outfile,bundle:true,platform:'node',format:'cjs',logLevel:'silent',
})
const { useOwnerProgress,createApp,h,nextTick }=require(outfile)
const record={slot:'recent',key:'book',value:{title:'Private fixture'},at:1}
let owner=false,generation=0,rows=[],calls=[]
globalThis.fetch=async (path,init={})=>{
  assert.equal(path,'/api/media-progress/book')
  calls.push({method:init.method||'GET',body:init.body})
  if(!owner)return Response.json({error:'需要登录'},{status:401})
  if(!init.method)return Response.json({generation,rows})
  const body=JSON.parse(init.body)
  assert.equal(body.generation,generation)
  if(body.op==='clear'){generation++;rows=[];return Response.json({generation,ok:true})}
  for(const change of body.rows)rows=[{...change,at:Date.now()},...rows.filter(r=>r.slot!==change.slot||r.key!==change.key)]
  return Response.json({generation,ok:true})
}
async function mount() {
  let state
  const app=createApp({setup(){state=useOwnerProgress('book');return()=>h('div')}})
  app.mount(document.querySelector('#app'))
  await state.ready
  return {state,app}
}
test('guest never sends reading history to owner endpoint',async()=>{
  owner=false; calls=[]
  const {state,app}=await mount()
  try{
    assert.equal(state.mode.value,'guest')
    state.rememberRecent('guest',{title:'guest'})
    state.rememberPosition('guest-chapter',.5)
    await state.flush()
    assert.equal(calls.length,1)
    assert.equal(local.get('moehub_book_progress'),'guest-history')
  }finally{app.unmount()}
})
test('owner reads and updates private in-memory history, clear and logout hide it',async()=>{
  owner=true;rows=[record];generation=0;calls=[]
  const {state,app}=await mount()
  try{
    assert.equal(state.active.value,true)
    assert.equal(state.recent.value.book.title,'Private fixture')
    state.rememberRecent('new',{title:'New private fixture'})
    state.rememberPosition('chapter',.8)
    await state.flush()
    assert.equal(rows.find(r=>r.slot==='position').value,.8)
    assert.equal(state.recent.value.new.title,'New private fixture')
    assert.equal(local.get('moehub_book_progress'),'guest-history')
    assert.equal(await state.clear(),true)
    assert.deepEqual(rows,[])
    assert.deepEqual(state.recent.value,{})
    assert.deepEqual(state.positions.value,{})
    rows=[record];await state.refresh();assert.equal(state.recent.value.book.title,'Private fixture')
    owner=false;await state.refresh();await nextTick()
    assert.equal(state.active.value,false)
    assert.deepEqual(state.recent.value,{})
    assert.deepEqual(state.positions.value,{})
    assert.equal(local.get('moehub_book_progress'),'guest-history')
  }finally{app.unmount()}
})
