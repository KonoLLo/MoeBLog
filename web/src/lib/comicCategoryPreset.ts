// Only merge provider-declared values into already resolved, compact category
// filters. No network, source callback or automatic application.
export type CategoryPreset = {values:string[]} | {invalid:true}
type Filter = {value:string; choices:{value:string}[]}
export function mergeCategoryPreset<T extends Filter>(filters:readonly T[], preset:unknown) {
  const defaults=filters.map(f=>({...f}))
  if(!preset||typeof preset!=='object'||Array.isArray(preset))return {filters:defaults,applied:false,rejected:!!preset}
  const entry=preset as Partial<{values:unknown;invalid:true}>
  if(entry.invalid===true||!Array.isArray(entry.values)||entry.values.length>32||entry.values.length>filters.length)
    return {filters:defaults,applied:false,rejected:true}
  let size=0
  for(const [i,value] of entry.values.entries()) {
    if(typeof value!=='string'||value.length>256||/[\u0000-\u001f\u007f/\\%]/u.test(value)||
      /(?:https?|ftp|file|data|javascript|blob|mailto|ws|wss):/i.test(value)||
      (size+=value.length)>4096||!filters[i]?.choices.some(choice=>choice.value===value))
      return {filters:defaults,applied:false,rejected:true}
  }
  const values=entry.values as string[]
  return {filters:defaults.map((f,i)=>i<values.length?{...f,value:values[i]}:f),applied:values.length>0,rejected:false}
}
