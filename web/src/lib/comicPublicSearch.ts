import type { PublicSearchGroup } from './comicWorker'

/** Fail closed for unrecognized admin vectors; never replace hidden defaults. */
export function validatePublicSearch(groups: PublicSearchGroup[], values: (string|null)[]): (string|null)[] | null {
  if (!Array.isArray(groups) || !Array.isArray(values) || !groups.length || groups.length!==values.length) return null
  for(let i=0;i<groups.length;i++) {
    const group=groups[i], value=values[i]
    const declared=(v:unknown)=>typeof v==='string'&&group.choices.some(c=>c.value===v)
    if(group.type==='multi-select') {
      if(typeof value!=='string') return null
      try {
        const selected=JSON.parse(value)
        if(!Array.isArray(selected)||selected.length>group.choices.length||
          !selected.every(declared)||new Set(selected).size!==selected.length) return null
      } catch {return null}
    } else if(!(group.type==='dropdown'&&value===null)&&!declared(value)) return null
  }
  return values.slice()
}

export function selectedPublicSearchValues(group:PublicSearchGroup, value:string|null) {
  if(group.type==='multi-select') {
    try{return JSON.parse(value??'[]') as string[]}catch{return []}
  }
  return [value]
}
