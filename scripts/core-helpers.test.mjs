import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const dir = mkdtempSync(join(tmpdir(), 'moeblog-core-test-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const names = [
  'navDisclosure', 'pageJump', 'bookPaging', 'chapterSearch',
  'comicReading', 'comicPageCache', 'mediaTasks', 'videoResults',
  'videoEdition', 'format',
]
execFileSync(process.execPath, [
  require.resolve('typescript/bin/tsc'),
  '--target', 'ES2022', '--module', 'commonjs', '--skipLibCheck',
  '--rewriteRelativeImportExtensions',
  '--outDir', dir, ...names.map(n => fileURLToPath(new URL('../web/src/lib/' + n + '.ts', import.meta.url))),
], { stdio: 'inherit' })
const mod = n => require(join(dir,n+'.js'))
const { clickDisclosure }=mod('navDisclosure')
const { blogPage, blogPageCount, parsePageJump }=mod('pageJump')
const { bounded, pageMetrics, pageLeft, canPrepareNext }=mod('bookPaging')
const { searchChapters }=mod('chapterSearch')
const { spreadStart, spreadEnd, adjacentSpread, swipeStep }=mod('comicReading')
const { ComicPageCache }=mod('comicPageCache')
const { NextChapter, runSources }=mod('mediaTasks')
const { groupResults }=mod('videoResults')
const { sameEdition, titleKey }=mod('videoEdition')
const { fmtDuration }=mod('format')

test('desktop More first pointer click keeps a hover-open menu visible; second click closes', () => {
  assert.equal(clickDisclosure('hover',true),'explicit')
  assert.equal(clickDisclosure('explicit',true),'closed')
  assert.equal(clickDisclosure('closed',true),'explicit')
})
test('keyboard disclosure toggles without relying on pointer hover', () => {
  assert.equal(clickDisclosure('closed',false),'explicit')
  assert.equal(clickDisclosure('explicit',false),'closed')
  assert.equal(clickDisclosure('hover',false),'closed')
})
test('blog page query matches the server-supported integer interval', () => {
  for(const raw of [null, undefined, [], ['2'], 'abc', 'Infinity', -8, '']) assert.equal(blogPage(raw),1)
  assert.equal(blogPage('4'),4)
  assert.equal(blogPage('3.8'),3)
  assert.equal(blogPage('2000'),1000)
  assert.equal(blogPageCount(23,10),3)
  assert.equal(blogPageCount(0,10),0)
  assert.equal(blogPageCount(20000,10),1000)
  assert.equal(blogPageCount(5,0),0)
})
test('page jump accepts full-width digits and rejects pages outside the directory', () => {
  assert.deepEqual(parsePageJump(' １２ ',15),{ok:true,page:12})
  assert.equal(parsePageJump('0',15).ok,false)
  assert.equal(parsePageJump('16',15).ok,false)
  assert.equal(parsePageJump('2.5',15).ok,false)
  assert.equal(parsePageJump('1',1).ok,false)
})
test('book layout preserves bounded reading position after reflow', () => {
  const original={clientWidth:300,scrollWidth:1500,scrollLeft:600}
  assert.deepEqual(pageMetrics(original),{width:300,total:5,index:2,ratio:.5})
  assert.equal(pageLeft(.5,{clientWidth:400,scrollWidth:3600,scrollLeft:0}),1600)
  assert.equal(bounded(NaN),0)
  assert.equal(bounded(2),1)
})
test('reader prefetch respects visibility and low-data preference', () => {
  assert.equal(canPrepareNext(.9,10,true,false),false)
  assert.equal(canPrepareNext(.9,10,false,true),false)
  assert.equal(canPrepareNext(.1,2,false,false),true)
  assert.equal(canPrepareNext(.1,10,false,false),false)
})
test('chapter search matches exact numeric chapter, including Chinese numerals', () => {
  const chapters=[{name:'第十二章 开幕'},{name:'第120章 结尾'},{name:'第12章 合章'}]
  assert.deepEqual(searchChapters(chapters,'１２').map(c=>c.name),['第十二章 开幕','第12章 合章'])
  assert.deepEqual(searchChapters(chapters,'结尾'),[chapters[1]])
})
test('comic single-cover double-page spread navigation preserves image indices', () => {
  assert.equal(spreadStart(0,7,2,true),0)
  assert.equal(spreadEnd(0,7,2,true),1)
  assert.equal(spreadStart(2,7,2,true),1)
  assert.equal(adjacentSpread(1,7,2,1,true),3)
  assert.equal(adjacentSpread(3,7,2,-1,true),1)
  assert.equal(spreadEnd(5,6,2,true),6)
})
test('comic swipe direction respects reading direction and movement threshold', () => {
  assert.equal(swipeStep(-100,10,120,400,false),1)
  assert.equal(swipeStep(-100,10,120,400,true),-1)
  assert.equal(swipeStep(30,5,120,400,false),0)
  assert.equal(swipeStep(100,80,120,400,false),0)
})
test('comic compressed-image cache retains recent entries and bounds count', () => {
  const cache=new ComicPageCache(true)
  const blob=new Blob(['image'])
  for(let i=0;i<4;i++)cache.put(String(i),blob)
  assert.equal(cache.get('0'),blob)
  cache.put('4',blob)
  assert.equal(cache.get('0'),blob)
  assert.equal(cache.get('1'),undefined)
  assert.equal(cache.take('4'),blob)
  assert.equal(cache.get('4'),undefined)
  cache.clear()
  assert.equal(cache.get('0'),undefined)
})
test('next chapter uses matching prefetched result without duplicate fetch', async () => {
  const cache=new NextChapter()
  cache.prepare('a',async()=> 'prefetched')
  assert.equal(await cache.take('a',new AbortController().signal,async()=> assert.fail('unexpected fallback')),'prefetched')
})
test('next chapter cancellation settles even if the original loader never responds', async () => {
  const cache=new NextChapter()
  const ctrl=new AbortController()
  let inner
  cache.prepare('a',signal=>{inner=signal;return new Promise(()=>{})})
  const read=cache.take('a',ctrl.signal,async()=>assert.fail('unexpected fallback'))
  ctrl.abort()
  await assert.rejects(read,{name:'AbortError'})
  assert.equal(inner.aborted,true)
})
test('source concurrency is bounded and an ordinary failed source does not block valid results', async () => {
  const sources=Array.from({length:12},(_,i)=>i)
  let active=0,max=0
  const results=[]
  await runSources(sources,new AbortController().signal,async i=>{
    active++;max=Math.max(max,active)
    try {await Promise.resolve();if(i===4)throw Error('fixture failure');return i}
    finally{active--}
  },r=>results.push(r))
  assert.equal(max,6)
  assert.deepEqual(results.sort((a,b)=>a-b),sources.filter(i=>i!==4))
})
test('video grouping keeps two known years separate and does not guess the year of ambiguous rows', () => {
  const item=(siteId,year)=>({siteId,siteName:'fixture'+siteId,vodId:String(siteId),name:'测试电影',pic:null,remarks:null,year,category:null})
  const results=groupResults([item(1,'1980'),item(2,'1990'),item(3,null),item(4,'1980')])
  assert.equal(results.length,3)
  assert.equal(results.find(x=>x.year==='1980').sources.length,2)
  assert.equal(results.find(x=>x.year===null).sources.length,1)
})
test('video edition matches clear metadata but does not guess across remakes', () => {
  const d={siteId:1,vodId:'a',name:'测试影片 高清版',year:'1980',actors:'张三',language:'国语',episodes:[{name:'1'}]}
  assert.equal(titleKey(d.name),'测试影片')
  assert.equal(sameEdition(d,{...d,siteId:2,vodId:'b',name:'测试影片'}),true)
  assert.equal(sameEdition(d,{...d,siteId:2,vodId:'b',year:'1990'}),false)
})
test('duration display handles hours and unknown duration', () => {
  assert.equal(fmtDuration(3605),'1:00:05')
  assert.equal(fmtDuration(65),'1:05')
  assert.equal(fmtDuration(NaN),'0:00')
})
