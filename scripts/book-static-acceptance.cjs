// Offline evaluation of source definitions. Never visit addresses or run source JavaScript.
const fs=require('node:fs')
const path=require('node:path')
const root=path.join(__dirname,'..')
if(!process.argv[2]||!process.argv[3])throw Error('Usage: node scripts/book-static-acceptance.cjs input.json results.csv')
const {mkdtempSync,rmSync}=fs
const dir=mkdtempSync(path.join(require('node:os').tmpdir(),'moe-static-92-'))
let attemptedNetwork=0
globalThis.fetch=async()=>{attemptedNetwork++;throw Error('Network disabled for static source evaluation')}
const esbuild=require(path.join(root,'node_modules/esbuild'))
const bundle=path.join(dir,'bundle.cjs')
esbuild.buildSync({stdin:{contents:"export {parseStaticExploreText} from './web/src/lib/bookSource'; export {validateBookImport,bookImportRows} from './src/lib/bookImport';",resolveDir:root,loader:'ts'},platform:'node',bundle:true,format:'cjs',outfile:bundle,alias:{'@':path.join(root,'web/src')},logLevel:'silent'})
const {validateBookImport,bookImportRows,parseStaticExploreText}=require(bundle)
const nonempty=x=>typeof x==='string'&&x.trim()!==''
const dynamic=x=>typeof x==='string'&&/@(?:js|webjs|put|get):|<\/?js>|\{\{(?:[^}]*)\}\}/i.test(x.replace(/\{\{\s*(?:key|keyword|searchKey|page)\s*\}\}/g,''))
const csv=x=>{let s=String(x??'');if(/^[=+\-@\t\r\n]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
const base=(row,required)=>required.every(k=>nonempty(row[k]))
const mode=(row,required,extra=true)=>{
  if(!extra||!base(row,required))return '规则缺少或不完整'
  return Object.values(row).some(dynamic)||Object.entries(row).some(([k,v])=>/js|callback/i.test(k)&&nonempty(v))?'含动态规则，未执行':'静态规则已识别，缺真实响应'
}
async function run(){
 if(fs.statSync(process.argv[2]).size>10_000_000)throw Error('Input file is too large')
 const input=bookImportRows(JSON.parse(fs.readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,'')))
 if(input.length>1000)throw Error('Too many rows for a static evaluation')
 const out=[]
 for(const [index,raw] of input.entries()){
  const result=validateBookImport(raw)
  if(!result.value){out.push([index+1,'','不通过',result.reason,'',0,'未检测','未检测','未检测','未检测','未实测','未检测','未检测']);continue}
  const {rule:r,name}=result.value
  const group=k=>r[k]&&typeof r[k]==='object'&&!Array.isArray(r[k])?r[k]:{}
  const ex=group('ruleExplore'),se=group('ruleSearch'),bi=group('ruleBookInfo'),toc=group('ruleToc'),co=group('ruleContent')
  let category='未配置',catCount=0,jsSyntax='不适用',fixes=[]
  if(r.enabledExplore===false)category='已禁用'
  else if(nonempty(r.exploreUrl)){
   if(dynamic(r.exploreUrl)||/^\s*(?:@js:|<js>)/i.test(r.exploreUrl)||!['string'].includes(typeof r.exploreUrl)){
    category='动态分类，未执行'
    const raw=r.exploreUrl.trim()
    let script
    if(/^@js:/i.test(raw))script=raw.slice(4)
    else if(/^<js>/i.test(raw)&&/<\/js>$/i.test(raw))script=raw.slice(4,-5)
    if(script!==undefined){
      // Syntax only: the source is parsed as text, never evaluated.
      try{esbuild.transformSync('function fixture(){\n'+script+'\n}',{loader:'js',logLevel:'silent'});jsSyntax='语法检查通过，未执行'}
      catch{jsSyntax='语法检查异常，未执行'}
    }else{
      jsSyntax='混合动态表达式，未执行'
      if(!/^@js:|^<js>/i.test(raw)){
        const labels=parseStaticExploreText(raw)
        catCount=labels.length
        category=catCount>0?'混合分类标签解析成功，地址未执行':'混合分类未解析出标签'
      }
    }
   }
   else{
    // Use only the pure data parser. Do not fetch
    // addresses or run any of the source's JavaScript.
    const parsed=parseStaticExploreText(r.exploreUrl)
    catCount=parsed.length
    category=catCount>0?'静态分类解析成功':'静态分类无可用项'
    if(catCount>0&&r.exploreUrl.trim().startsWith('[')){try{JSON.parse(r.exploreUrl)}catch{fixes.push('宽容JSON分类格式')}}
   }
  }
  const staticFields=[ex,se,bi,toc,co].flatMap(group=>Object.values(group)).filter(v=>typeof v==='string'&&!dynamic(v))
  if(staticFields.some(v=>/:contains\(/i.test(v)))fixes.push('文字选择器兼容（合成用例验证）')
  if(staticFields.some(v=>/:(?:eq|lt|gt)\(/i.test(v)))fixes.push('兄弟索引兼容（合成用例验证）')
  const dynamicFields=[r.jsLib,r.exploreUrl,r.searchUrl,r.header,...[ex,se,bi,toc,co].flatMap(group=>Object.values(group))]
  if(dynamicFields.some(v=>typeof v==='string'&&(/\bjava\s*\.\s*toNumChapter\b|\bsource\s*\.\s*key\b/.test(v))))fixes.push('纯JS辅助函数用例通过（源脚本未执行）')
  if(dynamicFields.some(v=>typeof v==='string'&&/\bjava\s*\.\s*t2s\b/.test(v)))fixes.push('繁转简基础字典用例通过（源脚本未执行）')
  if(dynamicFields.some(v=>typeof v==='string'&&/\bjava\s*\.\s*s2t\b/.test(v)))fixes.push('简转繁字典待接入')
  if(staticFields.some(v=>/:regex\(/i.test(v)))fixes.push('非标准:regex选择器（原版Jsoup实测不支持）')
  if(typeof co.title==='string'&&/:matches\([^()]*\[0-9\]\+[^()]*\)@text$/i.test(co.title))fixes.push('章节标题数字匹配已补强（合成用例）')
  const listMode=r.enabledExplore===false?'已禁用':!nonempty(r.exploreUrl)?'未配置分类':mode(ex,['bookList','name','bookUrl'])
  out.push([index+1,name,result.value.enabled?'通过':'通过（源禁用）',category,listMode,catCount,mode(se,['bookList','name','bookUrl'],nonempty(r.searchUrl)||nonempty(se.url)),mode(bi,['name']),mode(toc,['chapterList','chapterName','chapterUrl']),mode(co,['content']),'未实测：缺真实响应',jsSyntax,fixes.join('；')||'无'])
 }
 if(attemptedNetwork)throw Error('Static evaluation attempted a network request')
 const heads=['序号','书源','导入校验','分类定义解析','分类书目规则','分类项数','搜索规则','详情规则','目录规则','正文规则','真实阅读验收','分类JS语法检查','本轮涉及的兼容项']
 fs.writeFileSync(process.argv[3],'\uFEFF'+[heads,...out].map(r=>r.map(csv).join(',')).join('\n')+'\n')
 const tally=i=>Object.fromEntries([...new Set(out.map(r=>r[i]))].map(k=>[k,out.filter(r=>r[i]===k).length]))
 console.log(JSON.stringify({total:out.length,import:tally(2),category:tally(3),categoryItems:out.reduce((s,r)=>s+Number(r[5]||0),0),categoryList:tally(4),search:tally(6),detail:tally(7),directory:tally(8),body:tally(9),acceptance:tally(10),jsSyntax:tally(11),fixes:tally(12),networkRequests:attemptedNetwork},null,2))
}
run().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>rmSync(dir,{recursive:true,force:true}))
