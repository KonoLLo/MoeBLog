// The bounded title-only numeric matcher versus actual pinned Jsoup on
// synthetic text. This does not enable arbitrary regex or JS selectors.
const assert=require('node:assert/strict')
const {readFileSync,mkdtempSync,rmSync}=require('node:fs')
const {join}=require('node:path')
const {tmpdir}=require('node:os')
const {createHash}=require('node:crypto')
const {execFileSync}=require('node:child_process')
const {DOMParser}=require('linkedom')
globalThis.DOMParser=DOMParser
const jar=process.env.MOE_JSOUP_REFERENCE_JAR
if(!jar)throw Error('Provide verified Jsoup 1.16.2 jar in MOE_JSOUP_REFERENCE_JAR')
assert.equal(createHash('sha256').update(readFileSync(jar)).digest('hex'),'a73a1eb5d02b51490547c46485e30f4f14e68af3624840b57abe8c4580a00b83')
const rows=execFileSync('java',['-cp',jar,join(__dirname,'fixtures/SigmaTitleMatchesReference.java')],{encoding:'utf8',timeout:20000}).replace(/\r?\n$/,'').split(/\r?\n/).map(line=>{const [id,...rest]=line.split('\t');return [id,...rest.map(v=>Buffer.from(v,'base64').toString('utf8'))]})
const dir=mkdtempSync(join(tmpdir(),'moe-title-diff-'))
try{const bundle=join(dir,'fixture.cjs');require('esbuild').buildSync({entryPoints:[join(__dirname,'../web/src/lib/legadoSelection.ts')],bundle:true,platform:'node',format:'cjs',outfile:bundle,logLevel:'silent'});const {chapterTitleText}=require(bundle);let failed=0;for(const [id,input,rule,expected] of rows){const actual=chapterTitleText(rule,input);try{assert.equal(actual,expected);console.log('PASS',id)}catch{failed++;console.log('DIFF',id,JSON.stringify({actual,expected}))}}console.log('SUMMARY',rows.length-failed,'/',rows.length,'numeric chapter-title reference cases match');if(failed)process.exitCode=1}finally{rmSync(dir,{recursive:true,force:true})}
