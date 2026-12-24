// Offline evidence join only. The tool never makes a request, executes a
// source rule or declares end-to-end success from a diagnostic status.
const {readFileSync,writeFileSync}=require('node:fs')
const profileHeader='row,import_structure,discovery_definition,search_definition,detail_definition,directory_definition,body_definition,script_marker,end_to_end'
const mappingHeader='row,source_id,import_status,imported_at_ms'
const diagnosticHeader='source_id,stage,state,checked_at_ms,duration_ms'
const outHeader='row,import_status,discovery,search,detail,directory,body,script_marker,acceptance'
const defs=new Set(['configured','missing_or_partial','disabled','not_evaluated'])
const steps=new Set(['分类定义','发现','分类书目','搜索','详情','目录','正文'])
const states=new Set(['正常','无结果','内容不完整','无法直测','请求超时','需要登录','访问被拒','请求受限','网络异常','规则异常','加载失败','源站服务异常','本站转发异常','服务异常（来源未确认）'])
const number=(s)=>/^\d+$/.test(s)&&Number.isSafeInteger(Number(s))?Number(s):NaN
function readRows(raw,header,limit){
  if(typeof raw!=='string'||raw.length>2000000)throw Error('invalid evidence file')
  const lines=raw.replace(/^\uFEFF/,'').trim().split(/\r?\n/)
  if(lines.shift()!==header||lines.length>limit)throw Error('invalid evidence header or row count')
  const fields=header.split(',').length
  return lines.filter(Boolean).map(line=>{
    const row=line.split(',')
    if(row.length!==fields)throw Error('invalid evidence column count')
    return row
  })
}
function joinBookAcceptance(profile,mapping,diagnostics){
  const pr=readRows(profile,profileHeader,1000)
  const mr=readRows(mapping,mappingHeader,1000)
  const dr=readRows(diagnostics,diagnosticHeader,800)
  const imports=new Map(),sourceIds=new Set()
  for(const [row,id,status,at] of mr){
    const index=number(row),source=number(id),time=number(at)
    if(!(index>0)||!(time>0)||imports.has(index)||!['added','existing','skipped'].includes(status)
      ||(id!==''&&!(source>0))||status==='added'&&source>0&&sourceIds.has(source))throw Error('invalid import evidence')
    if(status==='added'&&source>0)sourceIds.add(source)
    imports.set(index,{source,status,time})
  }
  const log=new Map()
  for(const [id,step,state,at,ms] of dr){
    const source=number(id),time=number(at),duration=number(ms)
    if(!(source>0)||!(time>0)||!Number.isFinite(duration)||!steps.has(step)||!states.has(state))throw Error('invalid diagnostic evidence')
    const key=source+':'+step
    if(!log.has(key)||log.get(key).time<time)log.set(key,{state,time})
  }
  const seenRows=new Set()
  const rows=pr.map(row=>{
    const [rawIndex,structure,discovery,search,detail,directory,body,script]=row
    const index=number(rawIndex)
    if(!(index>0)||seenRows.has(index)||!['valid','invalid'].includes(structure)||![discovery,search,detail,directory,body].every(x=>defs.has(x))||!['present','not_detected','not_evaluated'].includes(script))throw Error('invalid profile evidence')
    seenRows.add(index)
    const m=imports.get(index)
    const imported=structure==='valid'&&m?.status==='added'&&m.source>0
    const record=step=>{
      if(!imported)return undefined
      const entry=log.get(m.source+':'+step)
      return entry&&entry.time>=m.time?entry.state:undefined
    }
    const flag=state=>!state?'not_observed':state==='正常'?'observed_ok':'observed_problem:'+state
    const stage=(definition,step)=>definition==='disabled'?'disabled':definition!=='configured'?'definition_missing_or_partial':!imported?'not_imported':flag(record(step))
    let discover=stage(discovery,'分类定义')
    if(discovery==='configured'&&imported){
      const d=record('分类定义'),lists=[record('发现'),record('分类书目')].filter(Boolean)
      if(d==='正常'&&lists.includes('正常'))discover=lists.some(s=>s!=='正常')?'mixed_observation':'observed_ok'
      else if(d&&d!=='正常')discover=flag(d)
      else if(lists.some(s=>s!=='正常'))discover=flag(lists.find(s=>s!=='正常'))
      else discover='not_observed'
    }
    const evidence=[discover,stage(search,'搜索'),stage(detail,'详情'),stage(directory,'目录'),stage(body,'正文')]
    const observed=imported&&evidence.every(s=>s==='observed_ok'||s==='disabled')
    const status=imported?'added':m?.status==='existing'?'existing_not_replaced':m?.status==='skipped'?'skipped':'not_verified'
    return [index,status,...evidence,script,observed?'observed_only_needs_correctness_review':'not_verified']
  })
  return [outHeader,...rows.map(row=>row.join(','))].join('\n')+'\n'
}
module.exports={joinBookAcceptance}
if(require.main===module){
  const [profile,mapping,diagnostics,out]=process.argv.slice(2)
  if(!profile||!mapping||!diagnostics||!out)throw Error('Usage: node scripts/book-acceptance.cjs <profile.csv> <mapping.csv> <diagnostics.csv> <out.csv>')
  const result=joinBookAcceptance(...[profile,mapping,diagnostics].map(path=>readFileSync(path,'utf8')))
  writeFileSync(out,result)
  console.log('Evidence rows:',result.trim().split('\n').length-1,'(no end-to-end pass is inferred)')
}
