import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mergeCategoryPreset } from '../web/src/lib/comicCategoryPreset.ts'
const filters=[
  {label:'sort',value:'old',choices:[{value:'old'},{value:'new'},{value:'slow'}]},
  {label:'lang',value:'all',choices:[{value:'all'},{value:'zh'},{value:''}]}
]
test('静态分类预置逐位置匹配已声明选项；缺项沿用紧凑过滤默认，未知/危险全组回退',()=>{
  assert.deepEqual(mergeCategoryPreset(filters,{values:['new']}).filters.map(f=>f.value),['new','all'])
  assert.deepEqual(mergeCategoryPreset(filters,{values:['new','']}).filters.map(f=>f.value),['new',''])
  assert.deepEqual(mergeCategoryPreset(filters,{values:[]}),{filters,applied:false,rejected:false})
  for(const preset of [{invalid:true},{values:['new','bogus']},{values:['new','all','extra']},{values:['https://x.invalid']},{values:[123]},{values:['new',null]}]){
    assert.deepEqual(mergeCategoryPreset(filters,preset),{filters,applied:false,rejected:true})
  }
  assert.deepEqual(filters.map(f=>f.value),['old','all'])
})
test('仅明确分类chip点击路径可用预置，首页请求/旧tag及viewMore并未改变',()=>{
  const view=readFileSync(new URL('../web/src/views/ComicView.vue',import.meta.url),'utf8')
  const request=view.slice(view.indexOf('function categoryRequest('),view.indexOf('const curCat ='))
  assert.doesNotMatch(request,/categoryPreset/)
  assert.match(view,/@click="loadCategory\(c,1,\{explicitPreset:true\}\)"/)
  assert.match(view,/opts\?\.explicitPreset && item\.categoryPreset && !item\.exploreJump/)
  assert.match(view,/sourceLoginHints\.get\(src\.key\)===false/)
  const more=readFileSync(new URL('../web/src/lib/comicExploreTarget.ts',import.meta.url),'utf8')
  assert.match(more,/attrs\.options\.length !== 0/)
})
