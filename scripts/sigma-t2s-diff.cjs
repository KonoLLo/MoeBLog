// Optional comparison against the same-version upstream conversion library, not the Android app's custom exclusions.
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {createHash}=require('node:crypto')
const {execFileSync}=require('node:child_process')
const vm=require('node:vm')
const jar=process.env.MOE_T2S_REFERENCE_JAR
if(!jar)throw Error('Provide verified quick-transfer-core 0.2.17 jar in MOE_T2S_REFERENCE_JAR')
assert.equal(createHash('sha256').update(readFileSync(jar)).digest('hex'),'35736484ea26ae4452bd24c713c61a171f80b5fd842ab17c5c6411c3d5fa7a70')
const stdout=execFileSync('java',['-cp',jar,join(__dirname,'fixtures/SigmaT2sReference.java')],{encoding:'utf8',timeout:20000})
const rows=stdout.replace(/\r?\n$/,'').split(/\r?\n/).map(line=>line.split('\t').map(s=>Buffer.from(s,'base64').toString('utf8')))
const source=readFileSync(join(__dirname,'../public/workers/book-source-sandbox.html'),'utf8')
const start=source.indexOf('function createRunner(env)'),end=source.indexOf('var hostWindow = window',start)
assert.ok(start>=0&&end>start)
const context=vm.createContext(Object.create(null))
vm.runInContext('var self=globalThis,replies=[],receive; class TextEncoder{encode(v){return Uint8Array.from(unescape(encodeURIComponent(String(v))),c=>c.charCodeAt(0))}};('+source.slice(start,end).trim()+')({post:function(v){replies.push(v)},onMessage:function(f){receive=f}});',context,{timeout:1000})
let failures=0
for(const [input,expected] of rows){
 const msg={flag:'moe-book-source-sandbox',kind:'eval',id:1,code:'java.t2s(result)',result:input,baseUrl:'https://fixture.invalid/',net:{},selectionCache:{}}
 const response=JSON.parse(vm.runInContext('receive('+JSON.stringify(msg)+');JSON.stringify(replies[replies.length-1])',context,{timeout:1000}))
 try{assert.equal(response.ok,true,response.error);assert.equal(response.value,expected);console.log('PASS',JSON.stringify(input))}
 catch(e){failures++;console.log('DIFF',JSON.stringify({input,expected,response}))}
}
console.log('SUMMARY',rows.length-failures,'/',rows.length,'base dictionary reference cases match')
if(failures)process.exitCode=1
