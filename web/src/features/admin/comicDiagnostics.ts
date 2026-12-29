import { ComicAdminSession, ComicIssue, errors, readAdminSource, type AdminComicSource, type Issue, type SourceCapabilities } from './comicAdminSession'
import type { Chapter } from '@/features/comic/comicWorker'
import { capability, revisionOf, type CheckReport } from './sourceChecks'

export const steps = {
  script:'脚本加载', search:'搜索', category:'分类', ranking:'排行', explore:'探索',
  detail:'详情', chapters:'章节', images:'正文图片', first:'首图', middle:'中间页', last:'章末',
}
type Step = keyof typeof steps
type Status = 'waiting' | 'running' | 'pass' | 'skip' | 'fail'
export interface DiagnosticRow { key:Step; title:string; status:Status; text:string; elapsed?:number }
export const diagnosticRows = ():DiagnosticRow[] => (Object.keys(steps) as Step[]).map(key =>
  ({ key, title:steps[key], status:'waiting', text:'待检测' }))
type Item = { kind?:string; category:string; param:unknown; options?:unknown[]; board?:number }
type Parts = { parts:{items:Item[]}[]; failure?:Issue }
type Entry = { id?:unknown }
type Result = { comics?:Entry[]; parts?:{comics?:Entry[]}[] } | Entry[] | null

function problem(reason:Issue):never { throw new ComicIssue(reason) }

// 诊断只返回固定状态、耗时、数量和页码，不回显脚本异常、响应正文、地址或搜索内容。
export async function diagnoseComic(report: CheckReport, keyword:string, sample:string, signal:AbortSignal, budget: number) {
  const { target: { id }, rows } = report
  let source:AdminComicSource
  let session:ComicAdminSession | undefined
  let caps:SourceCapabilities | undefined
  let comicId = sample.trim()
  let chapter:Chapter | undefined
  let images:string[] = []
  let parts:Parts | undefined
  let detailOK = false
  const call = <T>(method:string,args:unknown[]=[]) => session!.call<T>(method,args)
  const catalog = async () => parts ??= await call<Parts>('__categoryParts')
  const decoded = new Set<number>()

  async function step(key:Step, supported:boolean | undefined, action:()=>Promise<string>, absent:Issue='missing') {
    const row = rows.find(x=>x.key===key)!
    if(signal.aborted || session?.closed || (key!=='script' && !caps) || supported===undefined) {
      row.status='skip'
      row.text=signal.aborted ? errors.canceled : '跳过，前置条件不足'
      return
    }
    row.status='running'
    row.text='检测中…'
    const start=performance.now()
    try {
      if(!supported) problem(absent)
      const message=await action()
      if(signal.aborted) problem('canceled')
      row.status='pass'
      row.text=message
    } catch(e) {
      const reason=signal.aborted ? 'canceled' : e instanceof ComicIssue ? e.kind : 'script'
      if (['limited','denied','limit'].includes(reason)) session?.close()
      row.status=reason==='missing' || reason==='canceled' ? 'skip' : 'fail'
      row.text=errors[reason]
    } finally { row.elapsed=Math.round(performance.now()-start) }
  }

  async function list(method:string,args:unknown[]) {
    const data=await call<Result>(method,args)
    const entries=Array.isArray(data) ? data : data?.comics ?? data?.parts?.flatMap(p=>p.comics || [])
    if(!entries?.length) problem('empty')
    const found=entries.find(x=>typeof x?.id==='number' || (typeof x?.id==='string' && x.id.trim()))
    if(!found) problem('unsupported')
    if(!comicId) comicId=String(found.id)
    return entries.length+' 项'
  }

  try {
    await step('script',true,async ()=>{
      source=await readAdminSource(id,signal)
      if (!source.enabled || !report.target.enabled) {
        budget = 0
        report.notice = '已停用，仅检查配置'
      }
      report.revision = revisionOf(source.script)
      session=new ComicAdminSession('diagnose',signal)
      caps=(await session.load(source, budget)).capabilities
      if(!caps) problem('unsupported')
      report.abilities = [
        capability('搜索', caps.declaredSearch || caps.search, caps.search, !!source.is_special),
        capability('分类', caps.category), capability('排行', caps.ranking, caps.rankingReady),
        capability('探索', caps.explore), capability('详情', caps.detail), capability('章节', caps.chapters),
        capability('正文图片', caps.images), capability('预览图', caps.thumbnails),
        capability('登录', caps.account, false), capability('源站收藏', caps.favorites, false),
        capability('评论', caps.comments, false),
      ]
      return [caps.newer ? 'JM 专项适配，通用版本仍为 1.6.0' : '已加载 · 兼容 1.6.0',
        caps.unsupportedSettings ? '部分选项未适配或已隐藏' : ''].filter(Boolean).join('，')
    })
    if (!budget) return
    await step('search',caps?.search,()=>list('search',[keyword.trim(),source.preferences?.search ?? [],1]),
      caps?.declaredSearch ? 'unsupported' : 'missing')
    await step('category',caps?.category,async ()=>{
      const data=await catalog()
      const item=data.parts.flatMap(p=>p.items).find(x=>x.kind!=='ranking')
      if(!item) problem(data.failure && Object.hasOwn(errors,data.failure) ? data.failure : 'empty')
      return item.kind==='search' ? list('search',[item.category,item.options || [],1])
        : list('__categoryComics',[item.category,item.param,1])
    })
    await step('ranking',caps?.ranking,async ()=>{
      if(!caps?.rankingReady) problem('unsupported')
      const item=(await catalog()).parts.flatMap(p=>p.items).find(x=>x.kind==='ranking')
      if(!item) problem('unsupported')
      return list('__ranking',[item.param,1,item.board ?? 0])
    })
    await step('explore',caps?.explore,()=>list('__loadExplore',[0,1]))
    await step('detail',comicId || !caps?.detail ? caps?.detail : undefined,async ()=>{
      const info=await call<Record<string,unknown>>('loadComicDetails',[comicId])
      if(!info || !Object.keys(info).some(key=>key!=='hasThumbnailLoader' && info[key]!=null)) problem('empty')
      detailOK=true
      return '已取得详情'
    })
    await step('chapters',caps?.chapters && (!comicId || (caps.detail && !detailOK)) ? undefined : caps?.chapters,async ()=>{
      const data=await call<{episodes:Chapter[]}>('loadEpisodes',[comicId])
      if(!data.episodes?.length) problem('empty')
      chapter=data.episodes[0]
      return chapter.single ? '单篇正文' : data.episodes.length+' 章'
    })
    const ep=chapter?.single ? null : chapter?.id ?? chapter?.url ?? chapter?.title
    await step('images',chapter || !caps?.images ? caps?.images : undefined,async ()=>{
      images=(await call<{images:string[]}>('loadImages',[comicId,ep])).images
      if(!images.length) problem('empty')
      return images.length+' 页'
    })
    const samples = {first:0, middle:Math.floor(images.length/2), last:images.length-1}
    for(const key of ['first','middle','last'] as const) {
      await step(key,images.length ? true : undefined,async ()=>{
        const index=samples[key]
        const page='第 '+(index+1)+' 页'
        if(decoded.has(index)) return page+' · 已验证'
        const {buffer}=await call<{buffer:ArrayBuffer}>('__loadImage',[images[index],comicId,ep,false,true])
        if(!buffer?.byteLength) problem('empty')
        try {
          const bitmap=await createImageBitmap(new Blob([buffer]))
          bitmap.close()
        } catch { problem('decode') }
        decoded.add(index)
        return page+' · 解码成功'
      })
    }
  } finally { session?.close() }
}
