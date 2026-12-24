/** Classify the literal response already obtained by the existing caller.
 * A JSON parse failure is kept distinct from a legitimately empty list.
 * No acquisition, request planning, code execution or access policy here. */
export type SigmaPage=
  | {kind:'data';root:string}
  | {kind:'json';root:unknown}
  | {kind:'invalid_json';root:string}
  | {kind:'html';root:Document}
export const looksLikeJson=(text:string)=>/^[\s]*[[{]/.test(text)
export function parseSigmaPage(text:string,opaqueData=false):SigmaPage {
  if(opaqueData)return {kind:'data',root:text}
  if(looksLikeJson(text)){
    try{return {kind:'json',root:JSON.parse(text)}}catch{return {kind:'invalid_json',root:text}}
  }
  return {kind:'html',root:new DOMParser().parseFromString(text,'text/html')}
}
