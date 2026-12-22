import test from 'node:test'
import assert from 'node:assert/strict'
import {bookWindow, newestFirst} from '../web/src/music/bookWindow.ts'
import {searchChapters} from '../web/src/lib/chapterSearch.ts'

test('2400 集按每页 18 集正倒序显示，跨源页及末页无遗漏', () => {
  const chapters = Array.from({length:2400},(_,i)=>({name:'第'+(2400-i)+'集'}))
  assert.equal(newestFirst(chapters),true)
  for(const size of [12,30,100,2400]) for(const reverse of [false,true]) {
    const seen = []
    for(let target=1;target<=134;target++){
      const {first,end,from,to}=bookWindow(2400,size,target,18,reverse)
      const chunk=chapters.slice(first*size,end*size).slice(from,to)
      seen.push(...(reverse?chunk.reverse():chunk))
    }
    assert.deepEqual(seen,reverse?[...chapters].reverse():chapters)
    assert.deepEqual(searchChapters(seen,'第1集'),[chapters.at(-1)])
  }
  assert.equal(bookWindow(2400,30,134,18,false).first,79)
  assert.equal(bookWindow(2400,30,135,18,false),null)
})
