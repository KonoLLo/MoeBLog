import type { BookSource } from './bookSource'
import { pick, pickList, pickMetadata, tocDirection } from './bookSource/rules'
import { chapterTitleText, textSupplement } from './legadoSelection'
import { ctxOf, jsInput, rowContext } from './sigmaRuleContext'
import { parseSigmaPage } from './sigmaPage'
import { purify } from './sigmaTextRules'
import { READ_ATTRS } from './sigmaStaticResolver'
import { RequestLane } from './requestBudget'
import { within } from './mediaRuntime'
import { maxRuleLength, ruleField, type BookRuleGroup } from '../../../src/lib/bookRuleFields'

export const maxSampleLength=65536

/** Evaluate only the draft field against administrator-supplied data. No reader
 * runtime, stored headers, response page, or shared variables are reused. */
export async function previewRule(
  source:BookSource, group:BookRuleGroup, field:string, draft:string, sample:string, parent:AbortSignal,
) {
  if(ruleField(source,group,field)===undefined || draft.length>maxRuleLength || sample.length>maxSampleLength)
    throw Error('规则或样本无效')
  return within(parent,5000,async signal=>{
    const lane=new RequestLane({limit:0,used:0},0)
    lane.attach(signal)
    const base=source.bookSourceUrl
    const ctx=ctxOf({bookSourceUrl:base,bookSourceName:source.bookSourceName,jsLib:source.jsLib},{signal})
    if(field==='replaceRegex')return purify(sample,draft)
    if(field==='subContent')return textSupplement(draft,sample)
    if(field==='title')return chapterTitleText(draft,sample)

    const parsed=parseSigmaPage(sample)
    if(parsed.kind==='invalid_json')throw Error('JSON 规则样本无效')
    let root=parsed.root
    if(field==='bookList'||field==='chapterList'){
      const {rule,direction}=tocDirection(draft)
      const list=await pickList(ctx,root,rule,base)
      if(direction==='reverse')list.reverse()
      if(!list.length)return ''
      return '匹配 '+list.length+' 项\n'+list.slice(0,3).map(el=>jsInput(el).slice(0,500)).join('\n')
    }
    const row=rowContext(ctx,group==='ruleToc'||group==='ruleContent'?'chapter':'book')
    // A pasted row can itself be the anchor. A bare "href" addresses that
    // node, whereas "a@href" selects a descendant of the supplied sample.
    if(parsed.kind==='html' && parsed.root.body.childElementCount===1){
      const attr=draft.trim().replace(/^@/,'').split(/##|@js:|<js>/,1)[0].trim()
      if(READ_ATTRS.has(attr)||/^data-[\w-]+$/.test(attr))root=parsed.root.body.firstElementChild
    }
    if(/Url$/.test(field)||field.startsWith('is')||field==='content')
      return pick(row,root,draft,base,field.startsWith('next')||field==='content')
    return pickMetadata(row,root,draft,base)
  })
}
