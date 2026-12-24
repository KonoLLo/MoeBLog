// Bounded, data-only selector contract probes for each supplied source.
// Synthetic nodes are constructed from a deliberately narrow grammar; this
// cannot verify real page structure, source availability or content accuracy.
// No source JS, arbitrary regex, credentials, addresses or network requests.
const fs=require('node:fs'),path=require('node:path'),{tmpdir}=require('node:os'),{DOMParser}=require('linkedom')
const assert=require('node:assert/strict'),{createHash}=require('node:crypto')
const input=process.argv[2],output=process.argv[3]
if(!input||!output)throw Error('Usage: node scripts/book-offline-field-probes.cjs <authorized definitions.json> <report.csv>')
const dir=fs.mkdtempSync(path.join(tmpdir(),'moe-rule-probes-'))
let network=0
globalThis.fetch=async()=>{network++;throw Error('Network disabled for probes')}
const bundle=path.join(dir,'bundle.cjs')
require('esbuild').buildSync({stdin:{contents:"export {bookImportRows,validateBookImport} from './src/lib/bookImport'; export {parseStaticExploreText} from './web/src/lib/bookSource'; export * from './web/src/lib/sigmaStaticResolver'; export {scanSigmaOperators} from './web/src/lib/sigmaRuleCore';",resolveDir:path.join(__dirname,'..'),loader:'ts'},platform:'node',bundle:true,format:'cjs',outfile:bundle,alias:{'@':path.join(__dirname,'../web/src')},logLevel:'silent'})
const esbuild=require('esbuild')
const lib=require(bundle),origin='https://fixture.invalid/',marker='MOE_验收_文本',address='https://fixture.invalid/probe-marker'
const tags=new Set(['div','p','span','a','li','ul','ol','dt','dd','dl','h1','h2','h3','h4','h5','h6','article','section','main','nav','header','footer','table','tbody','tr','td','th','img','em','strong','b','i','small','label','figure','figcaption','time','br','body','html'])
const safeKey=k=>/^[\p{L}\p{N}_-]{1,80}$/u.test(k)&&!['__proto__','constructor','prototype'].includes(k.toLowerCase())
const safeAttr=k=>['text','html','ownText','textNodes','href','src','title','alt','id','class','value'].includes(k)||/^data-[a-z0-9_-]{1,48}$/i.test(k)
const nonempty=x=>typeof x==='string'&&x.trim()!==''
function node(tag='div'){return {tag,attrs:Object.create(null),children:[],own:''}}
function append(parent,child){parent.children.push(child);return child}
function cssStep(token){
 if(!token||token.length>100)return
 let rest=token,tag='div',classes=[],id='',attribute='',index=0,negative=false
 const ix=rest.match(/:(?:eq|nth-child)\(\s*(\d{1,2})\s*\)$/i)
 if(ix){index=Number(ix[1])-(ix[0].toLowerCase().startsWith(':nth-child')?1:0);if(index<0||index>8)return;rest=rest.slice(0,-ix[0].length)}
 else {const indexed=rest.match(/^(.+)\.(-?\d{1,2})$/);if(indexed){const n=Number(indexed[2]);if(Math.abs(n)>8)return;negative=n<0;index=n<0?-n-1:n;rest=indexed[1]}}
 const at=rest.match(/\[([a-z][a-z0-9_-]{0,30})\]$/i)
 if(at){if(!['id','class','style','title','alt','data-original','data-src','href','src'].includes(at[1]))return;attribute=at[1];rest=rest.slice(0,-at[0].length)}
 const start=rest.match(/^(\*|[A-Za-z][A-Za-z0-9-]*)/)
 if(start){tag=start[1]==='*'?'div':start[1].toLowerCase();rest=rest.slice(start[0].length)}
 if(!tags.has(tag)||['body','html'].includes(tag))return
 while(rest){const m=rest.match(/^([.#])([\p{L}\p{N}_-]+)/u);if(!m||!safeKey(m[2]))return;if(m[1]==='#'){if(id)return;id=m[2]}else classes.push(m[2]);rest=rest.slice(m[0].length)}
 const make=()=>{const n=node(tag);if(classes.length)n.attrs.class=classes.join(' ');if(id)n.attrs.id=id;if(attribute&&!Object.hasOwn(n.attrs,attribute))n.attrs[attribute]=attribute==='href'||attribute==='src'?address:'fixture';return n}
 return {index,negative,make}
}
function legacyStep(token){
 const m=/^(children|(?:class|tag|id|text)\.[\p{L}\p{N}_-]+)(?:\.(-?\d{1,2})|\[\s*(-?\d{1,2})\s*\])?$/u.exec(token)
 if(!m)return
 const [kind,name]=m[1].split('.'),raw=Number(m[2]??m[3]??0);if(Math.abs(raw)>8)return
 const index=raw<0?Math.max(0,-raw-1):raw
 const make=()=>{const n=node(kind==='tag'&&tags.has(name)?name:'div');if(kind==='tag'&&(!tags.has(name)||['html','body'].includes(name)))return;if(kind==='class')n.attrs.class=name;if(kind==='id')n.attrs.id=name;if(kind==='text')n.own=name;return n}
 return {index,negative:raw<0,make}
}
function addStep(parent,step){
 const count=step.negative?step.index+1:step.index+1;let selected
 for(let n=0;n<count;n++){const child=step.make();if(!child)return;append(parent,child);if(n===(step.negative?0:step.index))selected=child}
 return selected
}
function htmlFixture(rule,kind){
 const raw=rule.replace(/^@css:\s*/i,'')
 const root=node();let steps,attr='text'
 if(lib.isReadRule(raw)){const parsed=lib.splitRead(raw);steps=parsed.path;attr=parsed.attr}
 else {steps=lib.cssSteps(raw);const last=steps.at(-1)||'';if(kind!=='list'&&safeAttr(last)&&(steps.length>1||safeAttr(raw)))attr=steps.pop();else if(kind!=='list'&&steps.length>1)return}
 if(!safeAttr(attr)||!steps.length&&kind==='list')return
 let cur=root
 for(const step of steps){
  if(!step)continue
  const legacy=legacyStep(step)
  if(legacy){cur=addStep(cur,legacy);if(!cur)return;continue}
  // Only simple descendant/child chains; no pseudo expressions, URL literals,
  // complex attributes, sibling combinators, arbitrary regular expressions.
  const tokens=step.trim().replace(/\s*>\s*/g,' ').split(/\s+/)
  if(tokens.length>8)return
  for(const token of tokens){const parsed=cssStep(token);if(!parsed)return;cur=addStep(cur,parsed);if(!cur)return}
 }
 if(attr==='href'||attr==='src')cur.attrs[attr]=address
 else if(!['text','html','ownText','textNodes'].includes(attr)){
   if(cur.attrs[attr])return // Selector fixes this attribute; don't invalidate it.
   cur.attrs[attr]=marker
 }
 if(!['img','br'].includes(cur.tag))cur.own+=(cur.own?' ':'')+marker
 else if(['text','html','ownText','textNodes'].includes(attr))return
 function build(doc,n){const el=doc.createElement(n.tag);for(const [k,v] of Object.entries(n.attrs))el.setAttribute(k,v);if(n.own)el.appendChild(doc.createTextNode(n.own));for(const c of n.children)el.appendChild(build(doc,c));return el}
 const doc=new DOMParser().parseFromString('<html><body></body></html>','text/html'),host=build(doc,root);doc.body.appendChild(host)
 return {root:host,expected:attr==='href'||attr==='src'?address:marker,kind:'html'}
}
function jsonFixture(rule,kind){
 const r=rule.replace(/^@json:\s*/i,'')
 if(r==='$')return kind==='address'?undefined:{root:[marker],expected:marker,kind:'json'}
 if(!r.startsWith('$'))return
 let rest=r.slice(1),parts=[]
 while(rest){
  const m=rest.match(/^(?:\.([\p{L}\p{N}_-]+)|\[(['"])([\p{L}\p{N}_-]+)\2\]|\[(\*|[0-4])\])/u)
  if(!m||parts.length>=10)return
  const key=m[1]??m[3];if(key!==undefined&&!safeKey(key))return
  parts.push(key!==undefined?key:Number(m[4]==='*'?0:m[4]));rest=rest.slice(m[0].length)
 }
 if(!parts.length)return
 const expected=kind==='address'?address:marker
 let v=kind==='list'?(typeof parts.at(-1)==='number'?marker:[marker]):expected
 for(let i=parts.length-1;i>=0;i--){const p=parts[i];if(typeof p==='number'){const a=Array(p+1).fill(null);a[p]=v;v=a}else v={[p]:v}}
 return {root:v,expected,kind:'json'}
}
function probeAtom(rule,kind,key){
 if(!nonempty(rule)||rule.length>512)return '未覆盖'
 let clean=rule.trim().replace(/^@@/,'')
 if(/^@xpath:|^\.?\//i.test(clean)||/:regex\(/i.test(clean))return '未覆盖'
 if(kind==='metadata')clean=lib.sigmaJsoupIndexSelectors(lib.legacyMetadataIndexes(clean))
 const fixture=/^(?:@json:)?\$/i.test(clean)?jsonFixture(clean,kind):htmlFixture(clean,kind)
 if(!fixture)return '未覆盖'
 try{
  if(kind==='list'){
   const items=lib.resolveStaticList(fixture.root,clean,clean)
   const match=x=>typeof x==='string'?x===marker:typeof x==='object'&&x?.textContent?.includes(marker)
   if(items.some(match))return '通过'
   // This is a local bounded selector candidate only, not proof that the
   // source's full row context satisfies the runtime safe-origin gate.
   return fixture.kind==='html'&&['bookList','chapterList'].includes(key)&&lib.resolveStaticLegacyHybridList(fixture.root,clean)?.some(match)?'候选通过':'不符'
  }
  // The actual static text resolver, with a constant local address resolver.
  const resolveAddress=(v,base)=>{try{const u=new URL(v,base);return u.origin===new URL(origin).origin?u.href:''}catch{return ''}}
  const text=kind==='metadata'&&fixture.kind==='html'?lib.resolveStaticDomTextValues(fixture.root,clean)?.join('\n'):kind==='body'&&fixture.kind==='html'?lib.resolveStaticHybridText(fixture.root,clean):undefined
  const actual=text??lib.resolveStaticText(fixture.root,clean.replace(/^@(?:json|css):\s*/i,''),origin,kind!=='address',resolveAddress)
  if(typeof actual==='string'&&actual.includes(fixture.expected))return '通过'
  if(kind==='address'&&fixture.kind==='html'&&['bookUrl','chapterUrl','tocUrl'].includes(key)&&lib.resolveStaticOrdinaryHref(fixture.root,clean)===fixture.expected)return '候选通过'
  // Covers and automatic next-page targets remain disabled in the new path.
  // Their result is raw-attribute inspection only, never a runtime recovery.
  if(kind==='address'&&fixture.kind==='html'&&['coverUrl','nextContentUrl','nextTocUrl'].includes(key)&&lib.resolveStaticOrdinaryRawAttribute(fixture.root,clean,key==='coverUrl'?'src':'href')===fixture.expected)return '仅隔离通过'
  return '不符'
 }catch{return '不符'}
}
function probeField(value,kind,key){
 if(!nonempty(value))return {status:'缺项',passed:0,total:0,issues:0}
 const rule=value.trim()
 if(/@(?:js|webjs|put|get):|<\/?js>|\{\{/i.test(rule))return {status:'动态未执行',passed:0,total:0,issues:0}
 if(/:regex\(/i.test(rule))return {status:'原版不支持',passed:0,total:0,issues:0}
 const cleanup=rule.includes('##'),selector=rule.split('##',1)[0].trim()
 if(!selector)return {status:'待复杂验证',passed:0,total:0,issues:0}
 const scan=lib.scanSigmaOperators(selector)
 if(!scan.balanced||scan.parts.length>16)return {status:'待复杂验证',passed:0,total:0,issues:0}
 const results=scan.parts.map(p=>probeAtom(p,kind,key)),passed=results.filter(x=>x==='通过').length,candidate=results.filter(x=>x==='候选通过').length,isolated=results.filter(x=>x==='仅隔离通过').length,issues=results.filter(x=>x==='不符').length,total=passed+candidate+isolated+issues
 // A composition/replacement is not exercised by the atom probe. Never claim
 // the whole field or stage passed from individually matching atoms.
 const status=issues?'合成探针不符':candidate?'受限回退候选通过':isolated?'仅隔离提取通过':passed&&passed===results.length&&!cleanup&&!scan.operators.length?'合成原子通过':passed?'部分合成通过':'待复杂验证'
 return {status,passed,total,issues,candidate,isolated}
}
// Parse fixed script text syntax only. Unknown/mixed templates stay unverified.
function syntaxAudit(rule){
  let pass=0,fail=0,unclassified=0
  function check(code){
    if(!code.trim()||code.length>65536){unclassified++;return}
    try{esbuild.transformSync('function fixture(){\n'+code+'\n}',{loader:'js',logLevel:'silent'});pass++}catch{fail++}
  }
  function inspect(value,key){
    if(typeof value!=='string'||!value.trim())return
    if(key==='jsLib'){check(value);return}
    if(/@webjs:|^webJs$/i.test(value)||/webjs|callback/i.test(key)){unclassified++;return}
    if(/<js>/i.test(value)){
      const blocks=[...value.matchAll(/<js>([\s\S]*?)<\/js>/gi)]
      if(!blocks.length||(value.match(/<js>/gi)?.length??0)!==blocks.length){unclassified++;return}
      for(const block of blocks)check(block[1]);return
    }
    const start=value.indexOf('@js:')
    if(start>=0){const body=value.slice(start+4);if(body.includes('##')||body.includes('@js:'))unclassified++;else check(body);return}
    if(/@(?:put|get):|\{\{(?!\s*(?:key|keyword|searchKey|page)\s*\}\})/i.test(value))unclassified++
  }
  for(const key of ['jsLib','header','exploreUrl','searchUrl'])inspect(rule[key],key)
  for(const key of ['ruleExplore','ruleSearch','ruleBookInfo','ruleToc','ruleContent'])if(rule[key]&&typeof rule[key]==='object')for(const [name,value] of Object.entries(rule[key]))inspect(value,name)
  return {pass,fail,unclassified}
}
const specs={ruleExplore:{bookList:'list',name:'metadata',bookUrl:'address',author:'metadata',intro:'metadata',coverUrl:'address'},ruleSearch:{bookList:'list',name:'metadata',bookUrl:'address',author:'metadata',intro:'metadata',kind:'metadata',lastChapter:'metadata',coverUrl:'address',wordCount:'metadata'},ruleBookInfo:{name:'metadata',author:'metadata',intro:'metadata',kind:'metadata',lastChapter:'metadata',updateTime:'metadata',wordCount:'metadata',coverUrl:'address',tocUrl:'address'},ruleToc:{chapterList:'list',chapterName:'metadata',chapterUrl:'address',nextTocUrl:'address'},ruleContent:{content:'body',nextContentUrl:'address',title:'metadata'}}
const required={ruleExplore:['bookList','name','bookUrl'],ruleSearch:['bookList','name','bookUrl'],ruleBookInfo:['name'],ruleToc:['chapterList','chapterName','chapterUrl'],ruleContent:['content']}
const csv=x=>'"'+(String(x??'').match(/^[=+\-@\t\r\n]/)?"'":'')+String(x??'').replaceAll('"','""')+'"'
function run(){
 if(fs.statSync(input).size>10000000)throw Error('File too large')
 const inputBytes=fs.readFileSync(input),sourceHash=createHash('sha256').update(inputBytes).digest('hex')
 const rows=lib.bookImportRows(JSON.parse(inputBytes.toString('utf8').replace(/^\uFEFF/,'')))
 let verifiedSyntheticRow=0
 if(process.env.MOE_BOOK_SAMPLE_EVIDENCE){
   const evidence=JSON.parse(fs.readFileSync(process.env.MOE_BOOK_SAMPLE_EVIDENCE,'utf8'))
   if(evidence.sourceDefinitionSha256!==sourceHash||!Number.isSafeInteger(evidence.row)||evidence.row<1||evidence.row>rows.length||evidence.actualSource!=='not_verified'||evidence.externalNetworkRequests!==0||!['category','search','detail','toc','body'].every(k=>evidence[k]==='synthetic_pass'))throw Error('Sample fixture evidence did not match this source definition file')
   verifiedSyntheticRow=evidence.row
 }
 if(rows.length>1000)throw Error('Too many sources')
 const statusCounts={},out=[],fieldDetails=[];let totalPassed=0,totalProbed=0,totalIssues=0,totalCandidates=0,totalIsolated=0,fully=0,syntaxPassed=0,syntaxFailed=0,syntaxUnclassified=0
 for(const [i,row] of rows.entries()){
  const {value}=lib.validateBookImport(row)
  if(!value){out.push([i+1,'','导入失败','',0,'未测','未测','未测','未测','未测',0,0,0,0,0,0,0,0,0,'未执行完整链路','未验证']);continue}
  const r=value.rule,name=value.name,syntax=syntaxAudit(r),sourceDynamic=!!r.jsLib||/@(?:js|webjs|put|get):|<\/?js>/i.test(r.header??'')
  let categories='未配置',count=0
  if(r.enabledExplore===false)categories='禁用'
  else if(nonempty(r.exploreUrl)){const labels=lib.parseStaticExploreText(r.exploreUrl);count=labels.length;categories=count?'已解析定义':'未解析定义';if(/@(?:js|webjs|put|get):|<\/?js>|\{\{(?!\s*page\s*\}\})/i.test(r.exploreUrl))categories=count?'混合分类标签已识别':'动态未执行'}
  const stageResults=[];let p=0,t=0,f=0,c=0,o=0,statusCount={}
  for(const [section,fields] of Object.entries(specs)){
    const group=r[section]&&typeof r[section]==='object'?r[section]:{}
    const mandatory=required[section],mandatoryResults=[]
    for(const [key,kind] of Object.entries(fields)){
      const value=group[key]
      if(!nonempty(value)&&!mandatory.includes(key))continue
      const q=probeField(value,kind,key);p+=q.passed;t+=q.total;f+=q.issues;c+=q.candidate??0;o+=q.isolated??0;statusCount[q.status]=(statusCount[q.status]??0)+1;statusCounts[q.status]=(statusCounts[q.status]??0)+1
      if(mandatory.includes(key))mandatoryResults.push(q.status)
      fieldDetails.push([i+1,name,section,key,mandatory.includes(key)?'是':'否',q.status,q.passed,q.candidate??0,q.isolated??0,q.total,'未使用真实响应'])
    }
    let stage=mandatoryResults.every(a=>a==='合成原子通过')?'必要字段原子通过':mandatoryResults.some(a=>a==='缺项')?'必要字段缺项':mandatoryResults.some(a=>a==='动态未执行')?'动态未执行':mandatoryResults.some(a=>a==='合成探针不符')?'合成探针不符':mandatoryResults.some(a=>a==='原版不支持')?'含非标准规则':'部分或待复杂验证'
    if(section==='ruleExplore'&&r.enabledExplore===false)stage='禁用'
    else if(section==='ruleExplore'&&!nonempty(r.exploreUrl)||section==='ruleSearch'&&!nonempty(r.searchUrl)&&!nonempty(group.url))stage='地址定义缺项'
    else if(sourceDynamic&&stage==='必要字段原子通过')stage='纯字段通过，动态上下文未测'
    stageResults.push(stage)
  }
  totalPassed+=p;totalProbed+=t;totalIssues+=f;totalCandidates+=c;totalIsolated+=o;syntaxPassed+=syntax.pass;syntaxFailed+=syntax.fail;syntaxUnclassified+=syntax.unclassified;if(stageResults.every(x=>x==='必要字段原子通过'))fully++
  out.push([i+1,name,'通过',categories,count,...stageResults,p,c,o,t,f,statusCount['动态未执行']??0,syntax.pass,syntax.fail,syntax.unclassified,i+1===verifiedSyntheticRow?'5阶段合成通过':'未执行完整链路','未验证'])
 }
 assert.equal(network,0)
 const heads=['序号','书源','导入','分类定义','分类数量','分类书目','搜索','详情','目录','正文','通过原子数','受限回退候选原子数','仅隔离提取原子数','实际探测原子数','不符原子数','动态字段数','JS语法通过片段','JS语法异常片段','动态或混合未分类','完整模拟链路','真实阅读验收']
 const write=(file,headers,records)=>fs.writeFileSync(file,'\uFEFF'+[headers,...records].map(r=>r.map(csv).join(',')).join('\n')+'\n')
 write(output,heads,out);write(output.replace(/\.csv$/i,'')+'-字段明细.csv',['序号','书源','规则组','字段','必要','离线探测结果','通过原子','受限回退候选原子','仅隔离提取原子','探测原子','真实响应'],fieldDetails)
 console.log(JSON.stringify({sources:rows.length,imported:out.filter(r=>r[2]==='通过').length,fieldCount:fieldDetails.length,fieldStatus:statusCounts,passedAtoms:totalPassed,guardedCandidateAtoms:totalCandidates,isolatedOnlyAtoms:totalIsolated,probedAtoms:totalProbed,mismatchingAtoms:totalIssues,allRequiredAtomsPassed:fully,syntaxPassed,syntaxFailed,syntaxUnclassified,actualReadingVerified:0,networkRequests:network},null,2))
}
try{run()}finally{fs.rmSync(dir,{recursive:true,force:true})}
