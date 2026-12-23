import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
const buildModule=async path=>{
 const bundle=await build({entryPoints:[path],bundle:true,write:false,format:'esm',platform:'neutral',target:'es2022'})
 return import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))
}
const {validSearchOptions,validPagination,pageNumber,searchChoiceValues,pageOutcome}=await buildModule('src/lib/privateBookPagination.ts')
const options=[{field:'category',label:'分类',choices:[{value:'all',label:'全部'},{value:'fiction',label:'小说'}]}]
const page={field:'page',start:1,maxPages:2,hasMorePath:['more']}
test('explicit reviewed page/option semantics are finite and fail closed',()=>{
 assert.ok(validSearchOptions(options));assert.ok(validPagination(page))
 assert.deepEqual(searchChoiceValues(options,[1]),{category:'fiction'})
 assert.deepEqual(searchChoiceValues(undefined,undefined),{})
 for(const invalid of [[],[2],['1'],[0,0],[1.5],null])assert.equal(searchChoiceValues(options,invalid),null)
 assert.equal(pageNumber(page,undefined),1);assert.equal(pageNumber(page,2),2)
 for(const n of [0,3,100,'1',1.5,null])assert.equal(pageNumber(page,n),null)
 assert.equal(pageNumber(undefined,1),null)
 assert.deepEqual(pageOutcome(page,1,true,1),{page:1,nextPage:2})
 assert.deepEqual(pageOutcome(page,2,true,1),{page:2,limited:true})
 assert.deepEqual(pageOutcome(page,1,false,0),{page:1})
 for(const marker of ['true',1,null,undefined])assert.equal(pageOutcome(page,1,marker,10),null)
 assert.equal(pageOutcome(page,1,true,0),null)
 assert.deepEqual(pageOutcome(undefined,undefined,undefined,0),{})
 for(const extra of [{field:'cookie'},{field:'url'},{start:2},{maxPages:21},{maxPages:0},{hasMorePath:['token']},{hasMorePath:[]},{cursor:'foo'}])assert.equal(validPagination({...page,...extra}),false)
 for(const bad of [{...options[0],field:'token'},{...options[0],choices:[{value:'https://example.com',label:'URL'}]},{...options[0],choices:[{value:{nested:true},label:'object'}]},{...options[0],choices:[{value:'x',label:'<script>'}]},{...options[0],choices:Array.from({length:9},(_,i)=>({value:i,label:'标签'}))}])
  assert.equal(validSearchOptions([bad]),false)
 assert.equal(validSearchOptions([options[0],options[0]]),false)
})
test('actual registry rejects collisions with query, book-reference mappings, hidden options and page field',async()=>{
 const {privateContentRegistry}=await buildModule('src/lib/privateBookContent.ts')
 const profile={sourceId:1,protocol:{loginPath:'/login',statusPath:'/account'}}
 const success={path:['code'],equals:0}
 const spec={sourceId:1,
  search:{path:'/search',success,queryField:'query',listPath:['items'],idPath:['id'],titlePath:['name'],options,pagination:page},
  detail:{path:'/detail',success,bookField:'book',titlePath:['name'],summaryPath:['summary']},
  toc:{path:'/toc',success,bookField:'book',listPath:['items'],idPath:['id'],titlePath:['name'],pagination:page},
  chapter:{path:'/chapter',success,bookField:'book',chapterField:'chapter',titlePath:['name'],textPath:['text']}}
 const parse=x=>privateContentRegistry(JSON.stringify([x]),[profile])
 assert.ok(parse(spec))
 for(const change of [x=>x.search.queryField='category',x=>x.search.pagination.field='category',x=>x.toc.pagination.field='book',x=>x.search.options[0].field='Authorization',x=>x.search.options[0].choices[0].value='https://example.com',x=>x.toc.pagination.maxPages=21,x=>x.chapter.pagination=page]){
  const bad=structuredClone(spec);change(bad);assert.equal(parse(bad),null)
 }
})
