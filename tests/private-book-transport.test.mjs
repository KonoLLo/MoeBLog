import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
const compile=async path=>{
 const bundle=await build({entryPoints:[path],bundle:true,write:false,format:'esm',platform:'neutral',target:'es2022'})
 return import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))
}
const {validTransport,prepareTransport,validRequirements,ordinaryBranch,hasSchemaErrorRequirement}=await compile('src/lib/privateBookTransport.ts')
test('reviewed GET/query+POST/JSON and old POST preserve fixed binding, no raw URL or injected query',()=>{
 const fields=[{name:'key',primitive:true},{name:'page',primitive:true}]
 const get={method:'GET',queryFields:['key','page'],queryLiterals:{format:'text',note:'',criteria:'{"type":"","enabled":false}'}}
 assert.ok(validTransport(get,fields))
 const search=prepareTransport(get,{key:'字&format=overwrite?x=https://else.example',page:2})
 assert.equal(search.method,'GET');assert.equal(search.json,undefined)
 assert.deepEqual(Object.fromEntries(search.query),{format:'text',note:'',criteria:'{"type":"","enabled":false}',key:'字&format=overwrite?x=https://else.example',page:'2'})
 assert.equal(search.query.getAll('format').length,1);assert.match(search.query.toString(),/criteria=%7B%22type%22%3A%22%22%2C%22enabled%22%3Afalse%7D/)
 const post={method:'POST',queryFields:['page'],queryLiterals:{mode:'text',settings:'{}'},bodyLiterals:{note:'',preview:false,optional:null,attributes:'{"field":"","count":0}'}}
 const mixed=prepareTransport(post,{book:{id:'b',edition:2},page:1})
 assert.deepEqual(Object.fromEntries(mixed.query),{mode:'text',settings:'{}',page:'1'})
 assert.deepEqual(JSON.parse(mixed.json),{note:'',preview:false,optional:null,attributes:'{"field":"","count":0}',book:{id:'b',edition:2}})
 assert.equal(prepareTransport(undefined,{id:'old'}).json,'{"id":"old"}')
 assert.equal(prepareTransport(undefined,{id:'old'}).method,'POST')
})
test('reject arbitrary method/query targets, sensitive literals, collisions, nonprimitive GET, oversized input',()=>{
 const fields=[{name:'key',primitive:true},{name:'page',primitive:true}]
 const good={method:'GET',queryFields:['key','page']}
 for(const bad of [
  {...good,method:'PUT'},{...good,url:'https://example.com'},{...good,headers:{Authorization:'secret'}},
  {...good,queryFields:['key','page','extra']},{...good,queryFields:['key']},{...good,queryFields:['key','key']},
  {...good,queryLiterals:{key:'replace'}},{...good,bodyLiterals:{note:''}},
  {...good,queryLiterals:{cookie:'x'}},{...good,queryLiterals:{token:'x'}},
  {...good,queryLiterals:{platform:'desktop'}},{...good,queryLiterals:{deviceId:'x'}},
  {...good,queryLiterals:{syncProgress:true}},{...good,queryLiterals:{action:'sync'}},
  {...good,queryLiterals:{note:'https://else.example'}},{...good,queryLiterals:{note:{x:1}}},{...good,queryLiterals:{note:null}},
 ])assert.equal(validTransport(bad,fields),false)
 assert.equal(validTransport(good,[{name:'key',primitive:false},{name:'page',primitive:true}]),false)
 assert.equal(prepareTransport(good,{key:{id:'b'},page:2}),null)
 assert.equal(prepareTransport(good,{key:'\nsecret',page:2}),null)
 assert.equal(prepareTransport(good,{key:'a'.repeat(129),page:2}),null)
 assert.equal(validTransport({method:'POST',queryFields:[],queryLiterals:{note:''},bodyLiterals:{note:''}},fields),false)
 for(const settings of ['{"token":"x"}','{"url":"https://else.example"}','{"nested":{}}','{"dup":1,"dup":2}','{"x":"<js>"}','{"device":""}','[{"field":"x"}]','{ "field":"" }']){
  assert.equal(validTransport({method:'POST',queryFields:[],bodyLiterals:{settings}},fields),false);assert.equal(validTransport({method:'POST',queryFields:[],queryLiterals:{settings}},fields),false)
 }
 assert.equal(validTransport({method:'POST',queryFields:[],queryLiterals:{settings:'{}'}},fields),true)
 const long=JSON.stringify(Array.from({length:7},()=> 'x'.repeat(64)))
 const many={method:'GET',queryFields:['key','page'],queryLiterals:Object.fromEntries(Array.from({length:6},(_,i)=>['setting'+i,long]))}
 assert.ok(validTransport(many,fields));assert.equal(prepareTransport(many,{key:'normal',page:1}),null)
})
test('explicit ordinary-branch markers reject URL/HTML/media, wrong or malformed response and unsafe rule definitions',()=>{
 const rules=[{path:['kind'],kind:'equals',value:'text'},{path:['flags','externalUrl'],kind:'empty'}]
 assert.ok(validRequirements(rules))
 for(const flags of [{},{externalUrl:''},{externalUrl:null}])assert.ok(ordinaryBranch({kind:'text',flags},rules))
 assert.ok(ordinaryBranch({kind:'text'},rules))
 for(const body of [{},{kind:'html',flags:{}},{kind:'text',flags:null},{kind:'text',flags:[]},{kind:'text',flags:{externalUrl:'https://else.example'}},{kind:'text',flags:{externalUrl:false}}])assert.equal(ordinaryBranch(body,rules),false)
 for(const bad of [[{path:['kind'],kind:'js',value:'text'}],[{path:['token'],kind:'equals',value:'secret'}],[{path:['kind'],kind:'equals',value:'https://example.com'}],[{path:['__proto__'],kind:'empty'}],[{path:['kind'],kind:'empty',value:null}],[{path:['url'],kind:'equals',value:''}],[{path:['url'],kind:'empty'},{path:['href'],kind:'empty'}],[...rules,rules[0]]])assert.equal(validRequirements(bad),false)
})
test('real reviewed registry rejects unsafe query/body declarations and branch properties before any request',async()=>{
 const {privateContentRegistry}=await compile('src/lib/privateBookContent.ts')
 const profile={sourceId:1,protocol:{loginPath:'/login',statusPath:'/account'}}
 const success={path:['code'],equals:0}
 const spec={sourceId:1,
  search:{path:'/search',success,queryField:'key',listPath:['items'],idPath:['id'],titlePath:['name'],request:{method:'GET',queryFields:['key']},rowRequirements:[{path:['external'],kind:'empty'}]},
  detail:{path:'/detail',success,bookField:'book',titlePath:['name'],summaryPath:['summary'],request:{method:'POST',queryFields:['book'],bodyLiterals:{format:'text'}}},
  toc:{path:'/toc',success,bookField:'book',listPath:['items'],idPath:['id'],titlePath:['name']},
  chapter:{path:'/chapter',success,bookField:'book',chapterField:'chapter',titlePath:['name'],textPath:['text'],requirements:[{path:['kind'],kind:'equals',value:'text'}]}}
 const parse=x=>privateContentRegistry(JSON.stringify([x]),[profile])
 assert.ok(parse(spec))
 for(const mutate of [
  x=>x.search.request.queryFields.push('page'),x=>x.search.request.queryLiterals={key:'replace'},
  x=>x.detail.request.bodyLiterals={book:'replace'},x=>x.detail.request.bodyLiterals={deviceId:''},
  x=>x.search.path='/search?next=https://example.com',x=>x.chapter.request={method:'GET',queryFields:['chapter']},
  x=>x.detail.rowRequirements=[{path:['kind'],kind:'empty'}],x=>x.chapter.requirements=[{path:['kind'],kind:'execute'}],
  x=>{x.search.reference={type:'detail',fields:{id:'id'}};x.detail.request.queryFields=['book']},x=>{x.search.reference={type:'detail',fields:{id:'id'}};x.search.idKind='string-or-integer'}
 ]){const bad=structuredClone(spec);mutate(bad);assert.equal(parse(bad),null)}
})

test('reviewed short Unicode static labels and explicit schema-only markers do not broaden arbitrary inputs',()=>{
 const req={method:'GET',queryFields:['key'],queryLiterals:{source:'样本',category:'小说'}}
 const prepared=prepareTransport(req,{key:'正常书名'})
 assert.deepEqual(Object.fromEntries(prepared.query),{source:'样本',category:'小说',key:'正常书名'})
 for(const invalid of ['中文 空格','网址：https://example.com','中文。','字'.repeat(33),'🙂'])assert.equal(validTransport({...req,queryLiterals:{source:invalid}},[{name:'key',primitive:true}]),false)
 const requirements=[{path:['externalUrl'],kind:'empty'},{path:['msg'],kind:'empty'}]
 assert.ok(validRequirements(requirements));assert.ok(hasSchemaErrorRequirement(requirements))
 assert.equal(hasSchemaErrorRequirement([{path:['externalUrl'],kind:'empty'}]),false)
 assert.ok(ordinaryBranch({msg:'',externalUrl:null},requirements))
 assert.equal(ordinaryBranch({msg:'非空消息'},requirements),false)
 assert.ok(hasSchemaErrorRequirement([{path:['message'],kind:'empty'}]))
 assert.equal(validRequirements([{path:['externalUrl'],kind:'empty'},{path:['href'],kind:'empty'}]),false)
 assert.ok(validRequirements([{path:['category'],kind:'equals',value:'小说'}]))
 const optional=[{path:['category'],kind:'optional-equals',value:'小说'}]
 assert.ok(validRequirements(optional))
 for(const value of [{},{category:null},{category:''},{category:'小说'}])assert.ok(ordinaryBranch(value,optional))
 assert.equal(ordinaryBranch({category:'其他'},optional),false)
 for(const name of ['source','url','msg','error','device','environment','kind','type'])assert.equal(validRequirements([{path:[name],kind:'optional-equals',value:'小说'}]),false)
 assert.equal(hasSchemaErrorRequirement([{path:['tab'],kind:'optional-equals',value:'小说'}]),false)

})
test('schema-only content registration requires explicit reviewed error marker and no default changes; exact registry title/projection constraints',async()=>{
 const {privateContentRegistry}=await compile('src/lib/privateBookContent.ts')
 const profile={sourceId:1,protocol:{loginPath:'/login',statusPath:'/account'}}
 const success={kind:'schema-only'},requirements=[{path:['error'],kind:'empty'}],reference={type:'detail',fields:{id:'id-or-integer',source:'id'}},chapterRef={type:'chapter',fields:{id:'id-or-integer',source:'id'}}
 const spec={sourceId:1,
 search:{path:'/search',success,requirements,queryField:'key',listPath:['data'],titlePath:['name'],reference,referenceProjection:{id:['bookId'],source:['source']}},
 detail:{path:'/detail',success,requirements,bookField:'book',bookFields:{id:'id',source:'source'},titlePath:['name'],summaryPath:['summary']},
 toc:{path:'/toc',success,requirements,bookField:'book',bookFields:{id:'id',source:'source'},listPath:['data'],reference:chapterRef,referenceProjection:{id:['chapterId'],source:['source']},referenceMatchesBook:{source:'source'},titlePath:['name']},
 chapter:{path:'/chapter',success,requirements,bookField:'book',bookFields:{},chapterField:'chapter',chapterFields:{id:'id',source:'source'},titleFromToc:true,textPath:['content']}}
 const parse=x=>privateContentRegistry(JSON.stringify([x]),[profile]);assert.ok(parse(spec))
 for(const change of [x=>delete x.chapter.requirements,x=>x.chapter.requirements=[{path:['externalUrl'],kind:'empty'}],x=>x.chapter.titlePath=['title'],x=>x.chapter.titleFromToc=false,x=>delete x.chapter.titleFromToc,x=>x.search.idPath=['id'],x=>x.search.referenceProjection.id=['token'],x=>x.search.referenceProjection={id:['bookId']},x=>x.detail.bookFields={},x=>x.toc.bookFields={id:'id'},x=>x.chapter.bookFields={unknown:'x'},x=>x.toc.referenceMatchesBook={source:'id'}]){
  const bad=structuredClone(spec);change(bad);assert.equal(parse(bad),null)
 }
})
