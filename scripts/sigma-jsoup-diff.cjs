// Optional differential fixture for the exact library version pinned by
// the reference repository. No sites, real rules, user data or network.
// The caller provides a verified jar; this script never downloads anything.
const {execFileSync}=require('node:child_process')
const {readFileSync,mkdtempSync,rmSync}=require('node:fs')
const {createHash}=require('node:crypto')
const {tmpdir}=require('node:os')
const {join,resolve}=require('node:path')
const assert=require('node:assert/strict')
const {DOMParser}=require('linkedom')
const jar=process.env.MOE_JSOUP_REFERENCE_JAR
if(!jar)throw Error('Provide the verified Jsoup 1.16.2 jar in MOE_JSOUP_REFERENCE_JAR')
const digest=createHash('sha256').update(readFileSync(jar)).digest('hex')
assert.equal(digest,'a73a1eb5d02b51490547c46485e30f4f14e68af3624840b57abe8c4580a00b83')
const result=execFileSync('java',['-cp',resolve(jar),join(__dirname,'fixtures/SigmaJsoupReference.java')],{encoding:'utf8',timeout:20000})
const reference=Object.fromEntries(result.trimEnd().split(/\r?\n/).map(line=>{
 const [key,values='']=line.split('\t');return [key,values?values.split(',').map(s=>Buffer.from(s,'base64').toString('utf8')):[]]
}))
const fixtures=[
 ['css',"<div class='card'><b class='name'>甲</b></div><div class='card'><b class='name'>乙</b></div>",'.card .name','text'],
 ['text-selector',"<dl id='list'><dt>其他</dt><dd><a>序</a></dd><dt>章节</dt><dd><a>一</a></dd><dd><a>二</a></dd></dl>",'#list dt:contains(章节) ~ dd a','text'],
 ['negation',"<div id='body'><p>测试文字</p><p>示例广告</p><p>另一段</p></div>",'#body p:not(:contains(示例广告))','text'],
 ['sibling-eq',"<ul><li class='candidate'>甲首</li><li class='candidate'>甲乙</li></ul><ul><li>其他</li><li class='candidate'>乙丙</li></ul>",'li.candidate:eq(1)','text'],
 ['sibling-lt',"<ul><li>一</li><li>二</li></ul><ul><li>三</li><li>四</li></ul>",'li:lt(1)','text'],
 ['sibling-gt',"<ul><li>一</li><li>二</li></ul><ul><li>三</li><li>四</li></ul>",'li:gt(0)','text'],
 ['own-text',"<div id='note'> 甲  <b>仅子元素</b>\n 乙 </div>",'#note','ownText'],
 ['text-nodes',"<div id='note'> 甲  <b>仅子元素</b>\n <i>子元素</i> 乙 </div>",'#note','textNodes'],
 ['preformatted',"<div id='note'>甲<pre>乙  丙\n丁</pre>戊</div>",'#note','text'],
 ['hybrid-text',"<div class='info'><p>忽略</p><p><span>合成作者</span></p></div>",'class.info@p.1@span','text',true],
 ['hybrid-body',"<section class='body'><div>忽略</div><div>甲<span>子元素</span>乙</div></section>",'class.body@div.1','textNodes',true],
 ['normalized-text',"<div id='note'>甲<span>乙</span>  丙 \n <p>丁</p><p>戊</p><script>非正文</script></div>",'#note','text'],
]
const dir=mkdtempSync(join(tmpdir(),'moe-jsoup-diff-'))
try{
 const bundle=join(dir,'fixture.cjs')
 require('esbuild').buildSync({entryPoints:[join(__dirname,'../web/src/lib/sigmaStaticResolver.ts')],platform:'node',bundle:true,format:'cjs',outfile:bundle,logLevel:'silent'})
 const {resolveStaticDomTextValues,sigmaJsoupIndexSelectors}=require(bundle)
 let failed=0
 for(const [id,body,selector,attr,hybrid] of fixtures){
  const doc=new DOMParser().parseFromString('<html><body>'+body+'</body></html>','text/html')
  const actual=resolveStaticDomTextValues(doc,(hybrid?selector:'@css:'+sigmaJsoupIndexSelectors(selector))+'@'+attr)
  try{assert.deepEqual(actual,reference[id]);console.log('PASS',id)}catch{failed++;console.log('DIFF',id,JSON.stringify({actual,reference:reference[id]}))}
 }
 console.log('SUMMARY',fixtures.length-failed,'/',fixtures.length,'reference library cases match')
 if(failed)process.exitCode=1
}finally{rmSync(dir,{recursive:true,force:true})}
