const assert=require('node:assert/strict')
const {test,after,beforeEach}=require('node:test')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const {IDBFactory}=require('fake-indexeddb')

// Use a fresh, in-memory IndexedDB implementation for each test.
// No user reading data, browser profile, or external source is accessed.
const dir=mkdtempSync(join(tmpdir(),'moeblog-offline-reader-'))
after(()=>rmSync(dir,{recursive:true,force:true}))
const bundle=join(dir,'reader.cjs')
require('esbuild').buildSync({entryPoints:[join(__dirname,'../web/src/lib/readerLocal.ts')],bundle:true,platform:'node',format:'cjs',outfile:bundle,logLevel:'silent'})
const {offline,savedChapter}=require(bundle)
beforeEach(()=>{globalThis.indexedDB=new IDBFactory()})
const row=(key,at)=>({key,title:'测试'+key,at,html:'<p>本地测试正文</p>'})
function versionOne(withSummary) {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('moe-reader',1)
    req.onupgradeneeded=()=>{
      const store=req.result.createObjectStore('texts',{keyPath:'key'})
      if (withSummary) store.createIndex('summary',['at','title'])
      store.put(row('legacy',1))
    }
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
}

test('offline chapters save, list metadata only, read, remove and clear',async()=>{
  await offline('save',row('a',1))
  const list=await offline('save',row('b',2))
  assert.deepEqual(list.map(r=>r.key),['b','a'])
  assert.ok(list.every(r=>!('html' in r)))
  assert.deepEqual(await savedChapter('b'),row('b',2))
  assert.deepEqual((await offline('remove',row('a',1))).map(r=>r.key),['b'])
  assert.equal(await savedChapter('a'),undefined)
  assert.deepEqual(await offline('clear'),[])
})
test('v1 reader database upgrades while preserving previously saved text',async()=>{
  const db=await versionOne(false);db.close()
  const list=await offline('list')
  assert.equal(list[0].key,'legacy')
  assert.deepEqual(await savedChapter('legacy'),row('legacy',1))
})
test('upgrade also succeeds when an earlier database already has its summary index',async()=>{
  const db=await versionOne(true);db.close()
  assert.deepEqual((await offline('list')).map(r=>r.key),['legacy'])
  assert.deepEqual(await savedChapter('legacy'),row('legacy',1))
})
test('blocked version upgrade rejects rather than leaving reader waiting indefinitely',{timeout:3000},async()=>{
  const db=await versionOne(false)
  try {
    await assert.rejects(savedChapter('legacy'),/关闭其他阅读页面后重试/)
  } finally {
    db.close()
  }
})
