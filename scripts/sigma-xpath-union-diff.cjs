// Actual reference XPath unions vs our pure merge applied to independent JVM
// XPath operand results. This is not a browser-runtime XPath certification.
const assert=require('node:assert/strict')
const {join,delimiter}=require('node:path')
const {createHash}=require('node:crypto')
const {readFileSync,mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {execFileSync}=require('node:child_process')
const root=process.env.MOE_XPATH_REFERENCE_DIR
if(!root)throw Error('Provide verified XPath reference jars in MOE_XPATH_REFERENCE_DIR')
const pinned={
 'JsoupXpath-2.5.3.jar':'1bcd0643910663a6eb0e506803011b9145b5192b8905b1522ab07d0702ce394a',
 'jsoup-1.16.2.jar':'a73a1eb5d02b51490547c46485e30f4f14e68af3624840b57abe8c4580a00b83',
 'commons-lang3-3.12.0.jar':'d919d904486c037f8d193412da0c92e22a9fa24230b9d67a57855c5c31c7e94e',
 'antlr4-runtime-4.7.2.jar':'4c518b87d4bdff8b44cd8cbc1af816e944b62a3fe5b80b781501cf1f4759bbc4',
 'slf4j-api-1.7.36.jar':'d3ef575e3e4979678dc01bf1dcce51021493b4d11fb7f1be8ad982877c16a1c0'
}
const jars=Object.entries(pinned).map(([name,digest])=>{const file=join(root,name);assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'),digest);return file})
const out=execFileSync('java',['-cp',jars.join(delimiter),join(__dirname,'fixtures/SigmaXPathUnionReference.java')],{encoding:'utf8',timeout:20000})
const decode=s=>Buffer.from(s,'base64').toString('utf8')
const cases=out.replace(/\r?\n$/,'').split(/\r?\n/).map(line=>{
 const [id,rule,expected,...rest]=line.split('\t'),atoms=new Map()
 for(let i=0;i<rest.length;){const atom=decode(rest[i++]),n=Number(rest[i++]);atoms.set(atom,rest.slice(i,i+n).map(decode));i+=n}
 return {id,rule:decode(rule),expected:decode(expected),atoms}
})
const dir=mkdtempSync(join(tmpdir(),'moe-xpath-union-'))
try{
 const bundle=join(dir,'fixture.cjs')
 require('esbuild').buildSync({entryPoints:[join(__dirname,'../web/src/lib/sigmaXPathText.ts')],bundle:true,platform:'node',format:'cjs',outfile:bundle,logLevel:'silent'})
 const {evaluateSigmaXPathText}=require(bundle)
 let failures=0
 for(const c of cases){const actual=evaluateSigmaXPathText(c.rule,part=>c.atoms.get(part));try{assert.equal(actual,c.expected);console.log('PASS',c.id)}catch{failures++;console.log('DIFF',JSON.stringify({id:c.id,actual,expected:c.expected}))}}
 console.log('SUMMARY',cases.length-failures,'/',cases.length,'pure union merges match the reference library')
 if(failures)process.exitCode=1
}finally{rmSync(dir,{recursive:true,force:true})}
