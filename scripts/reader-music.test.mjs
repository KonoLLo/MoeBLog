import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const require=createRequire(import.meta.url)
const dir=mkdtempSync(join(tmpdir(),'moeblog-reader-music-'))
after(()=>rmSync(dir,{recursive:true,force:true}))
const root=fileURLToPath(new URL('../web/src/',import.meta.url))
execFileSync(process.execPath,[
  require.resolve('typescript/bin/tsc'),'--target','ES2022','--module','commonjs','--strict','--skipLibCheck',
  '--rootDir',root,'--outDir',dir,join(root,'lib/readerBackup.ts'),join(root,'music/timing.ts'),
],{stdio:'inherit'})
const {readBackup,importBackup}=require(join(dir,'lib/readerBackup.js'))
const {parseLrc,seekSeconds,sliderRatio}=require(join(dir,'music/timing.js'))

function storage(initial={}, failOnKey) {
  const data=new Map(Object.entries(initial))
  return {
    data,
    getItem:key=>data.get(key)??null,
    setItem(key,value){if(key===failOnKey)throw Error('fixture capacity exceeded');data.set(key,value)},
    removeItem:key=>data.delete(key),
  }
}
const book={source:'fixture',id:'001',title:'本地小说',sub:''}
const position=JSON.stringify(['fixture','001'])
const backup=(overrides={})=>JSON.stringify({
  version:1,kind:'book',items:[book],positions:{[position]:.6},
  history:{'fixture-history':{bookUrl:'https://fixture.invalid/chapter',chapter:'第一章',srcIndex:0,at:10,title:'本地小说'}},
  ...overrides,
})

test('book backup merges into empty storage and preserves position/history',()=>{
  const s=storage()
  importBackup('book',backup(),s)
  const data=readBackup('book',s)
  assert.equal(data.items.length,1)
  assert.equal(data.positions[position],.6)
  assert.equal(data.history['fixture-history'].chapter,'第一章')
})
test('import keeps local duplicate shelf items and local reading positions',()=>{
  const local={...book,title:'本地编辑内容'}
  const s=storage({'moe.shelf.book':JSON.stringify([local]),'moe.shelf.book.pos':JSON.stringify({[position]:.8})})
  importBackup('book',backup(),s)
  const data=readBackup('book',s)
  assert.equal(data.items.length,1)
  assert.equal(data.items[0].title,local.title)
  assert.equal(data.positions[position],.8)
})
test('invalid-position import does not modify any existing data',()=>{
  const s=storage({'moe.shelf.book':JSON.stringify([book])})
  const before=[...s.data]
  assert.throws(()=>importBackup('book',backup({positions:{[position]:-1}}),s))
  assert.deepEqual([...s.data],before)
})
test('wrong-kind import does not modify data',()=>{
  const s=storage()
  assert.throws(()=>importBackup('comic',backup(),s))
  assert.equal(s.data.size,0)
})
test('malformed local records are reported without replacing stored bytes',()=>{
  const s=storage({'moe.shelf.book':'{}','moe.shelf.book.pos':'broken'})
  const before=[...s.data]
  assert.throws(()=>readBackup('book',s),/原数据未修改/)
  assert.throws(()=>importBackup('book',backup(),s),/原数据未修改/)
  assert.deepEqual([...s.data],before)
})
test('legacy shelf metadata is exported as-is instead of silently discarding records',()=>{
  const legacy={source:'fixture',id:12,sub:'legacy'}
  const s=storage({'moe.shelf.book':JSON.stringify([legacy])})
  assert.deepEqual(readBackup('book',s).items,[legacy])
})
test('storage quota failure rolls back earlier writes',()=>{
  const original={'moe.shelf.book':JSON.stringify([]),'moe.shelf.book.pos':JSON.stringify({})}
  const s=storage(original,'moehub_book_progress')
  const before=[...s.data]
  assert.throws(()=>importBackup('book',backup(),s),/导入已取消/)
  assert.deepEqual([...s.data],before)
})
test('lyrics support optional fractions, short and long minute fields and repeated tags',()=>{
  const lines=parseLrc('[ar:fixture]\r\n[00:04][01:02.3] 测试句\n[0:01.05] 第一行\n[123:05.250] 最后一行\n[00:99.001] invalid')
  assert.deepEqual(lines,[{time:1.05,text:'第一行'},{time:4,text:'测试句'},{time:62.3,text:'测试句'},{time:7385.25,text:'最后一行'}])
})
test('seek target is bounded and never seeks an unknown/live duration',()=>{
  assert.equal(seekSeconds(100,.25),25)
  assert.equal(seekSeconds(100,2),100)
  assert.equal(seekSeconds(100,-1),0)
  for (const duration of [0,NaN,Infinity,-10]) assert.equal(seekSeconds(duration,.5),null)
  assert.equal(seekSeconds(100,NaN),null)
})
test('slider ignores invalid layout widths and clamps pointer positions',()=>{
  assert.equal(sliderRatio(30,10,40),.5)
  assert.equal(sliderRatio(5,10,40),0)
  assert.equal(sliderRatio(60,10,40),1)
  assert.equal(sliderRatio(10,10,0),null)
  assert.equal(sliderRatio(Infinity,10,40),null)
})
