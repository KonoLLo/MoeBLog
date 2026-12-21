import test from 'node:test'
import assert from 'node:assert/strict'
import {choose} from '../web/src/lib/discoveryRows.ts'
import {patchComicSourceScript} from '../src/modules/comic/sourcePatch.ts'

test('分区识别保留原名并区分普通分类',()=>{
  for(const rank of ['最熱','月點擊榜','周推荐榜','人氣排行榜','总点击榜','总排行']){
    const rows=choose(['玄幻','新书上架',rank],x=>x)
    assert.deepEqual(rows.map(r=>r.title),['新书上架',rank])
    assert.equal(rows[1].ranked,true)
  }
  assert.equal(choose(['全部分类'],x=>x)[0].ranked,false)
})
test('嗶哩漫畫分榜独立加载并保留源站名称',()=>{
  const script='[{ title: "嗶哩漫畫-排行榜", type: "mixed", load: async (page) => { let ranks = [{key:"weekvisit",title:"週點擊榜"}]; this.parseBookList(body); if(failed)throw Error("排行榜未完整加载"); return { data: parts, maxPage: 1 }; }, }]'
  const out=patchComicSourceScript(script)
  assert.ok(out.includes('週點擊榜') && out.includes('title: r.title') && !out.includes('排行榜未完整加载'))
  assert.equal(patchComicSourceScript(out),out)
})

import {shencouCover} from '../web/src/lib/shencouCover.ts'

test('神凑榜单以书籍编号分目录，忽略同一张占位封面',()=>{
  const row={querySelector:()=>({getAttribute:()=>'/files/article/image/0/1/1s.jpg'})}
  assert.equal(shencouCover('https://m.shencou.com/info/12345.html',row),'https://www.wowenku.com/files/article/image/12/12345/12345s.jpg')
  assert.equal(shencouCover('https://m.shencou.com/book.php?id=72',row),'https://www.wowenku.com/files/article/image/0/72/72s.jpg')
  assert.equal(shencouCover('https://www.wowenku.com/books/read_695.html'), 'https://www.wowenku.com/files/article/image/0/695/695s.jpg')
  assert.equal(shencouCover('https://m.shencou.com/books/read_3540.html',row), 'https://www.wowenku.com/files/article/image/3/3540/3540s.jpg')
  assert.equal(shencouCover('https://example.org/info/12345.html'),undefined)
})

test('包子漫画保留实际章节编号，重复加载不重复注入阅读入口',()=>{
  const script='class Baozi extends ComicSource {} baoziStandardReadPages; let chapters = new Map(); let i = 0; let recommend = []; let first, start = app; try { first = await load(app); } catch {}'
  const patched=patchComicSourceScript(script)
  assert.match(patched,/chapter_slot/)
  assert.ok(patched.includes('https://cn.twbzmg.com/comic/chapter/'))
  assert.equal(patchComicSourceScript(patched),patched)
})

import { snapshot, bookKind } from '../web/src/lib/sourceSnapshot.ts'
test('限制访问时只恢复同一站点有效期限内的公开榜单，并重新绑定当前源',()=>{
  const store=new Map()
  const storage={getItem:k=>store.get(k), setItem:(k,v)=>store.set(k,v)}
  const url='https://ixdzs8.com/read/586712/'
  const rows=[{title:'热门',items:[{id:url,sourceKey:2,title:'作品',private:'secret',cover:'https://example.org/a?token=abc'}]}]
  assert.equal(bookKind(url),'ixdzs8')
  assert.equal(bookKind('https://ixdzs8.com.example.org/'),undefined)
  snapshot('ixdzs8',2,rows,storage)
  const [key,value]=[...store][0]
  assert.doesNotMatch(value,/secret|token/)
  assert.deepEqual(snapshot('comicabc','comicabc',[],storage),[])
  const saved=snapshot('ixdzs8',4,[],storage)
  assert.equal(saved[0].items[0].id,url)
  assert.equal(saved[0].items[0].sourceKey,4)
  storage.setItem(key,JSON.stringify({...JSON.parse(value),at:1}))
  assert.deepEqual(snapshot('ixdzs8',2,[],storage),[])
})
