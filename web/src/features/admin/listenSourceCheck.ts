import { requestListen } from '../listen/service'
import { mediaId, type ListenList, type ListenDetail } from '@shared/media/listen'
import { capability, revisionOf, type CheckReport, type CheckRow, type CheckTarget } from './sourceChecks'

export interface ListenTarget extends CheckTarget {
  origin:string
  source_key:string
  version:string
}
export function listenRows():CheckRow[] {
  return ['精选','分类','搜索','目录'].map(title=>({key:title,title,status:'waiting',text:''}))
}

export async function diagnoseListen(report:CheckReport, keyword:string, signal:AbortSignal, limit:number) {
  const target = report.target as ListenTarget
  const {origin,source_key,version} = target
  report.revision=revisionOf(JSON.stringify([origin,source_key,version]))
  report.abilities=report.rows.map(r=>capability(r.title,true,true,r.title==='搜索' && !!target.is_special))
  if (!limit) return
  let sample=''
  for (const row of report.rows) {
    if (signal.aborted) return
    if ((row.key==='搜索' && target.is_special) || (row.key==='目录' && !sample)) {
      row.status='skip'
      row.text=row.key==='搜索'?'特殊源仅浏览':'未获取到书籍'
      continue
    }
    const start=performance.now()
    row.status='running'
    try {
      if (row.key==='目录') {
        const data=await requestListen<ListenDetail>(origin,source_key,'book/'+sample+'?batch=1',signal)
        if (!data.chapters?.length) throw Error()
        row.text=data.count+' 章'
      } else if (row.key==='分类') {
        const categories=await requestListen<Record<string,string>>(origin,source_key,'filters',signal)
        row.text=Object.keys(categories).length+' 个分类'
      } else {
        const path=row.key==='精选'?'list?section=hot&page=1':'list?q='+encodeURIComponent(keyword.trim())+'&page=1'
        const {items}=await requestListen<ListenList>(origin,source_key,path,signal)
        if (!Array.isArray(items) || (row.key==='精选' && !items.length)) throw Error()
        sample ||= items.find(item=>mediaId.test(item.id))?.id || ''
        row.text=items.length+' 本'
      }
      row.status='pass'
    } catch {
      row.status='fail'
      row.text=signal.aborted?'已停止':'未能读取'+row.title
    } finally { row.elapsed=Math.round(performance.now()-start) }
  }
}
