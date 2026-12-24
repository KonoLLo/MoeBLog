// Fixed serialized synthetic elements in the existing V8 runner vs pinned
// Jsoup text/ownText/Elements.text. No real source, browser, network or script
// from an uploaded rule is executed.
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {createHash}=require('node:crypto')
const {execFileSync}=require('node:child_process')
const vm=require('node:vm')
const jar=process.env.MOE_JSOUP_REFERENCE_JAR
if(!jar)throw Error('Provide verified Jsoup 1.16.2 jar in MOE_JSOUP_REFERENCE_JAR')
assert.equal(createHash('sha256').update(readFileSync(jar)).digest('hex'),'a73a1eb5d02b51490547c46485e30f4f14e68af3624840b57abe8c4580a00b83')
const out=execFileSync('java',['-cp',jar,join(__dirname,'fixtures/SigmaJsoupDynamicTextReference.java')],{encoding:'utf8',timeout:20000})
const cases=out.replace(/\r?\n$/,'').split(/\r?\n/).map(line=>{const [key,encoded]=line.split('\t');return {key,expected:Buffer.from(encoded,'base64').toString('utf8')}})
const elements=[
 {tag:'p',children:['甲',{tag:'span',children:['乙']},'丙']},
 {tag:'p',children:['丁',{tag:'br'},'戊']},
 {tag:'pre',children:['甲   乙\n丙']},
 {tag:'p',children:['甲',{tag:'script',children:['隐藏']},'乙']},
 {tag:'div',children:['甲',{tag:'p',children:['乙']},'丙',{tag:'script',children:['x']},'丁',{tag:'br'},'戊',{tag:'span',children:['己']},'庚']},
]
const source=readFileSync(join(__dirname,'../public/workers/book-source-sandbox.html'),'utf8')
const start=source.indexOf('function createRunner(env)'),end=source.indexOf('var hostWindow = window',start)
assert.ok(start>=0&&end>start)
const context=vm.createContext(Object.create(null))
vm.runInContext('var self=globalThis,replies=[],receive; class TextEncoder{encode(v){return Uint8Array.from(unescape(encodeURIComponent(String(v))),c=>c.charCodeAt(0))}};('+source.slice(start,end).trim()+')({post:function(v){replies.push(v)},onMessage:function(f){receive=f}});',context,{timeout:1000})
let failures=0
for(const c of cases){
 const [mode,i]=c.key.split('-');const code=mode==='list'?'result.text()':`result.get(${Number(i)}).${mode==='own'?'ownText':'text'}()`
 const msg={flag:'moe-book-source-sandbox',kind:'eval',id:1,code,elements,baseUrl:'https://fixture.invalid/',net:{},selectionCache:{}}
 const res=JSON.parse(vm.runInContext('receive('+JSON.stringify(msg)+');JSON.stringify(replies[replies.length-1])',context,{timeout:1000}))
 try{assert.equal(res.ok,true,res.error);assert.equal(res.value,c.expected);console.log('PASS',c.key)}catch{failures++;console.log('DIFF',JSON.stringify({key:c.key,expected:c.expected,actual:res.value}))}
}
console.log('SUMMARY',cases.length-failures,'/',cases.length,'dynamic text reference cases match')
if(failures)process.exitCode=1
