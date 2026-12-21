import test from 'node:test'
import assert from 'node:assert/strict'
import {albumDirectory} from '../web/src/music/album.ts'
import {choose} from '../web/src/lib/discoveryRows.ts'
import {patchComicSourceScript} from '../src/modules/comic/sourcePatch.ts'

test('整本听书正序倒序均无遗漏，处理不同线路返回相反顺序',async()=>{
  for(const total of [1,18,19,37,71,100,2401]){
    const all=Array.from({length:total},(_,i)=>({track:String(i+1),id:String(i+1),name:'第'+(i+1)+'集'}))
    let calls=0
    const read=albumDirectory({albumId:'1'},async(_,p,size)=>({
      songnum:String(total), musiclist:(calls++%2?all:[...all].reverse()).slice(p*size,(p+1)*size)
    }))
    for(const desc of [false,true]){
      const ids=[]
      for(let p=1;p<=Math.ceil(total/18);p++){
        const {tracks}=await read(p,18,desc)
        ids.push(...tracks.map(t=>t.songId))
      }
      assert.deepEqual(ids,(desc?[...all].reverse():all).map(x=>x.id))
    }
  }
})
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
