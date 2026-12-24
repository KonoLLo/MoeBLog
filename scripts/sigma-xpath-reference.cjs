// Actual pinned JsoupXpath library vs standard JVM XPath on fixed synthetic
// markup. No browser, source rules, external pages, document fetch or scripts.
const assert=require('node:assert/strict')
const {join,delimiter}=require('node:path')
const {createHash}=require('node:crypto')
const {readFileSync}=require('node:fs')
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
const out=execFileSync('java',['-cp',jars.join(delimiter),join(__dirname,'fixtures/SigmaXPathReference.java')],{encoding:'utf8',timeout:20000})
const cases=out.replace(/\r?\n$/,'').split(/\r?\n/).map(line=>{const [id,...values]=line.split('\t');const [rule,reference,standard]=values.map(s=>Buffer.from(s,'base64').toString('utf8'));return {id,rule,reference,standard}})
const differences=cases.filter(x=>x.reference!==x.standard)
for(const c of cases)console.log(c.reference===c.standard?'MATCH':'DIFF',JSON.stringify(c))
console.log('SUMMARY',cases.length-differences.length,'/',cases.length,'standard XPath comparisons match; browser not tested')
// Guard the observed divergence baseline so later dependency changes are visible.
assert.deepEqual(differences.map(x=>x.id),['union','global-first','string','element-shape'])
