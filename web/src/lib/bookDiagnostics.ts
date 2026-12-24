// Only local, fixed-vocabulary diagnostic records. No source rule, URL,
// search keyword, response, script output or credential is recorded.
const stages=new Set(['分类定义','发现','分类书目','搜索','详情','目录','正文'])
const states=new Set(['正常','无结果','内容不完整','无法直测','请求超时','需要登录','访问被拒','请求受限','网络异常','规则异常','加载失败','源站服务异常','本站转发异常','服务异常（来源未确认）'])
const limit=800
const key='moe.book.diagnostics.1'
export type BookDiagnostic = {source:number;stage:string;state:string;at:number;ms:number}
function diagnostic(raw:unknown):BookDiagnostic|undefined{
  if(!raw||typeof raw!=='object')return
  const r=raw as Record<string,unknown>
  const {source,stage,state,at,ms}=r
  if(typeof source!=='number'||!Number.isSafeInteger(source)||source<=0||
     typeof stage!=='string'||!stages.has(stage)||typeof state!=='string'||!states.has(state)||
     typeof at!=='number'||!Number.isSafeInteger(at)||at<=0||at>8640000000000000||
     typeof ms!=='number'||!Number.isSafeInteger(ms)||ms<0||ms>3600000)return
  return {source,stage,state,at,ms}
}
export function mergeBookDiagnostics(raw:unknown,next?:unknown):BookDiagnostic[]{
  const rows=Array.isArray(raw)?raw.slice(0,limit):[]
  const map=new Map<string,BookDiagnostic>()
  for(const value of [next,...rows]){
    const row=diagnostic(value)
    if(!row)continue
    const id=row.source+':'+row.stage
    if(!map.has(id)||map.get(id)!.at<row.at)map.set(id,row)
  }
  return [...map.values()].sort((a,b)=>b.at-a.at).slice(0,limit)
}
export function rememberBookDiagnostic(row:unknown){
  if(!diagnostic(row))return
  try{sessionStorage.setItem(key,JSON.stringify(mergeBookDiagnostics(JSON.parse(sessionStorage.getItem(key)||'[]'),row)))}catch{}
}
export function readBookDiagnostics(){
  try{return mergeBookDiagnostics(JSON.parse(sessionStorage.getItem(key)||'[]'))}catch{return []}
}
/** Plain timestamps and fixed vocab; source names and raw URLs never leave
 * this browser's diagnostic display. */
export function bookDiagnosticsCsv(rows:unknown){
  return ['source_id,stage,state,checked_at_ms,duration_ms',...mergeBookDiagnostics(rows).map(r=>[r.source,r.stage,r.state,r.at,r.ms].join(','))].join('\n')+'\n'
}
