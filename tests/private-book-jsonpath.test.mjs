import test from 'node:test'
import assert from 'node:assert/strict'
import {jsonPath,normalizePrivateJsonPath,privateJsonPath} from '../src/lib/legadoJsonPath.ts'
const sample={payload:{rows:[{name:'甲'},{name:'乙'},{name:'丙'}]}}
test('same parser keeps public behavior while private projection requires static bounded response fields',()=>{
 const select=(rule,obj=sample,budget={remaining:4096})=>privateJsonPath(obj,rule,budget)
 assert.deepEqual(select('@Json:$.payload.rows[2,0].name'),['丙','甲'])
 assert.deepEqual(select('$.payload.rows[1:3].name'),['乙','丙'])
 assert.deepEqual(select('$.payload.rows[*].name'),['甲','乙','丙'])
 assert.equal(select('$.payload.rows[-1].name'),'丙')
 assert.deepEqual(select('$.payload.rows[*].name',{payload:{rows:[]}}),[])
 // Existing public behavior remains forgiving and accepts its original filters/recursive forms.
 assert.deepEqual(jsonPath(sample,'$..name'),['甲','乙','丙'])
 assert.deepEqual(jsonPath(sample,'$.payload.rows[?(@.name=="乙")].name'),['乙'])
 assert.equal(jsonPath(sample,'$.payload.rows[99].name'),'')
 for(const selector of ['$..name','$.payload.rows[?(@.name=="乙")]','@js:evil()','<js>evil()</js>','$.payload.rows[*]||$.else','$.payload.rows[101]','$.payload.rows[0:101]','$.payload.rows[1:2:0]','$.payload["constructor"]','$.payload.token','$.payload["Authorization"]','$.payload.rows[*].password','$.https://x','$.payload.'+'x.'.repeat(13)+'z','$','$.payload["__proto__"]']){
  assert.equal(normalizePrivateJsonPath(selector),null,selector)
  assert.throws(()=>select(selector),/private JSONPath rejected/)
 }
 assert.throws(()=>select('$.payload.rows[99].name'),/required field missing/)
 assert.throws(()=>select('$.payload.rows[*].name',{payload:{rows:{a:{name:'x'}}}}),/expected array/)
 assert.throws(()=>select('$.payload.rows[*].name',{payload:{rows:[{other:'x'}]}}),/required field missing/)
 assert.throws(()=>select('$.payload.rows[*].name',sample,{remaining:2}),/budget/)
})
test('private static JSONPath validates bounded union/slice and never treats array length or string chars as JSON field access',()=>{
 assert.throws(()=>privateJsonPath(sample,'$.payload.rows.length',{remaining:100}),/required field missing/)
 assert.throws(()=>privateJsonPath({x:'hello'},'$.x[0]',{remaining:100}),/required field missing/)
 assert.equal(normalizePrivateJsonPath('$.a['+Array.from({length:17},(_,i)=>i).join(',')+']'),null)
 assert.equal(normalizePrivateJsonPath('$.a[0:2:101]'),null)
})
test('reviewed private operation registration rejects invalid selector before issuing requests; optional paths remain compatible',async()=>{
 const {build}=await import('esbuild')
 const bundle=await build({entryPoints:['src/lib/privateBookContent.ts'],bundle:true,write:false,format:'esm',platform:'neutral',target:'es2022'})
 const {privateContentRegistry}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))
 const profile={sourceId:1,protocol:{loginPath:'/login',statusPath:'/account'}}
 const success={path:['code'],equals:0}
 const spec={sourceId:1,
  search:{path:'/search',success,queryField:'query',listPath:['items'],idPath:['id'],titlePath:['name'],listSelector:'$.data.rows[*]'},
  detail:{path:'/detail',success,bookField:'book',titlePath:['name'],summaryPath:['summary']},
  toc:{path:'/toc',success,bookField:'book',listPath:['items'],idPath:['id'],titlePath:['name']},
  chapter:{path:'/chapter',success,bookField:'book',chapterField:'chapter',titlePath:['name'],textPath:['text'],textSelector:'@Json:$.content[*].text'}}
 const parse=x=>privateContentRegistry(JSON.stringify([x]),[profile])
 assert.ok(parse(spec))
 for(const expr of ['@js:evil()','$.data..rows','$.items[?(@.name=="x")]','$.body.http://x','$.headers','$.cookie','$.Constructor','$.a[101]',null]){
  const bad=structuredClone(spec);bad.search.listSelector=expr;assert.equal(parse(bad),null)
  const badText=structuredClone(spec);badText.chapter.textSelector=expr;assert.equal(parse(badText),null)
 }
 const wrong=structuredClone(spec);wrong.detail.textSelector='$.text';assert.equal(parse(wrong),null)
})
