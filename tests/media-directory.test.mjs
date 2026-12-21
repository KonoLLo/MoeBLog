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
