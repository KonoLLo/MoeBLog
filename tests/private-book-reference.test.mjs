import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
const bundle=await build({entryPoints:['src/lib/privateBookReference.ts'],bundle:true,write:false,format:'esm',platform:'neutral',target:'es2022'})
const {projectReference,validReferenceSpec,validReferenceFields,putReference}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))
import {decodeLegadoDataAddress} from '../web/src/lib/legadoAddress.ts'
const spec={type:'detail',fields:{id:'id',edition:'integer',preview:'boolean'}}
const value={id:'book_123',edition:2,preview:false}
const pack=(text,type='detail')=>'data:;base64,'+Buffer.from(typeof text==='string'?text:JSON.stringify(text)).toString('base64')+','+JSON.stringify({type})
test('typed URI is inert shared hex syntax, private reference validates exact primitive schema; ASCII IDs unchanged',()=>{
 const raw=pack(value)
 assert.equal(decodeLegadoDataAddress(raw),Buffer.from(JSON.stringify(value)).toString('hex'))
 assert.deepEqual(projectReference(raw,spec),value)
 assert.deepEqual(projectReference({preview:false,edition:2,id:'book_123'},spec),value)
 assert.equal(projectReference('legacy-id_1'),'legacy-id_1')
 assert.equal(projectReference(raw),null)
 const nested={},flat={}
 assert.equal(putReference(nested,value,spec,'book'),true)
 assert.deepEqual(nested,{book:value})
 assert.equal(putReference(flat,value,spec,'book',{id:'item_id',edition:'edition',preview:'preview'}),true)
 assert.deepEqual(flat,{item_id:'book_123',edition:2,preview:false})
 assert.equal(putReference(flat,value,spec,'book',{id:'item_id',edition:'edition',preview:'preview'}),false)
})
test('reject malformed typed references, wrong types, oversized/nested/URL/credential fields and duplicate JSON',()=>{
 for(const invalid of [
  pack(value,'chapter'),pack({...value,token:'secret'}),pack({...value,headers:{}}),
  pack({...value,device:'x'}),pack({...value,id:'https://example.com/a'}),
  pack({...value,id:'A'.repeat(65)}),pack({...value,edition:-1}),pack({...value,edition:65536}),
  pack({...value,edition:'2'}),pack({...value,preview:'false'}),
  pack({...value,id:{nested:'x'}}),pack({...value,id:['x']}),
  pack('{"id":"a","id":"b","edition":2,"preview":false}'),
  pack(' '.repeat(513)+JSON.stringify(value)),
  pack(value).replace('{"type":"detail"}','{"type":"detail","type":"detail"}'),
  pack(value).replace('{"type":"detail"}','{"type":"detail","method":"POST"}'),
  'data:text/html;base64,AA==', 'https://example.com/a',
  {id:'book_123',edition:2}, {...value,secret:'secret'},
  {...value,id:'abc.def'}
 ])assert.equal(projectReference(invalid,spec),null,JSON.stringify(invalid).slice(0,100))
 for(const name of ['token','headers','device_id','Cookie','url','password','__proto__','constructor','origin','referenceKey'])
  assert.equal(validReferenceSpec({type:'detail',fields:{[name]:'id'}}),false,name)
 assert.equal(validReferenceSpec({type:'detail',fields:{id:['id']}}),false)
 assert.equal(validReferenceFields({id:'Authorization',edition:'edition',preview:'preview'},spec),false)
 assert.equal(validReferenceFields({id:'same',edition:'same',preview:'preview'},spec),false)
})

test('reviewed registry rejects unknown options, dangerous mapped field and cross-reference body collision before network',async()=>{
 const bundle=await build({entryPoints:['src/lib/privateBookContent.ts'],bundle:true,write:false,format:'esm',platform:'neutral',target:'es2022'})
 const {privateContentRegistry}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))
 const profile={sourceId:1,protocol:{loginPath:'/login',statusPath:'/account'}}
 const success={path:['code'],equals:0}
 const valid={sourceId:1,search:{path:'/search',success,queryField:'query',listPath:['items'],idPath:['id'],titlePath:['name'],reference:spec},
 detail:{path:'/detail',success,bookField:'book',titlePath:['name'],summaryPath:['summary']},
 toc:{path:'/toc',success,bookField:'book',listPath:['items'],idPath:['id'],titlePath:['name'],reference:{type:'chapter',fields:{id:'id'}}},
 chapter:{path:'/chapter',success,bookField:'book',chapterField:'chapter',titlePath:['name'],textPath:['text'],bookFields:{id:'item_id',edition:'edition',preview:'preview'},chapterFields:{id:'chapter_id'}}}
 const parse=x=>privateContentRegistry(JSON.stringify([x]),[profile])
 assert.ok(parse(valid))
 for(const change of [
  x=>x.search.reference.fields.token='id',
  x=>x.search.reference.fields.preview=['boolean'],
  x=>x.chapter.chapterFields.id='item_id',
  x=>x.chapter.chapterFields.id='headers',
  x=>x.detail.bookField='Cookie',
  x=>x.search.url='https://example.com',
  x=>x.search.reference.fields.extra='id',
  x=>x.chapter.path='/login'
 ]){const next=structuredClone(valid);change(next);assert.equal(parse(next),null)}
})

test('explicit scalar and structured ordinary numeric IDs preserve JSON number type; legacy default stays string only',()=>{
 const kind='string-or-integer',id=9007199254740991
 assert.equal(projectReference(id),null)
 assert.equal(projectReference(id,undefined,kind),id)
 assert.equal(projectReference('book_1',undefined,kind),'book_1')
 for(const malformed of [-1,1.5,9007199254740992,Infinity,true,null])assert.equal(projectReference(malformed,undefined,kind),null)
 const ref={type:'detail',fields:{id:'id-or-integer',edition:'integer'}}
 assert.deepEqual(projectReference(packForId({id:123456789,edition:2}),ref),{id:123456789,edition:2})
 assert.deepEqual(projectReference({id:'abc',edition:2},ref),{id:'abc',edition:2})
 const body={}
 assert.equal(putReference(body,id,undefined,'book',undefined,kind),true)
 assert.deepEqual(body,{book:id})
 function packForId(v){return 'data:;base64,'+Buffer.from(JSON.stringify(v)).toString('base64')+',{"type":"detail"}'}
})
