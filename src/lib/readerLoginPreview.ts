/** Read-only projection of source-owned JSON declarations. Never interpret,
 * echo, or execute source text, actions, keys, values, or hints. This is not
 * the provider login schema and has no form state or input submission. */
export const LOGIN_PREVIEW_MAX_BYTES = 16 * 1024
const MAX_ROWS=24,MAX_OPTIONS=20
const labels=new Map<string,string>([
  ['账号','账号'],['账户','账号'],['用户名','用户名'],['邮箱','邮箱'],['密码','密码'],['验证码','验证码'],
  ['登录','登录'],['确认','确认'],['取消','取消'],['下一步','下一步'],['线路','线路'],['选择线路','线路'],
  ['记住登录','记住登录'],['记住密码','记住密码'],['自动登录','自动登录'],['说明','说明'],['提示','提示'],
  ['account','账号'],['username','用户名'],['email','邮箱'],['password','密码'],['captcha','验证码'],
  ['login','登录'],['confirm','确认'],['cancel','取消'],['next','下一步'],['remember me','记住登录'],['server','线路'],
])
const optionLabels=new Map<string,string>([
  ['默认','默认'],['主线路','主线路'],['备用线路','备用线路'],['简体中文','简体中文'],['繁體中文','繁體中文'],
  ['繁体中文','繁体中文'],['中文','中文'],['english','英语'],['default','默认'],['primary','主线路'],['backup','备用线路'],
])
const types=['text','password','label','select','toggle','button'] as const
type PreviewType=typeof types[number]
export type LoginPreviewRow=Readonly<{type:PreviewType;label:string;options?:readonly string[]}>
export type LoginPreview=Readonly<{kind:'none'|'unavailable'}>|Readonly<{kind:'static';rows:readonly LoginPreviewRow[]}>
const fallback:Record<PreviewType,string>={text:'文本字段',password:'密码字段',label:'说明',select:'选择字段',toggle:'开关',button:'按钮'}
const none=Object.freeze({kind:'none'} as const),unavailable=Object.freeze({kind:'unavailable'} as const)
function fixedLabel(input:unknown,dictionary:Map<string,string>,placeholder:string):string{
  if(typeof input!=='string'||input.length>64)return placeholder
  return dictionary.get(input.trim().toLowerCase())??placeholder
}
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value)}
/** `raw` must be a SQL-extracted JSON string. No arbitrary object passed by
 * application callers is inspected, so accessors/functions are never invoked. */
export function summarizeReaderLoginPreview(raw:unknown,present:boolean):LoginPreview{
  if(!present)return none
  if(typeof raw!=='string'||raw.length>LOGIN_PREVIEW_MAX_BYTES||new TextEncoder().encode(raw).length>LOGIN_PREVIEW_MAX_BYTES)return unavailable
  let decoded:unknown
  try{decoded=JSON.parse(raw)}catch{return unavailable}
  const rows=Array.isArray(decoded)?decoded:object(decoded)&&Object.keys(decoded).length===1&&Object.hasOwn(decoded,'rows')?decoded.rows:null
  if(!Array.isArray(rows)||!rows.length||rows.length>MAX_ROWS)return unavailable
  const output:LoginPreviewRow[]=[]
  for(const row of rows){
    if(!object(row)||!Object.hasOwn(row,'type')||typeof row.type!=='string'||!types.includes(row.type as PreviewType))return unavailable
    const type=row.type as PreviewType
    const label=fixedLabel(row.name,labels,`${fallback[type]} ${output.length+1}`)
    if(type==='select'){
      const options=row.options
      if(!Array.isArray(options)||!options.length||options.length>MAX_OPTIONS||!options.every(v=>typeof v==='string')||new Set(options).size!==options.length)return unavailable
      output.push(Object.freeze({type,label,options:Object.freeze(options.map((value,index)=>fixedLabel(value,optionLabels,`选项 ${index+1}`)))}))
    }else output.push(Object.freeze({type,label}))
  }
  return Object.freeze({kind:'static',rows:Object.freeze(output)})
}

/** A deliberately small executable-form layout subset, not a login protocol.
 * Only the source's ordinary two-field declaration order and public labels
 * may affect our reviewed credential form. Neither field keys, values,
 * actions, URLs nor native/dynamic behaviours are returned. */
export type CredentialLayoutRow=Readonly<{role:'username'|'password';label:'账号'|'用户名'|'邮箱'|'密码'}>
const standardCredentialLayout:readonly CredentialLayoutRow[]=Object.freeze([
  Object.freeze({role:'username',label:'账号'}),Object.freeze({role:'password',label:'密码'}),
])
export function readerCredentialLayout(raw:unknown,present:boolean):readonly CredentialLayoutRow[]{
  const preview=summarizeReaderLoginPreview(raw,present)
  if(preview.kind!=='static')return standardCredentialLayout
  const credentials:CredentialLayoutRow[]=[]
  for(const row of preview.rows){
    // Labels and buttons are descriptive only. In particular the source's
    // button action never becomes an executable submit handler.
    if(row.type==='label'||row.type==='button')continue
    if(row.type==='text'&&(row.label==='账号'||row.label==='用户名'||row.label==='邮箱'))
      credentials.push(Object.freeze({role:'username',label:row.label}))
    else if(row.type==='password'&&row.label==='密码')
      credentials.push(Object.freeze({role:'password',label:'密码'}))
    else return standardCredentialLayout
  }
  return credentials.length===2&&new Set(credentials.map(row=>row.role)).size===2?
    Object.freeze(credentials):standardCredentialLayout
}
