import { api, ApiError } from './api'
import { type BookDiagnostic, rememberBookDiagnostic } from './bookDiagnostics'
import {
  type BookSource, bookInfo, chapterContent, explore, parseExploreUrl,
  search, sourceMediaKind, tocResult,
} from './bookSource'
import { isReadableChapter, nextChapterBoundary, readable } from './chapterChoice'
import { problem, within } from './mediaRuntime'
import { budgeted, RequestLane, type RequestBudget } from './requestBudget'
import { HAS_KEY_SLOT } from './bookSource/request'

export interface CheckTarget { id:number; name:string; enabled:number }
export const checkLimits = { sources:10, concurrency:2, total:80, perSource:16, stageMs:8000 }
export const checkStages = ['书源规则','搜索','分类定义','发现','详情','目录','正文'] as const
type Stage = typeof checkStages[number]
export interface BookCheck {
  id: number
  done: boolean
  stages: BookDiagnostic[]
}

export function createChecks(targets:CheckTarget[]):BookCheck[] {
  const ids = new Set(targets.map(s=>s.id))
  if (!ids.size || ids.size>checkLimits.sources) throw Error('请选择 1 至 10 个书源')
  return Array.from(ids,id=>({
    id, done:false,
    stages:checkStages.map(stage=>({source:id,stage,state:'未执行',ms:0,at:Date.now()})),
  }))
}

export function checkStatus(state:string) {
  if (['正常','未执行','检测中','已取消'].includes(state)) return state
  if (['达到请求上限','已停用','需手动选书'].includes(state)) return '未执行'
  if (['原生能力缺失','未配置','不支持此类型','无公开文字章节','无法直测'].includes(state)) return '不支持'
  return '失败'
}

export async function loadBookRule(id:number,signal:AbortSignal) {
  const {source}=await budgeted(signal,()=>api<{source:CheckTarget & {rule_json:string; source_url:string}}>(
    '/api/read/admin/sources/'+id,{signal,cache:'no-store'},
  ))
  if(source.id!==id) throw Error('书源规则读取失败')
  let rule:BookSource
  try { rule=JSON.parse(source.rule_json) } catch { throw Error('规则解析异常') }
  if(!rule || typeof rule!=='object'||Array.isArray(rule))throw Error('规则解析异常')
  return {
    enabled:!!source.enabled,
    src:{...rule,sourceId:id,bookSourceUrl:rule.bookSourceUrl||source.source_url,bookSourceName:rule.bookSourceName||source.name},
  }
}

type Run = {
  signal:AbortSignal
  keyword:string
  budget:RequestBudget
  unauthorized:()=>void
}

async function checkOne(row:BookCheck, run:Run) {
  const lane=new RequestLane(run.budget,checkLimits.perSource)
  const field=(stage:Stage)=>row.stages[checkStages.indexOf(stage)]
  const skip=(stage:Stage,state:string)=>{field(stage).state=state}
  const exhausted=()=>lane.limited || run.budget.used>=run.budget.limit

  async function attempt<T>(stage:Stage,work:(signal:AbortSignal)=>Promise<T>,valid:(value:T)=>boolean) {
    if(run.signal.aborted)return
    if(exhausted()){skip(stage,'达到请求上限');return}
    const entry=field(stage)
    const start=performance.now()
    entry.state='检测中'
    try {
      const result=await within(run.signal,checkLimits.stageMs,async signal=>{
        const controller=new AbortController()
        const abort=()=>controller.abort()
        signal.addEventListener('abort',abort,{once:true})
        lane.attach(controller.signal)
        try { return await work(controller.signal) }
        finally {
          signal.removeEventListener('abort',abort)
          // Stop outstanding requests of sibling rows after a failed Promise.all.
          abort()
        }
      })
      if(lane.limited){entry.state='请求超出上限';return}
      if(!valid(result)){entry.state='规则无匹配或源站无结果';return}
      entry.state='正常'
      return result
    } catch(error) {
      if(error instanceof ApiError && error.status===401) run.unauthorized()
      entry.state=run.signal.aborted?'已取消':lane.limited?'请求超出上限':problem(error)
    } finally {
      entry.ms=Math.round(performance.now()-start)
      entry.at=Date.now()
    }
  }

  const loaded=await attempt('书源规则',signal=>loadBookRule(row.id,signal),()=>true)
  if(!loaded || run.signal.aborted)return
  const {src,enabled}=loaded
  if(!enabled)return skip('书源规则','已停用')
  if(sourceMediaKind(src)!=='text')return skip('书源规则','不支持此类型')

  // Test the two entry points independently. Reuse at most one public book.
  const canSearch=src.searchUrl || src.ruleSearch?.url || HAS_KEY_SLOT.test(src.ruleExplore?.url||'')
  if (!canSearch) skip('搜索','未配置')
  const results=canSearch ? await attempt('搜索',signal=>search(src,run.keyword,1,{signal}),list=>!!list.length) : undefined
  if(run.signal.aborted)return
  const hasCategories=src.enabledExplore!==false && !!src.exploreUrl
  const categories=hasCategories ? await attempt('分类定义',signal=>parseExploreUrl(src,{signal}),list=>!!list.length) : undefined
  if(!hasCategories)skip('分类定义','未配置')
  const category=categories?.[0]?.url
  const canExplore=src.enabledExplore!==false && (category || (!hasCategories && src.ruleExplore?.url && !HAS_KEY_SLOT.test(src.ruleExplore.url)))
  if(!canExplore && !hasCategories)skip('发现','未配置')
  const discovered=canExplore ? await attempt('发现',signal=>explore(src,category||'',1,{signal}),list=>!!list.length) : undefined
  if(run.signal.aborted)return
  const candidates=[...(results??[]),...(discovered??[])]
  const book=candidates.find(item=>!item.staticListOnly && (!item.mediaKind || item.mediaKind==='text'))
  if(!book){
    if(candidates.length)skip('详情','需手动选书')
    return
  }
  if(!src.ruleBookInfo)skip('详情','未配置')
  const detail=src.ruleBookInfo ? await attempt('详情',signal=>bookInfo(src,book.url,{signal}),
    info=>!!(info.name||info.intro||info.author||info.cover||info.tocUrl)) : undefined
  if(run.signal.aborted || (src.ruleBookInfo && !detail)) return
  if(detail?.mediaKind && detail.mediaKind!=='text')return skip('目录','不支持此类型')
  if(!src.ruleToc?.chapterList)return skip('目录','未配置')
  const toc=await attempt('目录',signal=>tocResult(src,book.url,detail?.tocUrl,{signal}),r=>!!r.warning||r.chapters.some(isReadableChapter))
  if(!toc || run.signal.aborted)return
  if(toc.warning)return skip('目录','内容不完整')
  if(!src.ruleContent?.content)return skip('正文','未配置')
  const chapter=toc.chapters.find(ch=>isReadableChapter(ch)&&!ch.isVip&&!ch.isPay&&(!ch.mediaKind||ch.mediaKind==='text'))
  if(!chapter)return skip('正文','无公开文字章节')
  const nextChapterUrls=nextChapterBoundary(toc.chapters,chapter)
  await attempt('正文',signal=>chapterContent(src,chapter,{signal,nextChapterUrls}),readable)
}

export async function runChecks(rows:BookCheck[],run:Run) {
  if(!run.keyword.trim() || run.keyword.length>64 || rows.length>checkLimits.sources ||
    !Number.isSafeInteger(run.budget.limit) || run.budget.limit<1 || run.budget.limit>checkLimits.total)
    throw Error('检测参数无效')
  let cursor=0
  async function worker() {
    while(!run.signal.aborted && cursor<rows.length) {
      const row=rows[cursor++]
      try { await checkOne(row,run) }
      catch { row.stages[0].state='规则读取失败' }
      finally {
        row.done=true
        for(const entry of row.stages) {
          // Do not replace actual previous observations with skipped stages.
          if(entry.state!=='未执行' && entry.state!=='已取消') rememberBookDiagnostic(entry)
        }
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(rows.length,checkLimits.concurrency)},worker))
}
