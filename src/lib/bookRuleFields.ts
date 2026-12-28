// Editable parser fields only. Never send credentials or a whole source back on save.
export const bookRuleGroups = [
  { key:'ruleSearch', name:'搜索', fields:['bookList','name','author','bookUrl','coverUrl'] },
  { key:'ruleExplore', name:'发现', fields:['bookList','name','author','bookUrl','coverUrl'] },
  { key:'ruleBookInfo', name:'详情', fields:['name','author','kind','intro','coverUrl','lastChapter','updateTime','wordCount','tocUrl'] },
  { key:'ruleToc', name:'目录', fields:['chapterList','chapterName','chapterUrl','isVolume','isVip','isPay','nextTocUrl'] },
  { key:'ruleContent', name:'正文', fields:['content','title','subContent','nextContentUrl','replaceRegex'] },
] as const
export type BookRuleGroup = typeof bookRuleGroups[number]['key']
export const maxRuleLength=16384

export function ruleField(source:unknown, group:string, field:string):string|undefined {
  const def=bookRuleGroups.find(g=>g.key===group)
  if(!def || !def.fields.some(key=>key===field) || !source || typeof source!=='object' || Array.isArray(source)) return
  const rule=(source as Record<string,unknown>)[group]
  if(rule==null)return ''
  if(typeof rule!=='object'||Array.isArray(rule))return
  const value=(rule as Record<string,unknown>)[field]
  if(value==null)return ''
  if(typeof value==='string')return value
}

export function editBookRule(raw:string, patch:unknown) {
  if(!patch||typeof patch!=='object')return
  const {group,field,value,previous}=patch as Record<string,unknown>
  if(typeof group!=='string'||typeof field!=='string'||typeof previous!=='string'||
    typeof value!=='string'||value.length>maxRuleLength||value.includes('\0'))return
  let source
  try { source=JSON.parse(raw) } catch { return }
  const original=ruleField(source,group,field)
  if(original===undefined)return
  if(original!==previous)return { conflict:true } as const
  source[group]={...source[group],[field]:value}
  return { conflict:false, json:JSON.stringify(source) } as const
}
