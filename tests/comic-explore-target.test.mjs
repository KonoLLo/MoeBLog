import test from 'node:test'
import assert from 'node:assert/strict'
import { exploreTarget } from '../web/src/lib/comicExploreTarget.ts'
test('原版 Venera 探索跳转仅映射同源既有 search/category',()=>{
  assert.deepEqual(exploreTarget('category:new@all'),{category:'new',param:'all'})
  assert.deepEqual(exploreTarget('search:author:Fixture'),{kind:'search',category:'author:Fixture',param:null})
  assert.deepEqual(exploreTarget({page:'category',attributes:{category:'new',param:'all',options:[]}}),{category:'new',param:'all'})
  assert.deepEqual(exploreTarget({page:'search',attributes:{text:'漫画'}}),{kind:'search',category:'漫画',param:null})
  assert.deepEqual(exploreTarget({action:'category',keyword:'new',param:null}),{category:'new',param:null})
  assert.deepEqual(exploreTarget({action:'search',keyword:'tag'}),{kind:'search',category:'tag',param:null})
})
test('拒绝外部地址、跨源、未知字段和选项、保留方法名、畸形或超长元数据',()=>{
  for(const bad of [null,[],{},'https://example.org','category:https://example.org','search:javascript:alert(1)','search://example.org','category:__explore','category:n@x@y','search:'+'a'.repeat(257),'category:x@','search:%68ttps:example.org',
    {page:'search',attributes:{text:'x'},sourceKey:'other'},
    {page:'category',attributes:{category:'x',param:'a',sourceKey:'other'}},
    {page:'search',attributes:{text:'x',options:['unknown']}},
    {page:'category',attributes:{category:'x',options:['unknown']}},
    {page:'search',attributes:{text:'x',keyword:'y'}},
    {page:'openUrl',attributes:{text:'x'}},
    {page:'category',attributes:{category:'x',param:123}},
    JSON.parse('{"page":"search","attributes":{"text":"x","__proto__":{}}}')]) assert.equal(exploreTarget(bad),null,JSON.stringify(bad))
})
