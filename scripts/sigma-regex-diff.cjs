// Fixed ordinary body-text replacement fixtures compared to JVM Pattern.
// This neither runs source scripts nor loads any external data.
const assert=require('node:assert/strict')
const {join}=require('node:path')
const {execFileSync}=require('node:child_process')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const rows=execFileSync('java',[join(__dirname,'fixtures/SigmaRegexReference.java')],{encoding:'utf8',timeout:20000}).replace(/\r?\n$/,'').split(/\r?\n/).map(line=>line.split('\t').map(s=>Buffer.from(s,'base64').toString('utf8')))
const dir=mkdtempSync(join(tmpdir(),'moe-regex-diff-'))
try {
 const bundle=join(dir,'fixture.cjs')
 require('esbuild').buildSync({entryPoints:[join(__dirname,'../web/src/lib/sigmaTextRules.ts')],platform:'node',bundle:true,format:'cjs',outfile:bundle,logLevel:'silent'})
 const {purify}=require(bundle)
 let failures=0
 for(const [text,pattern,replacement,mode,expected] of rows){
  const actual=purify(text,'##'+pattern+'##'+replacement+(mode==='first'?'###':''))
  try{assert.equal(actual,expected);console.log('PASS',pattern,replacement,mode)}
  catch{failures++;console.log('DIFF',JSON.stringify({pattern,replacement,mode,expected,actual}))}
 }
 console.log('SUMMARY',rows.length-failures,'/',rows.length,'ordinary Java regex replacement cases match')
 if(failures)process.exitCode=1
}finally{rmSync(dir,{recursive:true,force:true})}
