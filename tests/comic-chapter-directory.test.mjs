import test from 'node:test'
import assert from 'node:assert/strict'
import {chapterDirectory,chapterGroupPages,chapterGroupSlice,chapterLocation,chapterGroupOptions,CHAPTER_GROUP_WINDOW} from '../web/src/lib/comicChapterDirectory.ts'
const size=18
test('original grouped chapter selection and paging preserve canonical indices/IDs, not global reversal',()=>{
  const rows=[...Array.from({length:20},(_,i)=>({id:i===19?'shared':'a'+i,title:'A '+i,group:'A'})),
    ...Array.from({length:22},(_,i)=>({id:i===0?'shared':'b'+i,title:'B '+i,group:'B'}))]
  const directory=chapterDirectory(rows)
  assert.deepEqual(directory.groups.map(g=>[g.name,g.indices.length]),[['A',20],['B',22]])
  assert.equal(chapterGroupPages(directory,0,size),2)
  assert.equal(chapterGroupPages(directory,1,size),2)
  assert.deepEqual(chapterGroupSlice(directory,0,2,size),[18,19])
  assert.deepEqual(chapterGroupSlice(directory,1,1,size,true),Array.from({length:18},(_,i)=>41-i))
  assert.deepEqual(chapterGroupSlice(directory,1,2,size,true),[23,22,21,20])
  assert.deepEqual(chapterLocation(directory,19,size),{group:0,page:2})
  assert.deepEqual(chapterLocation(directory,20,size),{group:1,page:1})
  assert.deepEqual(chapterLocation(directory,20,size,true),{group:1,page:2})
  assert.deepEqual(chapterLocation(directory,41,size,true),{group:1,page:1})
  assert.equal(rows[19].id,rows[20].id,'source shared ID untouched')
  assert.equal(rows[19].group,'A');assert.equal(rows[20].group,'B')
  for(const invalid of [0,3,Infinity,1.5])assert.deepEqual(chapterGroupSlice(directory,1,invalid,size),[])
})
test('flat, mixed/ungrouped, empty, large directories; every chapter and group accessible in bounded pages',()=>{
  const flat=chapterDirectory(Array.from({length:21},(_,i)=>({id:String(i)})))
  assert.deepEqual(flat.groups.map(g=>g.name),[null])
  assert.deepEqual(chapterGroupSlice(flat,0,2,size,true),[2,1,0])
  const mixed=chapterDirectory([{id:'prologue'},{id:'1',group:'V'},{id:'special'},{id:'2',group:'V'}])
  assert.deepEqual(mixed.groups,[{name:null,indices:[0,2]},{name:'V',indices:[1,3]}])
  assert.deepEqual(chapterLocation(mixed,2,size),{group:0,page:1})
  assert.deepEqual(chapterDirectory([]),{groups:[],locations:[]})
  assert.deepEqual(chapterLocation(chapterDirectory([]),-1,size),{group:0,page:1})
  const large=chapterDirectory(Array.from({length:100000},(_,i)=>({id:String(i),group:'g'+Math.floor(i/10)})))
  assert.equal(large.groups.length,10000)
  for(let group=0;group<large.groups.length;group++){
    const page=chapterGroupSlice(large,group,1,size)
    assert.equal(page.length,10)
    assert.equal(page[0],group*10)
    assert.deepEqual(chapterLocation(large,page[0],size),{group,page:1})
  }
  assert.equal(chapterGroupOptions(large.groups,0).length,CHAPTER_GROUP_WINDOW)
  assert.ok(chapterGroupOptions(large.groups,9999).length<=CHAPTER_GROUP_WINDOW)
  assert.equal(chapterGroupOptions(large.groups,9999).at(-1).value,9999)
})
