// One user-supplied static configuration, exercised with completely synthetic
// response bodies and local fixture addresses. This cannot certify a live source.
const assert=require('node:assert/strict')
const {readFileSync,mkdtempSync,rmSync}=require('node:fs')
const {join}=require('node:path')
const {createHash}=require('node:crypto')
const {tmpdir}=require('node:os')
const {DOMParser}=require('linkedom')
const input=process.env.MOE_BOOK_IMPORT_FIXTURE,index=Number(process.env.MOE_BOOK_SAMPLE_INDEX)
if(!input||!Number.isSafeInteger(index)||index<1||index>1000)throw Error('Provide the authorized source definition file and one row index')
const dir=mkdtempSync(join(tmpdir(),'moe-provided-fixture-')),fixture=join(dir,'fixture.cjs'),origin='https://fixture.invalid'
let externalRequests=0
const requested=[]
const routes=new Map()
const nativeFetch=globalThis.fetch
const nativeParser=globalThis.DOMParser
globalThis.DOMParser=class{parseFromString(text,mime){return new DOMParser().parseFromString(/<html(?:\s|>)/i.test(text)?text:'<html><head></head><body>'+text+'</body></html>',mime)}}
globalThis.fetch=async(input,init)=>{
 if(init?.signal?.aborted)throw new DOMException('Cancelled','AbortError')
 const request=new URL(String(input),'https://local.invalid')
 if(request.origin==='https://local.invalid'&&request.pathname==='/api/read/sign')return Response.json({key:'isolated-fixture-key',ttl:3600})
 if(request.origin==='https://local.invalid'&&request.pathname==='/proxy/fetch'){
  const target=request.searchParams.get('u'),route=routes.get(target)
  if(route){requested.push(target);return new Response(route,{headers:{'content-type':'text/html; charset=utf-8'}})}
 }
 externalRequests++;throw Error('Unexpected request blocked: no external network permitted')
}
async function main(){
 require('esbuild').buildSync({stdin:{contents:"export * from './web/src/lib/bookSource'; export * from './src/lib/bookImport';",resolveDir:join(__dirname,'..'),loader:'ts'},bundle:true,format:'cjs',platform:'node',outfile:fixture,alias:{'@':join(__dirname,'../web/src')},logLevel:'silent'})
 const book=require(fixture)
 const fileBytes=readFileSync(input)
 const sourceDefinitionSha256=createHash('sha256').update(fileBytes).digest('hex')
 const raw=JSON.parse(fileBytes.toString('utf8').replace(/^\uFEFF/,''))
 const items=book.bookImportRows(raw),row=items[index-1]
 assert.ok(row,'Requested row missing')
 const {value,reason}=book.validateBookImport(row);assert.ok(value,reason)
 const original=value.rule
 // We deliberately discard every endpoint and header. Only the user-provided
 // static selection rules are reused; URLs in synthetic HTML target the fixture.
 const keys=['ruleExplore','ruleSearch','ruleBookInfo','ruleToc','ruleContent']
 for(const k of keys){assert.ok(original[k]);assert.ok(Object.values(original[k]).every(x=>typeof x!=='string'||!/@(?:js|webjs|put|get):|<\/?js>|\{\{/i.test(x)),'Dynamic source rule excluded')}
 assert.ok(!/@(?:js|webjs|put|get):|<\/?js>/i.test(original.exploreUrl??''),'Dynamic classification excluded')
 const categories=book.parseStaticExploreText(original.exploreUrl??'')
 assert.ok(categories.length>0,'Original category definition has no labels')
 const chosen=categories[0].name
 // This fixture matches the selected static definition's existing selectors;
 // it is test data, not a site-specific production parser or fallback.
 const src={bookSourceUrl:origin,bookSourceName:'合成验收',bookSourceType:0,enabledExplore:true,searchUrl:'/search?q={{key}}&page={{page}}',exploreUrl:JSON.stringify([{title:chosen,url:'/category?page={{page}}'}])}
 for(const k of keys)src[k]={...original[k]}
 delete src.ruleSearch.url;delete src.ruleExplore.url
 const name='合成验收故事',author='合成作者'
 routes.set(origin+'/category?page=1','<div class="listbg"><span class="title"><a href="/book/1">'+name+'</a></span><span class="mainGreen"><a>'+author+'</a></span><a class="img"><img src="/cover.png"></a><div style="color:inherit">合成简介</div></div>')
 routes.set(origin+'/search?q='+encodeURIComponent('验收')+'&page=1','<div class="searchTopic"><a class="searchtitle" href="/book/1">'+name+'</a><span>作者：'+author+'</span></div>')
 routes.set(origin+'/book/1','<article class="panel"><h3>《'+name+'》</h3></article><div class="kv"><a>'+author+'</a><p>分类：合成类别</p></div><div class="pic"><img src="/cover.png"></div><div class="intro-panel"><div class="desc">合成故事简介</div></div><a href="/toc/1">在线阅读</a>')
 routes.set(origin+'/toc/1','<ul class="chapter-list"><li><a href="/chapter/1">第一章</a></li><li><a href="/chapter/2">第二章</a></li></ul>')
 routes.set(origin+'/chapter/1','<div id="view_content_txt"><p>独立合成第一段。</p><p>独立合成第二段。</p></div>')
 const result={row:index,originalCategories:categories.length,import:'pass',category:'not_tested',search:'not_tested',detail:'not_tested',toc:'not_tested',body:'not_tested',actualSource:'not_verified'}
 const local=await book.parseExploreUrl(src)
 assert.equal(local[0].name,chosen)
 const found=await book.explore(src,local[0].url,1)
 assert.equal(found.length,1);assert.equal(found[0].name,name);assert.equal(found[0].author,author);assert.equal(found[0].url,origin+'/book/1');result.category='synthetic_pass'
 const hits=await book.search(src,'验收',1)
 assert.equal(hits.length,1);assert.equal(hits[0].name,name);assert.equal(hits[0].author,author);assert.equal(hits[0].url,origin+'/book/1');result.search='synthetic_pass'
 const detail=await book.bookInfo(src,hits[0].url)
 assert.equal(detail.name,name);assert.equal(detail.author,author);assert.equal(detail.kind,'合成类别');assert.equal(detail.intro,'合成故事简介');assert.equal(detail.tocUrl,origin+'/toc/1');result.detail='synthetic_pass'
 const toc=await book.toc(src,hits[0].url,detail.tocUrl)
 assert.equal(toc.length,2);assert.deepEqual(toc.map(c=>c.name),['第一章','第二章']);assert.equal(toc[0].url,origin+'/chapter/1');result.toc='synthetic_pass'
 const body=await book.chapterContent(src,toc[0],{nextChapterUrls:[toc[1].url]})
 assert.match(body,/独立合成第一段/);assert.match(body,/独立合成第二段/);assert.ok(!requested.includes(origin+'/chapter/2'));result.body='synthetic_pass'
 assert.equal(externalRequests,0)
 console.log(JSON.stringify({...result,sourceDefinitionSha256,syntheticResponseRequests:requested.length,externalNetworkRequests:externalRequests},null,2))
}
main().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>{globalThis.fetch=nativeFetch;globalThis.DOMParser=nativeParser;rmSync(dir,{recursive:true,force:true})})
