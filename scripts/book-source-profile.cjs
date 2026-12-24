// Offline structural inventory for an explicitly supplied JSON file.
// Does not execute rules, access networks, inspect response bodies or print
// source URLs, raw rule text, credentials or other source values.
const {readFileSync, writeFileSync, mkdtempSync, rmSync} = require('node:fs')
const {tmpdir} = require('node:os')
const {join} = require('node:path')
const file=process.argv[2]
if(!file)throw Error('Usage: node scripts/book-source-profile.cjs <local-json> [output.csv]')
const dir=mkdtempSync(join(tmpdir(),'moe-source-profile-'))
try{
  const bundle=join(dir,'import.cjs')
  require('esbuild').buildSync({entryPoints:[join(__dirname,'../src/lib/bookImport.ts')],platform:'node',bundle:true,format:'cjs',outfile:bundle,logLevel:'silent'})
  const {bookImportRows,validateBookImport}=require(bundle)
  const data=bookImportRows(JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,'')))
  const nonempty=x=>typeof x==='string'&&x.trim().length>0
  const rows=data.map((raw,i)=>{
    const checked=validateBookImport(raw)
    if(!checked.value)return [i+1,'invalid',...Array(6).fill('not_evaluated'),'not_verified']
    const r=checked.value.rule
    const group=(name)=>r[name]&&typeof r[name]==='object'?r[name]:{}
    const has=(g,...fields)=>fields.every(k=>nonempty(g[k]))
    const ex=group('ruleExplore'),se=group('ruleSearch'),bi=group('ruleBookInfo'),toc=group('ruleToc'),co=group('ruleContent')
    const discovery=r.enabledExplore===false?'disabled':has(ex,'bookList','name','bookUrl')&&nonempty(r.exploreUrl)?'configured':'missing_or_partial'
    const search=has(se,'bookList','name','bookUrl')&&(nonempty(r.searchUrl)||nonempty(se.url))?'configured':'missing_or_partial'
    const detail=has(bi,'name')?'configured':'missing_or_partial'
    const directory=has(toc,'chapterList','chapterName','chapterUrl')?'configured':'missing_or_partial'
    const body=has(co,'content')?'configured':'missing_or_partial'
    const groups=[ex,se,bi,toc,co]
    const scriptMarker=nonempty(r.jsLib)||[r.searchUrl,r.exploreUrl,r.header,...groups.flatMap(g=>Object.values(g))].some(v=>typeof v==='string'&&/@js:|<js>/i.test(v))
    return [i+1,'valid',discovery,search,detail,directory,body,scriptMarker?'present':'not_detected','not_verified']
  })
  const header=['row','import_structure','discovery_definition','search_definition','detail_definition','directory_definition','body_definition','script_marker','end_to_end']
  const columns=Object.fromEntries(header.slice(1).map((k,i)=>[k,rows.reduce((out,r)=>{out[r[i+1]]=(out[r[i+1]]||0)+1;return out},{})]))
  console.log(JSON.stringify({rows:rows.length,columns},null,2))
  if(process.argv[3])writeFileSync(process.argv[3],[header,...rows].map(r=>r.join(',')).join('\n')+'\n')
}finally{rmSync(dir,{recursive:true,force:true})}
