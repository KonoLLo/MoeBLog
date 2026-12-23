// All upstream responses are original synthetic JSON. Real private entry,
// local disposable D1 and Chrome; no actual source, credential or content.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {build} from 'esbuild'
import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {request as httpsRequest} from 'node:https'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {createHmac} from 'node:crypto'
import {setTimeout as pause} from 'node:timers/promises'
const bundle=await build({entryPoints:['tests/fixtures/private-reader/entry.ts'],write:false,bundle:true,format:'esm',platform:'browser',target:'es2022',conditions:['workerd','worker','browser']})
const sharedBundle=await build({entryPoints:['tests/fixtures/private-reader/shared-entry.ts'],write:false,bundle:true,format:'esm',platform:'browser',target:'es2022',conditions:['workerd','worker','browser']})
const production=await build({entryPoints:['src/private-reader.ts'],write:false,bundle:true,metafile:true,format:'esm',platform:'browser',target:'es2022',conditions:['workerd','worker','browser']})
assert.ok(!Object.keys(production.metafile.inputs).some(p=>p.includes('tests/fixtures')||p.endsWith('src/index.ts')||p.includes('/modules/proxy/')))
const publicBundle=await build({entryPoints:['src/index.ts'],write:false,bundle:true,metafile:true,format:'esm',platform:'browser',target:'es2022',conditions:['workerd','worker','browser']})
assert.ok(!Object.keys(publicBundle.metafile.inputs).some(p=>p.endsWith('src/private-reader.ts')||p.endsWith('src/lib/privateBookContent.ts')))
const upstream='https://fixture-approved.example.com',publicOrigin='https://fixture-public.example.com',privateOrigin='https://fixture-reader.example.com'
const adminPassword='fixture-admin-only-known',username='fixture-member',password='fixture-member-password',token='fixture-only-cookie-token'
const publicAdminSecret='fixture-public-signing-secret',privateAdminSecret=Buffer.alloc(32,31).toString('base64url')
const protocol={origin:upstream,loginPath:'/login',statusPath:'/account',usernameField:'user',passwordField:'pass',emptyFields:['emptyA','emptyB'],tokenCookie:'session',sendEmptyCookiesOnLogin:true,loginSuccess:{path:['code'],equals:0},tokenPath:['token'],accountIdentityPath:['identity']}
const success={path:['code'],equals:0}
const content={search:{path:'/search',success,queryField:'query',listPath:['items'],idPath:['id'],titlePath:['title']},detail:{path:'/detail',success,bookField:'book',titlePath:['title'],summaryPath:['summary']},toc:{path:'/toc',success,bookField:'book',listPath:['items'],idPath:['id'],titlePath:['title']},chapter:{path:'/chapter',success,bookField:'book',chapterField:'chapter',titlePath:['title'],textPath:['text']}}
const providers=[1,2].map(sourceId=>({sourceId,sourceUrl:'fixture-key-'+sourceId,protocol}))
const specs=[1,2].map(sourceId=>({sourceId,...content}))
const bookReference={id:'book-1',edition:2},chapterReference={id:'chapter-1',sequence:1,preview:false}
const pack=(value,type)=>'data:;base64,'+Buffer.from(JSON.stringify(value),'utf8').toString('base64')+','+JSON.stringify({type})
const structuredSpecs=specs.map(spec=>({...spec,
 search:{...spec.search,reference:{type:'detail',fields:{id:'id',edition:'integer'}}},
 detail:{...spec.detail,bookFields:{id:'item_id',edition:'edition'}},
 toc:{...spec.toc,reference:{type:'chapter',fields:{id:'id',sequence:'integer',preview:'boolean'}}},
 chapter:{...spec.chapter,bookFields:{id:'item_id',edition:'edition'},chapterFields:{id:'chapter_id',sequence:'sequence',preview:'preview'}}
}))
const pagedSpecs=structuredSpecs.map(spec=>({...spec,search:{...spec.search,options:[{field:'category',label:'类型',choices:[{value:'all',label:'全部'},{value:'fiction',label:'小说'}]}],pagination:{field:'page',start:1,maxPages:2,hasMorePath:['more']}},toc:{...spec.toc,pagination:{field:'page',start:0,maxPages:2,hasMorePath:['more']}}}))
const projectedSpecs=pagedSpecs.map(spec=>({...spec,
 search:{...spec.search,listSelector:'@Json:$.payload.rows[1:2]'},
 toc:{...spec.toc,listSelector:'$.payload.rows[1:2]'},
 chapter:{...spec.chapter,textSelector:'$.payload.paragraphs[*].text'}
}))
const ordinary=[{path:['kind'],kind:'equals',value:'text'},{path:['external'],kind:'empty'}]
const transportSpecs=projectedSpecs.map(spec=>({...spec,
 search:{...spec.search,queryField:'key',listSelector:'$.payload.rows[1:3]',request:{method:'GET',queryFields:['key','category','page'],queryLiterals:{mode:'text',criteria:'{"kind":""}'}},requirements:ordinary,rowRequirements:ordinary},
 detail:{...spec.detail,request:{method:'POST',queryFields:['edition'],queryLiterals:{mode:'text',settings:'{"detail":"","count":0}'},bodyLiterals:{format:'text',note:''}},requirements:ordinary},
 toc:{...spec.toc,listSelector:'$.payload.rows[1:3]',request:{method:'POST',queryFields:['page'],queryLiterals:{mode:'text',settings:'{}'},bodyLiterals:{includeVolumes:false}},requirements:ordinary,rowRequirements:ordinary},
 chapter:{...spec.chapter,request:{method:'POST',queryFields:[],bodyLiterals:{format:'text',note:'',modeFlag:false}},requirements:ordinary}
}))
const numericSpecs=specs.map(spec=>({...spec,
 search:{...spec.search,queryField:'key',idKind:'string-or-integer',request:{method:'GET',queryFields:['key'],queryLiterals:{page:1,criteria:'[]'}}},
 detail:{...spec.detail,request:{method:'POST',queryFields:['book'],bodyLiterals:{note:'',attributes:'{"detail":"","count":0}'}}},
 toc:{...spec.toc,idKind:'string-or-integer',request:{method:'POST',queryFields:[],queryLiterals:{page:0,criteria:'{"enabled":false}'},bodyLiterals:{settings:'{}'}}},
 chapter:{...spec.chapter,request:{method:'POST',queryFields:[],bodyLiterals:{settings:'{"flag":false,"selection":""}',optional:null}}}
}))
const schemaOnly={kind:'schema-only'}
const noError=[{path:['error'],kind:'empty'},{path:['externalUrl'],kind:'empty'}]
const siblingFields=(scope)=>scope?{id:'id-or-integer',source:'tag-id',category:'id'}:{id:'id-or-integer'}
const rowChecks=scope=>[{path:['kind'],kind:'equals',value:'text'},{path:['externalUrl'],kind:'empty'},...(!scope?[{path:['source'],kind:'equals',value:'样本'},{path:['category'],kind:'optional-equals',value:'小说'}]:[])]
const siblingRegistry=scope=>[1,2].map(sourceId=>({
 sourceId,
 search:{path:'/search',success:schemaOnly,queryField:'key',listPath:['data'],titlePath:['name'],reference:{type:'detail',fields:siblingFields(scope)},referenceProjection:{id:['bookId'],...(scope?{source:['source'],category:['category']}:{})},rowRequirements:rowChecks(scope),requirements:noError,request:{method:'GET',queryFields:['key'],queryLiterals:{source:scope?'全部':'样本',category:scope?'text':'小说',page:1}}},
 detail:{path:'/detail',success:schemaOnly,bookField:'book',bookFields:{id:'book_id',...(scope?{source:'source',category:'category'}:{})},titlePath:['title'],summaryPath:['summary'],requirements:noError,request:{method:'POST',queryFields:[],queryLiterals:{settings:'{}'},bodyLiterals:scope?{}:{source:'样本',category:'小说'}}},
 toc:{path:'/toc',success:schemaOnly,bookField:'book',bookFields:{id:'book_id',...(scope?{source:'source',category:'category'}:{})},listPath:['data'],titlePath:['name'],reference:{type:'chapter',fields:siblingFields(scope)},referenceProjection:{id:['chapterId'],...(scope?{source:['source'],category:['category']}:{})},...(scope?{referenceMatchesBook:{source:'source',category:'category'}}:{}),requirements:noError,rowRequirements:rowChecks(scope),request:{method:'POST',queryFields:[],queryLiterals:{settings:'{"detail":""}'},bodyLiterals:scope?{}:{source:'样本',category:'小说'}}},
 chapter:{path:'/chapter',success:schemaOnly,bookField:'book',bookFields:{},chapterField:'chapter',chapterFields:{id:'chapter_id',...(scope?{source:'source',category:'category'}:{})},titleFromToc:true,textPath:['content'],requirements:noError,request:{method:'POST',queryFields:[],bodyLiterals:{note:'',...(scope?{}:{source:'样本',category:'小说'})}}}
}))
const prefix='/api/reader-private',portal=prefix+'/portal',path=(id,op)=>prefix+'/reading/'+id+'/'+op,bookLogin=id=>prefix+'/book-sessions/'+id
const nav={'Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document','Sec-Fetch-User':'?1'}
const prior=(await readFile('migrations/0015_personal_reader.sql','utf8')).replace(/^--.*$/gm,'')
const newer=(await readFile('migrations/0016_private_book_session.sql','utf8')).replace(/^--.*$/gm,'')
const trigger=newer.indexOf('CREATE TRIGGER')
const statements=["CREATE TABLE site_config(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at INTEGER NOT NULL)","CREATE TABLE book_sources(id INTEGER PRIMARY KEY,name TEXT NOT NULL,source_url TEXT NOT NULL,rule_json TEXT NOT NULL,enabled INTEGER NOT NULL,is_special INTEGER NOT NULL,headers TEXT,cookie TEXT,token TEXT,account TEXT,password TEXT,refresh_token TEXT)",...prior.split(';').filter(x=>x.trim()),...newer.slice(0,trigger).split(';').filter(x=>x.trim()),newer.slice(trigger)]
function headersCookie(r){return r.headers.get('set-cookie')?.split(';')[0]}
async function makeFixture(t,{enabled=true,realEntry=false,manualCleanup=false,shared=false,structured=false,badReference=false,paged=false,badPage=false,projected=false,badProjection=false,transported=false,blockedDetail=false,numeric=false,siblings=false,scopeMatch=false,mismatched=false,schemaError=false,emptySiblings=false,largeLists=false,largeDetail=false,largeChapter=false,selectorBudget=false,diagnosticMode=''}={}){
 let calls=[],failChapter=false,redirectChapter=false,limitChapter=false,hold=null,release=null,diagnostic=diagnosticMode
 const mf=new Miniflare({...convertV4MiniflareOptions({host:'127.0.0.1',port:0,https:true,modules:true,script:(shared?sharedBundle:realEntry?production:bundle).outputFiles[0].text,compatibilityDate:'2026-12-01',d1Databases:{DB:'disposable-private-reader'},...(shared?{kvNamespaces:{CACHE:'shared-reader-fixture-kv'},serviceBindings:{ASSETS:async()=>new Response('fixture only')}}:{}),
 bindings:{ADMIN_PASSWORD:adminPassword,SESSION_SECRET:publicAdminSecret,BOOK_PRIVATE_SESSION_KEY:Buffer.alloc(32,81).toString('base64url'),BOOK_PRIVATE_ENABLED:'yes',BOOK_PRIVATE_READER_ENABLED:enabled?'yes':'no',BOOK_PRIVATE_PUBLIC_ORIGIN:publicOrigin,BOOK_PRIVATE_READER_ORIGIN:privateOrigin,BOOK_PRIVATE_READER_ADMIN_SESSION_KEY:privateAdminSecret,BOOK_PRIVATE_PROVIDERS:JSON.stringify(providers),BOOK_PRIVATE_CONTENT_PROVIDERS:JSON.stringify(selectorBudget?siblingRegistry(scopeMatch).map(spec=>({...spec,search:{...spec.search,listSelector:'$.data[*].rows[*].rows[*]'}})):siblings?siblingRegistry(scopeMatch):numeric?numericSpecs:transported?transportSpecs:projected?projectedSpecs:paged?pagedSpecs:structured?structuredSpecs:specs)},
 outboundService:async req=>{
  const url=new URL(req.url);assert.equal(url.origin,upstream)
  if(shared&&url.pathname==='/probe'){assert.equal(req.method,'GET');assert.equal(req.headers.get('Cookie'),null);assert.equal(req.headers.get('Authorization'),null);return Response.json({content:'普通公开合成正文'})}
  const isSearch=url.pathname==='/search'&&(transported||siblings)
  assert.equal(req.method,isSearch?'GET':'POST');assert.equal(req.headers.get('Authorization'),null)
  const query=Object.fromEntries(url.searchParams);let body
  if(isSearch){assert.equal(await req.text(),'');assert.equal(req.headers.get('Content-Type'),null);body={}}
  else body=await req.json()
  calls.push(url.pathname)
  if(!(transported||siblings)||!['/search','/detail','/toc','/chapter'].includes(url.pathname))assert.deepEqual(query,{})
  if(url.pathname==='/login'){assert.deepEqual(body,{user:username,pass:password,emptyA:'',emptyB:''});assert.equal(req.headers.get('Cookie'),'session=');return Response.json({code:0,token})}
  assert.equal(req.headers.get('Cookie'),'session='+token)
  if(url.pathname==='/account'){assert.deepEqual(body,{});return Response.json({code:0,identity:'fixture-only-identity'})}
  if(url.pathname==='/search'&&diagnostic){
   const decoy='fixture-diagnostic-do-not-render https://forbidden.example.com/path'
   const row={bookId:12345,name:'fixture-diagnostic-do-not-render',source:'样本',kind:'text',category:scopeMatch?'text':'小说'}
   if(diagnostic==='forbidden'||diagnostic==='rate-limit'||diagnostic==='upstream-status')return new Response(decoy,{status:diagnostic==='forbidden'?403:diagnostic==='rate-limit'?429:500})
   if(diagnostic==='response-mime')return new Response(decoy,{headers:{'Content-Type':'text/html'}})
   if(diagnostic==='response-json')return new Response(decoy,{headers:{'Content-Type':'application/json'}})
   if(diagnostic==='byte-limit')return new Response(JSON.stringify({data:[],other:'x'.repeat(262144)}),{headers:{'Content-Type':'application/json'}})
   if(diagnostic==='declared-limit')return new Response('{}',{headers:{'Content-Type':'application/json','Content-Length':'262145'}})
   if(diagnostic==='structure-limit')return Response.json({data:[row],extra:Array.from({length:130},()=>Object.fromEntries(Array.from({length:64},(_,i)=>['k'+i,0])))})
   if(diagnostic==='array-limit')return Response.json({data:Array.from({length:257},()=>row)})
   if(diagnostic==='result-limit')return Response.json({data:Array.from({length:31},(_,i)=>({...row,bookId:i+1}))})
   if(diagnostic==='selector-limit')return Response.json({data:Array.from({length:8},()=>({rows:Array.from({length:16},()=>({rows:Array.from({length:16},()=>row.bookId)}))}))})
   if(diagnostic==='unsafe-key')return new Response('{"data":[],"spare":{"__proto__":{}}}',{headers:{'Content-Type':'application/json'}})
   if(diagnostic==='network')throw Error(decoy)
   if(diagnostic==='timeout'){await pause(11000);return Response.json({data:[row]})}
   if(diagnostic==='success-marker')return Response.json({code:1,items:[],other:decoy})
   if(diagnostic==='error-marker')return Response.json({error:decoy,data:[row]})
   if(diagnostic==='ordinary-marker')return Response.json({externalUrl:'https://forbidden.example.com/path',data:[row]})
   if(diagnostic==='response-shape')return Response.json({data:{wrong:decoy}})
   if(diagnostic==='empty-list')return Response.json(siblings?{data:[]}:{code:0,items:[]})
   if(diagnostic==='filtered-list')return Response.json({data:[{...row,kind:'html',externalUrl:'https://forbidden.example.com/path'}]})
   if(diagnostic==='response-reference')return Response.json({data:[{...row,bookId:'https://forbidden.example.com/path'}]})
   if(diagnostic==='response-fields')return Response.json({data:[{...row,name:null}]})
   throw Error('unexpected synthetic diagnostic mode')
  }
  if(siblings){
   const source='样本',category=scopeMatch?'text':'小说'
   if(url.pathname==='/search'){
    assert.deepEqual(query,{key:'合成书',source:scopeMatch?'全部':source,category,page:'1'})
    if(largeLists)return Response.json({data:[...Array.from({length:96},(_,i)=>({bookId:i+1,name:'不允许的来源',source,category,kind:'html',externalUrl:'https://forbidden.example.com/path',ignoredSummary:'S'.repeat(850),tags:Array.from({length:12},()=>({label:'never-include',count:1}))})),{bookId:123456789,name:'真实形状合成书',source,category,kind:'text',ignoredSummary:'never-include'+ 'X'.repeat(40000)}]})
    return Response.json({data:emptySiblings?[]:[{bookId:123456789,name:'真实形状合成书',source,...(scopeMatch?{category}:{}),kind:'text',unrelated:'never-include'},...(!scopeMatch?[{bookId:314159,name:'不允许的来源',source:'错误',category,kind:'text'},{bookId:271828,name:'不允许的类别',source,category:'错误',kind:'text'}]:[])]})
   }
   if(url.pathname==='/detail'){assert.deepEqual(query,{settings:'{}'});assert.deepEqual(body,{book_id:123456789,source,category});return Response.json({title:'真实形状合成书',summary:'合成简介',...(largeDetail?{unused:'x'.repeat(65536)}:{})})}
   if(url.pathname==='/toc'){
    assert.deepEqual(query,{settings:'{"detail":""}'});assert.deepEqual(body,{book_id:123456789,source,category})
    return Response.json({data:[...(largeLists?Array.from({length:120},(_,i)=>({chapterId:i+1,name:'不允许的媒体条目',source,category,kind:'audio',ignoredSummary:'Y'.repeat(550),tags:Array.from({length:8},()=>({label:'never-include'}))})):[]),{chapterId:987654321,name:'目录中的真实标题',source:mismatched==='source'?'other':source,...(scopeMatch?{category:mismatched==='category'?'other':category}:{}),kind:'text',externalUrl:null}]})
   }
   assert.equal(url.pathname,'/chapter');assert.deepEqual(query,{});assert.deepEqual(body,{chapter_id:987654321,source,category,note:''});assert.equal(Object.hasOwn(body,'book_id'),false)
   return Response.json(schemaError?{error:'normal synthetic error',content:'不可显示的内容'}:{content:'真实形状合成正文。<script>字面</script>',...(largeChapter?{unused:'x'.repeat(65536)}:{})})
  }
  if(numeric){
   if(url.pathname==='/search'){assert.deepEqual(query,{key:'合成书',page:'1',criteria:'[]'});return Response.json({code:0,items:[{id:123456789,title:'数字书号'}]})}
   if(url.pathname==='/detail'){assert.deepEqual(query,{book:'123456789'});assert.deepEqual(body,{note:'',attributes:'{"detail":"","count":0}'});return Response.json({code:0,title:'数字书号',summary:'合成简介'})}
   if(url.pathname==='/toc'){assert.deepEqual(query,{page:'0',criteria:'{"enabled":false}'});assert.deepEqual(body,{book:123456789,settings:'{}'});return Response.json({code:0,items:[{id:987654321,title:'数字章节'}]})}
   if(url.pathname==='/chapter'){assert.deepEqual(query,{});assert.deepEqual(body,{book:123456789,chapter:987654321,settings:'{"flag":false,"selection":""}',optional:null});return Response.json({code:0,title:'数字章节',text:'合法合成正文'})}
  }
  if(url.pathname==='/search'&&paged){
   const page=transported?Number(query.page):body.page
   if(transported)assert.deepEqual(query,{key:'合成书',category:'fiction',page:String(page),mode:'text',criteria:'{"kind":""}'});if(transported)assert.match(url.search,/criteria=%7B%22kind%22%3A%22%22%7D/)
   else assert.deepEqual(body,{query:'合成书',category:'fiction',page})
   assert.ok([1,2].includes(page))
   const row={id:pack({id:'book-'+page,edition:2},'detail'),title:'第'+page+'页合成书',...(transported?{kind:'text',external:''}:{})}
   const decoy={id:pack({id:'wrong-book',edition:2},'detail'),title:'错误占位书'}
   const rejected={id:'unapproved',title:'不允许的外部网页',kind:'html',external:'https://forbidden.example.com/page'}
   return Response.json({code:0,...(transported?{kind:'text',external:'',items:[decoy],payload:{rows:[decoy,row,rejected]}}:projected?{items:[decoy],payload:{rows:[decoy,row]}}:{items:[row]}),more:badPage?'true':true})
  }
  if(url.pathname==='/search'){assert.deepEqual(body,{query:'合成书'});return Response.json({code:0,items:[{id:structured?pack(badReference?{...bookReference,token:'fixture-unsafe'}:bookReference,'detail'):'book-1',title:'合成书'}]})}
  if(url.pathname==='/detail'&&paged){
   if(transported){assert.deepEqual(query,{edition:'2',mode:'text',settings:'{"detail":"","count":0}'});assert.match(url.search,/settings=%7B%22detail%22%3A%22%22%2C%22count%22%3A0%7D/);assert.deepEqual(body,{item_id:'book-2',format:'text',note:''})}
   else assert.deepEqual(body,{item_id:'book-2',edition:2})
   return Response.json({code:0,title:'第二页合成书',summary:'合成简介',...(transported?blockedDetail?{kind:'html',external:'https://forbidden.example.com/page'}:{kind:'text',external:null}:{})})
  }
  if(url.pathname==='/detail'){assert.deepEqual(body,structured?{item_id:'book-1',edition:2}:{book:'book-1'});return Response.json({code:0,title:'合成书',summary:'合成简介'})}
  if(url.pathname==='/toc'&&paged){
   const page=transported?Number(query.page):body.page
   if(transported){assert.deepEqual(query,{page:String(page),mode:'text',settings:'{}'});assert.match(url.search,/settings=%7B%7D/);assert.deepEqual(body,{book:{id:'book-2',edition:2},includeVolumes:false})}
   else assert.deepEqual(body,{book:{id:'book-2',edition:2},page})
   assert.ok([0,1].includes(page))
   const row={id:{id:'chapter-'+(page+1),sequence:page+1,preview:false},title:'第'+(page+1)+'章',...(transported?{kind:'text'}:{})}
   const decoy={id:{id:'wrong-chapter',sequence:0,preview:false},title:'错误占位章节'}
   const rejected={id:'nontext',title:'不允许的媒体条目',kind:'audio',external:'https://forbidden.example.com/audio'}
   return Response.json({code:0,...(transported?{kind:'text',items:[decoy],payload:{rows:[decoy,row,rejected]}}:projected?{items:[decoy],payload:{rows:[decoy,row]}}:{items:[row]}),more:page===0})
  }
  if(url.pathname==='/toc'){assert.deepEqual(body,{book:structured?bookReference:'book-1'});return Response.json({code:0,items:[{id:structured?chapterReference:'chapter-1',title:'第一章'}]})}
  assert.equal(url.pathname,'/chapter');if(transported)assert.deepEqual(query,{});assert.deepEqual(body,transported?{item_id:'book-2',edition:2,chapter_id:'chapter-2',sequence:2,preview:false,format:'text',note:'',modeFlag:false}:paged?{item_id:'book-2',edition:2,chapter_id:'chapter-2',sequence:2,preview:false}:structured?{item_id:'book-1',edition:2,chapter_id:'chapter-1',sequence:1,preview:false}:{book:'book-1',chapter:'chapter-1'})
  if(hold)await hold
  if(redirectChapter)return new Response('',{status:307,headers:{Location:upstream+'/other'}})
  if(limitChapter)return new Response('',{status:429})
  if(failChapter)return new Response('',{status:403})
  return Response.json({code:0,title:'第一章',...(transported?{kind:'text',external:''}:{}),...(projected?{text:'错误旧正文',...(badProjection?{}:{payload:{paragraphs:[{text:'原创合成正文。'},{text:'<script>不执行</script>'}]}})}:{text:'原创合成正文。\n<script>不执行</script>'})})
 }}),telemetry:{enabled:false}})
 if(!manualCleanup)t.after(()=>mf.dispose());const root=(await mf.ready).origin,db=await mf.getD1Database('DB')
 const publicRequest=(p,body,ck='')=>mf.dispatchFetch(publicOrigin+p,{method:body===undefined?'GET':'POST',redirect:'manual',headers:{Cookie:ck,...(body===undefined?{}:{Origin:publicOrigin,'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})})
 if(shared){
  assert.equal((await publicRequest('/api/read/source-levels')).status,200)
  assert.equal((await db.prepare("SELECT value FROM site_config WHERE key='_schema_version'").first()).value,'5')
  for(const sql of statements.slice(2))await db.prepare(sql).run()
  for(const id of [1,2,3])await db.prepare('INSERT INTO book_sources(id,name,source_url,rule_json,enabled,is_special,created_at) VALUES(?,?,?,?,1,?,1)').bind(id,id===3?'合成普通源':'合成私有源 '+id,'fixture-key-'+id,id===3?JSON.stringify({searchUrl:upstream+'/probe'}):'{}',id===3?0:1).run()
 }else{
  for(const sql of statements)await db.prepare(sql).run()
  for(const id of [1,2])await db.prepare('INSERT INTO book_sources(id,name,source_url,rule_json,enabled,is_special) VALUES(?,?,?,?,1,1)').bind(id,'合成私有源 '+id,'fixture-key-'+id,'{}').run()
 }
 const request=(p,body,ck='',headers={})=>new Promise((resolve,reject)=>{
  const data=body===undefined?undefined:new URLSearchParams(body).toString()
  const q=httpsRequest(root+p,{method:body===undefined?'GET':'POST',rejectUnauthorized:false,headers:{Cookie:ck,...nav,...(body===undefined?{}:{Origin:root,'Content-Type':'application/x-www-form-urlencoded','Content-Length':Buffer.byteLength(data)}),...headers}},res=>{const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>resolve(new Response(Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})))})
  q.on('error',reject);q.end(data)
 })
 const adminLogin=async()=>{const signed=await request('/login',{password:adminPassword});assert.equal(signed.status,303,await signed.clone().text());const h=signed.headers.get('set-cookie');assert.match(h,/__Host-moe_private_admin=/);assert.match(h,/Secure/i);assert.match(h,/SameSite=Strict/i);assert.match(h,/HttpOnly/i);assert.doesNotMatch(h,/Domain=/i);return headersCookie(signed)}
 const open=async admin=>{const result=await request(prefix+'/open',{},admin);assert.equal(result.status,303,await result.clone().text());const h=result.headers.get('set-cookie');assert.match(h,/__Host-moe_private_reader=/);assert.doesNotMatch(h,/Domain=/i);return admin+'; '+headersCookie(result)}
 const login=async(ck,id=1)=>{const response=await request(bookLogin(id)+'/login',{username,password,consent:'yes',destination:upstream},ck);assert.equal(response.status,303,await response.clone().text());assert.equal((await request(bookLogin(id)+'/login-result',undefined,ck)).status,200)}
 return {mf,db,root,request,publicRequest,adminLogin,open,login,calls,failSearch(mode){diagnostic=mode},fail(){failChapter=true},redirect(){redirectChapter=true},limit(){limitChapter=true},hold(){hold=new Promise(r=>{release=r})},release(){release?.();hold=null}}
}
function actionHandle(html,op){const m=new RegExp('<form method="post" action="[^" ]+/'+op+'"><input type="hidden" name="handle" value="([^"]+)"').exec(html);assert.ok(m,'expected private action '+op);return m[1]}
function handle(html){const m=/name="handle" value="([^"]+)"/.exec(html);assert.ok(m,'opaque handle present');return m[1]}
test('production entry disabled by default and exact origin only, no ASSETS/public signup or proxy',async t=>{
 const f=await makeFixture(t,{realEntry:true})
 assert.equal((await f.mf.dispatchFetch(publicOrigin+'/')).status,404)
 assert.equal((await f.mf.dispatchFetch('http://fixture-reader.example.com/')).status,404)
 assert.equal((await f.mf.dispatchFetch(privateOrigin+'/')).status,200)
 for(const p of ['/index.html','/assets/anything.js','/api/read/sources','/proxy/fetch','/api/auth/login'])assert.equal((await f.mf.dispatchFetch(privateOrigin+p)).status,404)
 const off=await makeFixture(t,{enabled:false,realEntry:true});assert.equal((await off.mf.dispatchFetch(privateOrigin+'/')).status,404)
 assert.deepEqual(f.calls,[]);assert.deepEqual(off.calls,[])
})
for(const structured of [false,true])test('actual private reader D1: '+(structured?'typed structured':'legacy ASCII')+' references, normal login, opaque search/detail/toc/chapter and replay denial',async t=>{
 const f=await makeFixture(t,{structured}),admin=await f.adminLogin()
 // A valid public-admin-format signature cannot authorize the private host.
 const exp=Math.floor(Date.now()/1000)+1800,payload='v2.'+exp+'.0',publicToken=payload+'.'+createHmac('sha256',publicAdminSecret).update(payload).digest('base64url')
 assert.equal((await f.request(portal,undefined,'__Host-moe_private_admin='+publicToken)).status,403)
 assert.equal((await f.request(prefix+'/enable',{},admin)).status,303)
 const a=await f.open(admin),b=await f.open(admin)
 assert.equal((await f.request(path(1,'search'),{query:'合成书'},a)).status,403)
 await f.login(a)
 assert.deepEqual(f.calls,['/login','/account'])
 assert.equal((await f.request(path(1,'search'),{query:'合成书'},b)).status,403)
 const search=await f.request(path(1,'search'),{query:'合成书'},a)
 assert.equal(search.status,200,await search.clone().text());assert.match(search.headers.get('Cache-Control'),/no-store/)
 const searchHTML=await search.text(),book=handle(searchHTML)
 assert.doesNotMatch(searchHTML,/book-1|fixture-only-cookie-token|data:;base64|item_id/)
 const cross=await f.request(path(1,'detail'),{handle:book},a,{Origin:publicOrigin});assert.equal(cross.status,403)
 const before=f.calls.length
 assert.equal((await f.request(path(1,'detail'),{bookId:'book-1'},a)).status,403)
 assert.equal(f.calls.length,before)
 const detail=await f.request(path(1,'detail'),{handle:book},a);assert.equal(detail.status,200);const detailHTML=await detail.text();assert.match(detailHTML,/合成简介/)
 const toc=await f.request(path(1,'toc'),{handle:handle(detailHTML)},a);assert.equal(toc.status,200);const chapter=handle(await toc.text())
 const body=await f.request(path(1,'chapter'),{handle:chapter},a);assert.equal(body.status,200)
 const rendered=await body.text();assert.match(rendered,/原创合成正文/);assert.match(rendered,/&lt;script&gt;不执行&lt;\/script&gt;/);assert.doesNotMatch(rendered,/<script>|fixture-only-cookie-token/)
 assert.deepEqual(f.calls,['/login','/account','/search','/detail','/toc','/chapter'])
 // Legitimately logged-in other reader and other registered source cannot
 // replay this same valid opaque handle; no provider call even though grants exist.
 await f.login(b);await f.login(a,2);const n=f.calls.length
 assert.equal((await f.request(path(1,'detail'),{handle:book},b)).status,403)
 assert.equal((await f.request(path(2,'detail'),{handle:book},a)).status,403)
 const tampered=chapter.slice(0,-4)+'AAAA';assert.equal((await f.request(path(1,'chapter'),{handle:tampered},a)).status,403)
 assert.equal(f.calls.length,n)
 assert.equal((await f.request(prefix+'/exit',{},a)).status,303)
 const later=await f.open(admin);await f.login(later);const after=f.calls.length
 assert.equal((await f.request(path(1,'chapter'),{handle:chapter},later)).status,403);assert.equal(f.calls.length,after)
 const book2=handle(await(await f.request(path(1,'search'),{query:'合成书'},later)).text())
 await f.db.prepare('UPDATE personal_reader_book_session SET expires_at=0 WHERE source_id=1').run()
 const expired=f.calls.length;assert.equal((await f.request(path(1,'detail'),{handle:book2},later)).status,403);assert.equal(f.calls.length,expired)
})
test('structured unsafe carrier in authorized search response fails closed, no grant, no detail request',async t=>{
 const f=await makeFixture(t,{structured:true,badReference:true}),admin=await f.adminLogin()
 await f.request(prefix+'/enable',{},admin);const ck=await f.open(admin);await f.login(ck)
 const response=await f.request(path(1,'search'),{query:'合成书'},ck);assert.equal(response.status,403)
 assert.doesNotMatch(await response.text(),/fixture-unsafe|data:;base64|name="handle"/)
 assert.equal((await f.db.prepare('SELECT token_box FROM personal_reader_book_session').first()).token_box,null)
 const count=f.calls.length;assert.equal((await f.request(path(1,'search'),{query:'合成书'},ck)).status,403);assert.equal(f.calls.length,count)
 assert.deepEqual(f.calls,['/login','/account','/search'])
})
for(const mode of ['legacy path','shared static JSONPath','reviewed fixed HTTP and branch rules'])test('private search options and explicit page continuation '+mode+': fixed payloads, opaque references, cap and directory return',async t=>{
 const projected=mode!=='legacy path',transported=mode==='reviewed fixed HTTP and branch rules'
 const f=await makeFixture(t,{structured:true,paged:true,projected,transported}),admin=await f.adminLogin()
 await f.request(prefix+'/enable',{},admin)
 const a=await f.open(admin),b=await f.open(admin);await f.login(a);await f.login(b);await f.login(a,2)
 const before=f.calls.length
 for(const body of [{query:'合成书'},{query:'合成书',o0:'8'},{query:'合成书',o0:'2'},{query:'合成书',o0:'1',page:'2'},{query:'合成书',o0:'https://example.com'}])
  assert.equal((await f.request(path(1,'search'),body,a)).status,403)
 assert.equal(f.calls.length,before)
 const result=await f.request(path(1,'search'),{query:'合成书',o0:'1'},a);assert.equal(result.status,200)
 const html=await result.text(),next=actionHandle(html,'search-page');assert.match(html,/第1页合成书/);assert.doesNotMatch(html,/错误占位书|不允许的外部网页|forbidden.example.com/);if(transported)assert.match(html,/1 条不符合已审核普通文字条件/)
 const stepCount=f.calls.length
 for(const [ck,id] of [[b,1],[a,2]])assert.equal((await f.request(path(id,'search-page'),{handle:next},ck)).status,403)
 assert.equal((await f.request(path(1,'search-page'),{handle:next+'x'},a)).status,403)
 assert.equal((await f.request(path(1,'search-page'),{page:'2'},a)).status,403)
 assert.equal(f.calls.length,stepCount)
 const nextResult=await f.request(path(1,'search-page'),{handle:next},a);assert.equal(nextResult.status,200)
 const second=await nextResult.text();assert.match(second,/第2页合成书/);assert.match(second,/已达本次审核分页上限/);assert.doesNotMatch(second,/\/search-page"/)
 const detail=await f.request(path(1,'detail'),{handle:actionHandle(second,'detail')},a);assert.equal(detail.status,200)
 const directory=await f.request(path(1,'toc'),{handle:actionHandle(await detail.text(),'toc')},a);assert.equal(directory.status,200)
 const dirPage=await directory.text(),tocNext=actionHandle(dirPage,'toc-page');assert.match(dirPage,/第一章|第1章/);assert.doesNotMatch(dirPage,/第2章|错误占位章节|不允许的媒体条目|forbidden.example.com/);if(transported)assert.match(dirPage,/1 条不符合已审核普通文字条件/)
 const page=await f.request(path(1,'toc-page'),{handle:tocNext},a);assert.equal(page.status,200)
 const page2=await page.text();assert.match(page2,/第2章/);assert.doesNotMatch(page2,/下一页目录/)
 const chapter=await f.request(path(1,'chapter'),{handle:actionHandle(page2,'chapter')},a);assert.equal(chapter.status,200)
 const chapterHtml=await chapter.text();assert.match(chapterHtml,/原创合成正文/);assert.match(chapterHtml,/返回本页目录/);assert.doesNotMatch(chapterHtml,/错误旧正文/);assert.match(chapterHtml,/<p>原创合成正文。<\/p><p>&lt;script&gt;不执行&lt;\/script&gt;<\/p>/)
 const returned=await f.request(path(1,'toc-page'),{handle:actionHandle(chapterHtml,'toc-page')},a);assert.equal(returned.status,200);assert.match(await returned.text(),/第2章/)
 assert.deepEqual(f.calls.slice(before),['/search','/search','/detail','/toc','/toc','/chapter','/toc'])
 await f.db.prepare('UPDATE personal_reader_book_session SET expires_at=0 WHERE source_id=1').run()
 const end=f.calls.length;assert.equal((await f.request(path(1,'toc-page'),{handle:tocNext},a)).status,403);assert.equal(f.calls.length,end)
 // A separate currently verified grant's continuations also die on explicit revoke.
 const fresh=await f.open(admin);await f.login(fresh)
 const search=await f.request(path(1,'search'),{query:'合成书',o0:'1'},fresh)
 const revokedHandle=actionHandle(await search.text(),'search-page')
 assert.equal((await f.request(prefix+'/source/1/revoke',{},fresh)).status,303)
 const rejected=f.calls.length;assert.equal((await f.request(path(1,'search-page'),{handle:revokedHandle},fresh)).status,403);assert.equal(f.calls.length,rejected)
})
test('private pagination rejects malformed continuation marker and stops without retry',async t=>{
 const f=await makeFixture(t,{structured:true,paged:true,badPage:true}),admin=await f.adminLogin()
 await f.request(prefix+'/enable',{},admin);const a=await f.open(admin);await f.login(a)
 assert.equal((await f.request(path(1,'search'),{query:'合成书',o0:'1'},a)).status,403)
 assert.deepEqual(f.calls,['/login','/account','/search']);assert.equal((await f.db.prepare('SELECT token_box FROM personal_reader_book_session').first()).token_box,null)
})
test('private missing static paragraph selector fails closed, never falls back to old text or requests more',async t=>{
 const f=await makeFixture(t,{structured:true,paged:true,projected:true,badProjection:true}),admin=await f.adminLogin()
 await f.request(prefix+'/enable',{},admin);const a=await f.open(admin);await f.login(a)
 const first=await f.request(path(1,'search'),{query:'合成书',o0:'1'},a)
 const second=await f.request(path(1,'search-page'),{handle:actionHandle(await first.text(),'search-page')},a)
 const detail=await f.request(path(1,'detail'),{handle:actionHandle(await second.text(),'detail')},a)
 const toc=await f.request(path(1,'toc'),{handle:actionHandle(await detail.text(),'toc')},a)
 const next=await f.request(path(1,'toc-page'),{handle:actionHandle(await toc.text(),'toc-page')},a)
 const result=await f.request(path(1,'chapter'),{handle:actionHandle(await next.text(),'chapter')},a)
 assert.equal(result.status,403);assert.doesNotMatch(await result.text(),/错误旧正文|原创合成正文/)
 assert.equal((await f.db.prepare('SELECT token_box FROM personal_reader_book_session').first()).token_box,null)
 assert.deepEqual(f.calls,['/login','/account','/search','/search','/detail','/toc','/toc','/chapter'])
})
test('reviewed fixed mixed-request provider rejects the external-HTML detail branch without exposing it or issuing any extra request',async t=>{
 const f=await makeFixture(t,{structured:true,paged:true,projected:true,transported:true,blockedDetail:true}),admin=await f.adminLogin()
 await f.request(prefix+'/enable',{},admin);const a=await f.open(admin);await f.login(a)
 const first=await f.request(path(1,'search'),{query:'合成书',o0:'1'},a)
 const second=await f.request(path(1,'search-page'),{handle:actionHandle(await first.text(),'search-page')},a)
 const result=await f.request(path(1,'detail'),{handle:actionHandle(await second.text(),'detail')},a)
 assert.equal(result.status,403);assert.doesNotMatch(await result.text(),/forbidden.example.com|合成简介|name="handle"/)
 assert.equal((await f.db.prepare('SELECT token_box FROM personal_reader_book_session').first()).token_box,null)
 assert.deepEqual(f.calls,['/login','/account','/search','/search','/detail'])
})
test('reviewed numeric IDs, safe static JSON string, and first-page-only normal requests without a continuation marker',async t=>{
 const f=await makeFixture(t,{transported:true,numeric:true}),admin=await f.adminLogin()
 await f.request(prefix+'/enable',{},admin);const a=await f.open(admin);await f.login(a)
 const found=await f.request(path(1,'search'),{query:'合成书'},a);assert.equal(found.status,200)
 const html=await found.text();assert.match(html,/数字书号/);assert.doesNotMatch(html,/123456789|下一页搜索结果/)
 const detail=await f.request(path(1,'detail'),{handle:actionHandle(html,'detail')},a);assert.equal(detail.status,200)
 const toc=await f.request(path(1,'toc'),{handle:actionHandle(await detail.text(),'toc')},a);assert.equal(toc.status,200)
 const directory=await toc.text();assert.match(directory,/数字章节/);assert.doesNotMatch(directory,/987654321|下一页目录/)
 const chapter=await f.request(path(1,'chapter'),{handle:actionHandle(directory,'chapter')},a);assert.equal(chapter.status,200);assert.match(await chapter.text(),/合法合成正文/)
 assert.deepEqual(f.calls,['/login','/account','/search','/detail','/toc','/chapter'])
})
for(const scopeMatch of [false,true])test('reviewed sibling fields project ordinary refs, prior TOC title binds to titleless body, no book field sent to chapter '+(scopeMatch?'matched scope':'fixed Unicode scope'),async t=>{
 const f=await makeFixture(t,{siblings:true,scopeMatch}),admin=await f.adminLogin()
 await f.request(prefix+'/enable',{},admin);const a=await f.open(admin),b=await f.open(admin);await f.login(a);await f.login(b);await f.login(a,2)
 const search=await f.request(path(1,'search'),{query:'合成书'},a);assert.equal(search.status,200)
 const found=await search.text();assert.match(found,/真实形状合成书/);assert.doesNotMatch(found,/123456789|never-include|不允许的来源|不允许的类别/)
 if(!scopeMatch)assert.match(found,/2 条不符合已审核普通文字条件/)
 const detail=await f.request(path(1,'detail'),{handle:actionHandle(found,'detail')},a);assert.equal(detail.status,200)
 const toc=await f.request(path(1,'toc'),{handle:actionHandle(await detail.text(),'toc')},a);assert.equal(toc.status,200)
 const directory=await toc.text(),chapterHandle=actionHandle(directory,'chapter');assert.match(directory,/目录中的真实标题/);assert.doesNotMatch(chapterHandle,/目录中的真实标题|987654321/)
 const count=f.calls.length
 for(const [ck,src] of [[b,1],[a,2]])assert.equal((await f.request(path(src,'chapter'),{handle:chapterHandle},ck)).status,403)
 assert.equal((await f.request(path(1,'chapter'),{handle:chapterHandle, title:'伪造标题'},a)).status,403)
 assert.equal(f.calls.length,count)
 const chapter=await f.request(path(1,'chapter'),{handle:chapterHandle},a);assert.equal(chapter.status,200)
 const html=await chapter.text();assert.match(html,/<h1>目录中的真实标题<\/h1>/);assert.match(html,/真实形状合成正文。&lt;script&gt;字面&lt;\/script&gt;/);assert.doesNotMatch(html,/<script>/)
 assert.deepEqual(f.calls.slice(count),['/chapter'])
 await f.request(prefix+'/source/1/revoke',{},a);const revoked=f.calls.length;assert.equal((await f.request(path(1,'chapter'),{handle:chapterHandle},a)).status,403);assert.equal(f.calls.length,revoked)
})
for(const mismatch of ['source','category','error'])test('schema-only sibling projection rejects wrong scope or explicit normal error before rendering '+mismatch,async t=>{
 const f=await makeFixture(t,{siblings:true,scopeMatch:true,mismatched:mismatch,schemaError:mismatch==='error'}),admin=await f.adminLogin()
 await f.request(prefix+'/enable',{},admin);const a=await f.open(admin);await f.login(a)
 const search=await f.request(path(1,'search'),{query:'合成书'},a);const detail=await f.request(path(1,'detail'),{handle:actionHandle(await search.text(),'detail')},a)
 const toc=await f.request(path(1,'toc'),{handle:actionHandle(await detail.text(),'toc')},a)
 if(mismatch!=='error'){assert.equal(toc.status,403);const html=await toc.text();assert.doesNotMatch(html,/目录中的真实标题|name="handle"/);assert.match(html,/data-private-diagnostic="reference-scope"/);assert.equal(f.calls.at(-1),'/toc')}
 else {const chapter=await f.request(path(1,'chapter'),{handle:actionHandle(await toc.text(),'chapter')},a);assert.equal(chapter.status,403);assert.doesNotMatch(await chapter.text(),/不可显示的内容|normal synthetic error/)}
 assert.equal((await f.db.prepare('SELECT token_box FROM personal_reader_book_session').first()).token_box,null)
})
test('schema-only content response with empty expected list fails closed and never guesses more',async t=>{
 const f=await makeFixture(t,{siblings:true,emptySiblings:true}),admin=await f.adminLogin()
 await f.request(prefix+'/enable',{},admin);const a=await f.open(admin);await f.login(a)
 const res=await f.request(path(1,'search'),{query:'合成书'},a);assert.equal(res.status,403);assert.doesNotMatch(await res.text(),/name="handle"|下一页/)
 assert.deepEqual(f.calls,['/login','/account','/search'])
 assert.equal((await f.db.prepare('SELECT token_box FROM personal_reader_book_session').first()).token_box,null)
})
// The diagnostic route must never echo these synthetic sensitive values.
const diagnosticRedactions=/fixture-diagnostic-do-not-render|forbidden\.example\.com|fixture-only-cookie-token|fixture-member-password|合成书/
for(const [mode,expected] of [
 ['forbidden','forbidden'],['rate-limit','rate-limit'],['upstream-status','upstream-status'],
 ['response-mime','response-mime'],['response-json','response-json'],['byte-limit','response-byte-limit'],['declared-limit','response-byte-limit'],
 ['structure-limit','response-structure-limit'],['array-limit','response-structure-limit'],['result-limit','response-result-limit'],['selector-limit','response-selector-limit'],['unsafe-key','response-shape'],
 ['response-shape','response-shape'],['error-marker','error-marker'],['ordinary-marker','ordinary-marker'],
 ['empty-list','empty-list'],['filtered-list','filtered-list'],['response-reference','response-reference'],['response-fields','response-fields']
])test('private diagnostic fixed '+expected+' for isolated '+mode+', no response echo, one call and revoked grant',async t=>{
 const f=await makeFixture(t,{siblings:true,scopeMatch:true,diagnosticMode:mode,selectorBudget:mode==='selector-limit'}),admin=await f.adminLogin()
 await f.request(prefix+'/enable',{},admin);const a=await f.open(admin);await f.login(a)
 const denied=await f.request(path(1,'search'),{query:'合成书'},a);assert.equal(denied.status,403)
 assert.match(denied.headers.get('Cache-Control'),/no-store/)
 const html=await denied.text();assert.match(html,new RegExp('data-private-diagnostic="'+expected+'"'));assert.doesNotMatch(html,diagnosticRedactions)
 assert.deepEqual(f.calls,['/login','/account','/search'])
 assert.equal((await f.db.prepare('SELECT token_box FROM personal_reader_book_session').first()).token_box,null)
 const second=await f.request(path(1,'search'),{query:'合成书'},a);assert.equal(second.status,403);assert.doesNotMatch(await second.text(),/data-private-diagnostic/)
 assert.deepEqual(f.calls,['/login','/account','/search'])
})
test('large bounded search and TOC project only ordinary results without extra calls',async t=>{
 const f=await makeFixture(t,{siblings:true,scopeMatch:true,largeLists:true}),admin=await f.adminLogin()
 await f.request(prefix+'/enable',{},admin);const a=await f.open(admin);await f.login(a)
 const start=process.cpuUsage(),memory=process.memoryUsage(),wall=performance.now()
 const search=await f.request(path(1,'search'),{query:'合成书'},a);assert.equal(search.status,200)
 const found=await search.text();assert.match(found,/真实形状合成书/);assert.match(found,/96 条不符合已审核普通文字条件/);assert.doesNotMatch(found,/never-include|不允许的来源|forbidden.example.com/)
 const detail=await f.request(path(1,'detail'),{handle:actionHandle(found,'detail')},a);assert.equal(detail.status,200)
 const toc=await f.request(path(1,'toc'),{handle:actionHandle(await detail.text(),'toc')},a);assert.equal(toc.status,200)
 const directory=await toc.text();assert.match(directory,/目录中的真实标题/);assert.match(directory,/120 条不符合已审核普通文字条件/);assert.doesNotMatch(directory,/never-include|不允许的媒体条目/)
 const chapter=await f.request(path(1,'chapter'),{handle:actionHandle(directory,'chapter')},a);assert.equal(chapter.status,200);assert.match(await chapter.text(),/真实形状合成正文/)
 assert.deepEqual(f.calls,['/login','/account','/search','/detail','/toc','/chapter'])
 const cpu=process.cpuUsage(start);console.log('Local synthetic test harness aggregate, NOT Worker CPU: elapsed ms',Math.round(performance.now()-wall),'Node user+sys ms',Math.round((cpu.user+cpu.system)/1000),'Node heap delta KiB',Math.round((process.memoryUsage().heapUsed-memory.heapUsed)/1024))
})
for(const largeDetail of [true,false])test('detail/chapter byte budget stays 64 KiB: '+(largeDetail?'detail':'chapter'),async t=>{
 const f=await makeFixture(t,{siblings:true,scopeMatch:true,largeDetail,largeChapter:!largeDetail}),admin=await f.adminLogin()
 await f.request(prefix+'/enable',{},admin);const a=await f.open(admin);await f.login(a)
 const search=await f.request(path(1,'search'),{query:'合成书'},a);assert.equal(search.status,200)
 const detail=await f.request(path(1,'detail'),{handle:actionHandle(await search.text(),'detail')},a)
 let failure=detail
 if(!largeDetail){assert.equal(detail.status,200);const toc=await f.request(path(1,'toc'),{handle:actionHandle(await detail.text(),'toc')},a);assert.equal(toc.status,200);failure=await f.request(path(1,'chapter'),{handle:actionHandle(await toc.text(),'chapter')},a)}
 assert.equal(failure.status,403);assert.match(await failure.text(),/data-private-diagnostic="response-byte-limit"/)
 assert.deepEqual(f.calls,largeDetail?['/login','/account','/search','/detail']:['/login','/account','/search','/detail','/toc','/chapter'])
 assert.equal((await f.db.prepare('SELECT token_box FROM personal_reader_book_session').first()).token_box,null)
})
test('private diagnostic actual fixed request timeout does not render delayed response or retry',{timeout:20000},async t=>{
 const f=await makeFixture(t,{siblings:true,scopeMatch:true,diagnosticMode:'timeout'}),admin=await f.adminLogin()
 await f.request(prefix+'/enable',{},admin);const a=await f.open(admin);await f.login(a)
 const response=await f.request(path(1,'search'),{query:'合成书'},a);assert.equal(response.status,403)
 const html=await response.text();assert.match(html,/data-private-diagnostic="timeout"/);assert.doesNotMatch(html,diagnosticRedactions)
 assert.deepEqual(f.calls,['/login','/account','/search'])
 assert.equal((await f.db.prepare('SELECT token_box FROM personal_reader_book_session').first()).token_box,null)
})
test('legacy explicit success can still return an empty list; rejected malformed local request and unauthenticated caller see only allowed fixed diagnostics',async t=>{
 const f=await makeFixture(t,{diagnosticMode:'empty-list'}),admin=await f.adminLogin()
 await f.request(prefix+'/enable',{},admin);const a=await f.open(admin);await f.login(a)
 const noReader=await f.request(path(1,'search'),{query:'合成书'},admin);assert.equal(noReader.status,403);assert.doesNotMatch(await noReader.text(),/data-private-diagnostic/)
 const noAdmin=await f.request(path(1,'search'),{query:'合成书'});assert.equal(noAdmin.status,403);assert.doesNotMatch(await noAdmin.text(),/data-private-diagnostic/)
 const bad=await f.request(path(1,'search'),{query:'',url:'https://forbidden.example.com'},a);assert.equal(bad.status,403);const badHtml=await bad.text();assert.match(badHtml,/data-private-diagnostic="request"/);assert.doesNotMatch(badHtml,diagnosticRedactions)
 const invalidHandle=await f.request(path(1,'chapter'),{handle:'invalid'},a);assert.equal(invalidHandle.status,403);assert.match(await invalidHandle.text(),/data-private-diagnostic="request-reference"/)
 assert.deepEqual(f.calls,['/login','/account'])
 const empty=await f.request(path(1,'search'),{query:'合成书'},a);assert.equal(empty.status,200);const html=await empty.text();assert.match(html,/符合列表结构的空结果/);assert.doesNotMatch(html,/data-private-diagnostic/)
 assert.ok((await f.db.prepare('SELECT token_box FROM personal_reader_book_session').first()).token_box)
 f.failSearch('success-marker');const failed=await f.request(path(1,'search'),{query:'合成书'},a);assert.equal(failed.status,403);assert.match(await failed.text(),/data-private-diagnostic="success-marker"/)
 assert.equal((await f.db.prepare('SELECT token_box FROM personal_reader_book_session').first()).token_box,null)
 assert.deepEqual(f.calls,['/login','/account','/search','/search'])
})
test('shared D1: inspection does not revoke, explicit public global close revokes all private and demo grants without changing ordinary sources',async t=>{
 const f=await makeFixture(t,{shared:true}),pub=f.publicRequest
 const publicAdmin=await pub('/api/auth/login',{password:adminPassword});assert.equal(publicAdmin.status,200)
 const pubCookie=headersCookie(publicAdmin)
 assert.equal((await pub(prefix+'/settings',{enabled:true},pubCookie)).status,200)
 const publicReader=await pub(prefix+'/open',{},pubCookie);assert.equal(publicReader.status,200)
 const demo=pubCookie+'; '+headersCookie(publicReader)
 const begin=await pub(prefix+'/begin',{},demo);assert.equal(begin.status,200)
 assert.equal((await pub(prefix+'/confirm',{requestId:(await begin.json()).requestId},demo)).status,200)
 assert.equal((await pub(prefix+'/chapter',undefined,demo)).status,200)
 const admin=await f.adminLogin(),a=await f.open(admin),b=await f.open(admin)
 await f.login(a);await f.login(a,2);await f.login(b)
 const snapshot=async()=>await Promise.all(['personal_reader_session','personal_reader_authorization','personal_reader_book_session'].map(async table=>(await f.db.prepare('SELECT COUNT(*) AS n FROM '+table).first()).n))
 assert.deepEqual(await snapshot(),[3,1,3])
 const ordinary=await(await pub('/api/read/sources')).json()
 assert.ok(JSON.stringify(ordinary).includes('合成普通源'))
 const publicRead=async()=>{const sign=await pub('/api/read/sign',{base:upstream,sourceId:3});assert.equal(sign.status,200);const {key}=await sign.json();const r=await pub('/proxy/fetch?k='+encodeURIComponent(key)+'&u='+encodeURIComponent(upstream+'/probe'));assert.equal(r.status,200);assert.deepEqual(await r.json(),{content:'普通公开合成正文'})}
 await publicRead()
 const before=f.calls.length
 // Reading settings (including after UI folding/reopening) is read-only.
 for(let i=0;i<2;i++)assert.deepEqual(await(await pub(prefix+'/settings',undefined,pubCookie)).json(),{enabled:true})
 assert.deepEqual(await snapshot(),[3,1,3]);assert.equal(f.calls.length,before)
 assert.equal((await f.request(path(1,'search'),{query:'合成书'},a)).status,200)
 assert.equal((await f.request(path(1,'search'),{query:'合成书'},b)).status,200)
 assert.equal((await pub(prefix+'/settings',{enabled:false},pubCookie)).status,200)
 assert.deepEqual(await snapshot(),[0,0,0])
 const count=f.calls.length
 for(const [ck,src] of [[a,1],[a,2],[b,1]])assert.equal((await f.request(path(src,'search'),{query:'合成书'},ck)).status,403)
 assert.equal((await pub(prefix+'/chapter',undefined,demo)).status,403)
 assert.equal(f.calls.length,count)
 assert.deepEqual(await(await pub('/api/read/sources')).json(),ordinary)
 await publicRead()
 assert.deepEqual(await(await pub(prefix+'/settings',undefined,pubCookie)).json(),{enabled:false})
})
for(const revoke of ['source-change','reader-exit','local-revoke'])test('private chapter in flight cannot render after '+revoke,async t=>{
 const f=await makeFixture(t),admin=await f.adminLogin();await f.request(prefix+'/enable',{},admin);const a=await f.open(admin);await f.login(a)
 const book=handle(await(await f.request(path(1,'search'),{query:'合成书'},a)).text())
 const chapter=handle(await(await f.request(path(1,'toc'),{handle:book},a)).text())
 f.hold();const pending=f.request(path(1,'chapter'),{handle:chapter},a)
 try{
  for(let i=0;i<100&&f.calls.at(-1)!=='/chapter';i++)await pause(25)
  assert.equal(f.calls.at(-1),'/chapter')
  if(revoke==='source-change')await f.db.prepare('UPDATE book_sources SET is_special=0 WHERE id=1').run()
  else if(revoke==='reader-exit')assert.equal((await f.request(prefix+'/exit',{},a)).status,303)
  else assert.equal((await f.request(prefix+'/source/1/revoke',{},a)).status,303)
 }finally{f.release()}
 const result=await pending;assert.equal(result.status,403);const html=await result.text();assert.doesNotMatch(html,/原创合成正文/);if(revoke==='reader-exit')assert.doesNotMatch(html,/data-private-diagnostic/);else assert.match(html,/data-private-diagnostic="authorization"/)
 assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM personal_reader_book_session').first()).n,0)
})
for(const mode of ['denial','redirect','rate-limit'])test('remote '+mode+' invalidates local private grant and is never followed',async t=>{
 const f=await makeFixture(t),admin=await f.adminLogin();await f.request(prefix+'/enable',{},admin);const a=await f.open(admin);await f.login(a)
 const book=handle(await(await f.request(path(1,'search'),{query:'合成书'},a)).text())
 const chapter=handle(await(await f.request(path(1,'toc'),{handle:book},a)).text())
 if(mode==='denial')f.fail();else if(mode==='redirect')f.redirect();else f.limit();assert.equal((await f.request(path(1,'chapter'),{handle:chapter},a)).status,403)
 assert.equal((await f.db.prepare('SELECT token_box FROM personal_reader_book_session').first()).token_box,null)
 const count=f.calls.length;assert.equal((await f.request(path(1,'chapter'),{handle:chapter},a)).status,403);assert.equal(f.calls.length,count)
})
test('real Chrome private reader clean host-only UI: actual login and search/detail/toc/chapter, independent browser isolation',{timeout:120000,skip:process.env.GITHUB_ACTIONS!=='true'&&process.env.MOE_ACCOUNT_CHROME!=='1'},async t=>{
 const f=await makeFixture(t,{manualCleanup:true,siblings:true,scopeMatch:true,largeLists:true}),port=9528,driver=spawn('chromedriver',['--port='+port,'--allowed-ips=127.0.0.1'],{stdio:'ignore'}),endpoint='http://127.0.0.1:'+port,ids=[]
 let publicServer
 async function wd(p,body,method=body===undefined?'GET':'POST',timeout=30000){const r=await fetch(endpoint+p,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(timeout)});const {value}=await r.json();if(!r.ok||value?.error)throw Error('WebDriver failure '+(value?.error||r.status));return value}
 t.after(async()=>{try{await Promise.all(ids.map(id=>wd('/session/'+id,undefined,'DELETE',3000).catch(()=>{})))}finally{driver.kill();if(publicServer){publicServer.closeAllConnections();await new Promise(resolve=>publicServer.close(resolve))}await f.mf.dispose()}})
 let ready=false;for(let i=0;i<60;i++){try{if((await wd('/status')).ready){ready=true;break}}catch{}await pause(100)}assert.ok(ready)
 async function browser(){
  const s=await wd('/session',{capabilities:{alwaysMatch:{browserName:'chrome',acceptInsecureCerts:true,pageLoadStrategy:'eager',timeouts:{pageLoad:20000,script:10000,implicit:0},'goog:chromeOptions':{args:['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--no-default-browser-check','--disable-component-update','--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost','--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1, EXCLUDE localhost']}}}})
  ids.push(s.sessionId);const call=(p,b)=>wd('/session/'+s.sessionId+p,b),js=script=>call('/execute/sync',{script,args:[]})
  const el=async sel=>(await call('/element',{using:'css selector',value:sel}))['element-6066-11e4-a52e-4f735466cecf']
  const click=async sel=>call('/element/'+await el(sel)+'/click',{})
  const fill=async(sel,text)=>call('/element/'+await el(sel)+'/value',{text})
  const wait=async text=>{for(let i=0;i<100;i++){if(await js('return document.body?.textContent.includes('+JSON.stringify(text)+')'))return;await pause(100)}throw Error('missing private UI '+text)}
  await call('/url',{url:f.root+'/'});await fill('input[name=password]',adminPassword);await click('form button');for(let i=0;i<100;i++){if(await js("return !!document.querySelector('form[action$=\"/enable\"],form[action$=\"/open\"]')"))break;await pause(100)}
  if(await js("return !!document.querySelector('form[action$=\"/enable\"]')")){await click('form[action$="/enable"] button');await wait('开启独立个人会话')}
  await click('form[action$="/open"] button');await wait('本人私有阅读')
  return {call,js,click,fill,wait,version:s.capabilities.browserVersion}
 }
 console.log('private reader Chrome: starting independent browsers')
 const a=await browser(),b=await browser()
 console.log('private reader Chrome: both independent reader sessions ready')
 assert.equal(await b.js('return !document.querySelector("input[name=query]")'),true)
 await a.click('a[href$="/1/login-page"]')
 let handles=[];for(let i=0;i<80;i++){handles=await a.call('/window/handles');if(handles.length===2)break;await pause(100)}
 assert.equal(handles.length,2);const old=await a.call('/window');await a.call('/window',{handle:handles.find(h=>h!==old)})
 await a.wait('本人书源登录');assert.equal(await a.js('return window.opener===null&&!document.querySelector("script")'),true)
 await a.fill('input[name=username]',username);await a.fill('input[name=password]',password);await a.click('input[name=consent]');await a.click('form button');await a.wait('账号状态已验证');console.log('private reader Chrome: normal synthetic account state verified')
 await a.call('/window',{handle:old});await a.call('/url',{url:f.root+portal});await a.wait('搜索');await a.fill('form[action$="/1/search"] input[name=query]','合成书');await a.click('form[action$="/1/search"] button');await a.wait('真实形状合成书')
 assert.equal(await a.js('return !document.body.textContent.includes("不允许的来源")&&!document.body.textContent.includes("不允许的类别")&&!document.body.textContent.includes("123456789")&&document.body.textContent.includes("96 条不符合已审核普通文字条件")&&!document.body.textContent.includes("never-include")'),true)
 await a.click('form[action$="/1/detail"] button');await a.wait('合成简介');await a.click('form[action$="/1/toc"] button');await a.wait('目录中的真实标题');assert.equal(await a.js('return document.body.textContent.includes("120 条不符合已审核普通文字条件")&&!document.body.textContent.includes("never-include")'),true);await a.click('form[action$="/1/chapter"] button');await a.wait('真实形状合成正文')
 assert.equal(await a.js('return !document.querySelector("script")&&document.querySelector("article").textContent.includes("<script>字面</script>")&&document.querySelector("h1").textContent==="目录中的真实标题"'),true)
 assert.equal(await b.js('return !document.querySelector("article")&&!document.querySelector("input[name=query]")'),true)
 assert.deepEqual(f.calls,['/login','/account','/search','/detail','/toc','/chapter'])
 console.log('private reader Chrome: sibling projected chapter displayed with prior TOC title before cross-origin checks')
 publicServer=createServer((_req,res)=>{res.setHeader('Content-Type','text/html');res.setHeader('Connection','close');res.end('<!doctype html><p>synthetic public origin</p>')})
 await new Promise(resolve=>publicServer.listen(0,'127.0.0.1',resolve))
 await a.call('/url',{url:'http://localhost:'+publicServer.address().port})
 const blocked=await a.call('/execute/async',{script:`const done=arguments[0];fetch(${JSON.stringify(f.root+portal)},{credentials:'include'}).then(()=>done(false)).catch(()=>done(true))`,args:[]})
 assert.equal(blocked,true)
 const blockedChapter=await a.call('/execute/async',{script:`const done=arguments[0];fetch(${JSON.stringify(f.root+path(1,'chapter'))},{credentials:'include',method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'handle=invalid'}).then(()=>done(false)).catch(()=>done(true))`,args:[]})
 assert.equal(blockedChapter,true)
 assert.deepEqual(f.calls,['/login','/account','/search','/detail','/toc','/chapter'])
 f.failSearch('filtered-list')
 await a.call('/url',{url:f.root+portal});await a.wait('搜索')
 await a.fill('form[action$="/1/search"] input[name=query]','合成书');await a.click('form[action$="/1/search"] button')
 await a.wait('所有条目均不符合审核筛选条件')
 assert.equal(await a.js('return document.querySelector("[data-private-diagnostic]").dataset.privateDiagnostic==="filtered-list"&&!document.documentElement.outerHTML.includes("fixture-diagnostic-do-not-render")&&!document.documentElement.outerHTML.includes("forbidden.example.com")&&!document.querySelector("script")'),true)
 assert.deepEqual(f.calls,['/login','/account','/search','/detail','/toc','/chapter','/search'])
 await a.call('/url',{url:f.root+portal});await a.wait('invalid')
 assert.equal(await b.js('return !document.querySelector("[data-private-diagnostic]")&&!document.querySelector("input[name=query]")'),true)
 console.log('PASS actual private reader clean entry, bounded large sibling/titleless text and fixed filtered-list diagnostic without raw response; independent Chrome browser; Chrome',a.version)
})
