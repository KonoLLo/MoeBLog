// Optional differential fixture for Sigma's exact JSONPath dependency.
// All payloads and selectors are fixed synthetic data; no network or user script.
const {execFileSync}=require('node:child_process')
const {readFileSync,mkdtempSync,rmSync}=require('node:fs')
const {createHash}=require('node:crypto')
const {tmpdir}=require('node:os')
const {join,delimiter}=require('node:path')
const assert=require('node:assert/strict')
const root=process.env.MOE_JSONPATH_REFERENCE_DIR
if(!root)throw Error('Provide verified JSONPath 2.10.0 runtime jars in MOE_JSONPATH_REFERENCE_DIR')
const pinned={
 'json-path-2.10.0.jar':'890daa95dd3892d34d9fabc27cd5153656e6f369358625c88f4dc7b79cbd6c5a',
 'json-smart-2.6.0.jar':'1ae4b561458afb540be8ec5c6dbb4f2e715a319a7ae64854998aaf924770d61b',
 'accessors-smart-2.6.0.jar':'222c9f547bb20a99fc486403a398352d1306fb671b38abd7ecab6401df170e61',
 'slf4j-api-2.0.17.jar':'7b751d952061954d5abfed7181c1f645d336091b679891591d63329c622eb832',
 'asm-9.7.1.jar':'8cadd43ac5eb6d09de05faecca38b917a040bb9139c7edeb4cc81c740b713281',
}
const jars=Object.entries(pinned).map(([name,digest])=>{
 const file=join(root,name)
 assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'),digest)
 return file
})
const stdout=execFileSync('java',['-cp',jars.join(delimiter),join(__dirname,'fixtures/SigmaJsonPathReference.java')],{encoding:'utf8',timeout:20000})
const reference=Object.fromEntries(stdout.trim().split(/\r?\n/).map(line=>{
 const [key,value]=line.split('\t');return [key,JSON.parse(Buffer.from(value,'base64').toString('utf8'))]
}))
const data={items:[{name:'甲',visible:true,kind:'text',n:0},{name:'乙',visible:false,kind:'text',n:10},{name:'丙',visible:true,kind:'image',n:8},{name:'a&&b',visible:true,kind:'image',n:1}],meta:{'a.b':'点',zero:0,ok:false}}
const rules={
 field:'$.items[0].name',zero:'$.meta.zero',false:'$.meta.ok',
 'negative-index':'$.items[-1].name',union:'$.items[0,2].name',slice:'$.items[0:2].name',
 wildcard:'$.items[*].name',recursive:'$..name','quoted-dot':"$.meta['a.b']",
 'literal-filter':'$.items[?(@.n>=8)].name','compound-or':'$.items[?(@.visible==true || @.n>=8)].name',
 'compound-nested':"$.items[?(@.visible==true && (@.kind=='text' || @.n>=8))].name",
 'quoted-operator':"$.items[?(@.name=='a&&b')].name",missing:'$.meta.missing'
}
const dir=mkdtempSync(join(tmpdir(),'moe-jsonpath-diff-'))
try{
 const bundle=join(dir,'fixture.cjs')
 require('esbuild').buildSync({entryPoints:[join(__dirname,'../src/lib/legadoJsonPath.ts')],platform:'node',bundle:true,format:'cjs',outfile:bundle,logLevel:'silent'})
 const {jsonPath}=require(bundle)
 let failed=0
 for(const [id,rule] of Object.entries(rules)){
  const actual=jsonPath(data,rule,{logicalFilters:true})
  try{assert.deepEqual(actual,reference[id]);console.log('PASS',id)}catch{failed++;console.log('DIFF',id,JSON.stringify({actual,reference:reference[id]}))}
 }
 console.log('SUMMARY',Object.keys(rules).length-failed,'/',Object.keys(rules).length,'reference library cases match')
 if(failed)process.exitCode=1
}finally{rmSync(dir,{recursive:true,force:true})}
