// Candidate declaration-only reader login UI grammar. No provider execution,
// HTML, URLs, network, credentials or saved form information.
export type LoginRow =
  | Readonly<{ type:'text'|'password'; key:string; name:string; hint?:string }>
  | Readonly<{ type:'label'; name:string }>
  | Readonly<{ type:'select'; key:string; name:string; options:readonly string[]; value:string }>
  | Readonly<{ type:'toggle'; key:string; name:string; value:'true'|'false'; action?:string }>
  | Readonly<{ type:'button'; name:string; action:string }>
export type LoginSchema=Readonly<{ rows:readonly LoginRow[] }>
/** Explicitly reviewed action IDs and non-sensitive UI state enums, not source input. */
export type LoginSchemaPolicy=Readonly<{
  actions:readonly string[]
  state:Readonly<Record<string,readonly string[]>>
}>
export type LoginViewState=Readonly<Record<string,string>>
export type LoginViewErrors=Readonly<Record<string,string>>
export type LoginViewCommand=Readonly<{ state?:LoginViewState; error?:LoginViewErrors; close?:true }>
const MAX_BYTES=16*1024,MAX_ROWS=24,MAX_OPTIONS=20
const badKey=/^(?:__proto__|prototype|constructor|form)$/i
const key=(v:unknown):v is string=>typeof v==='string'&&/^[\p{L}\p{N}_-]{1,64}$/u.test(v)&&!badKey.test(v)
const actionId=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(v)&&!badKey.test(v)
const safeText=(v:unknown,max=160):v is string=>typeof v==='string'&&v.length<=max&&v.trim().length>0&&
  !/[<>\u0000-\u001f\u007f]/u.test(v)&&!/(?:\{\{|\}\}|@js:|(?:https?|ftp|file|data|javascript|blob|mailto|ws|wss):|:\/\/|\/\/|(?:^|[\s(])[a-z][a-z0-9+.-]*:(?=\S))/i.test(v)
// Plain data only; don't read accessor properties from an object.
function record(value:unknown):value is Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))return false
  const proto=Object.getPrototypeOf(value)
  if(proto!==Object.prototype&&proto!==null)return false
  const descriptors=Object.getOwnPropertyDescriptors(value)
  return Reflect.ownKeys(value).every(k=>typeof k==='string'&&descriptors[k]?.enumerable===true&&'value' in descriptors[k])
}
function array(value:unknown,max:number):value is unknown[]{
  if(!Array.isArray(value)||Object.getPrototypeOf(value)!==Array.prototype||value.length>max)return false
  const names=Object.getOwnPropertyNames(value)
  if(Object.getOwnPropertySymbols(value).length||names.length!==value.length+1)return false
  return Array.from({length:value.length},(_,i)=>Object.getOwnPropertyDescriptor(value,String(i))).every(d=>!!d&&d.enumerable&&'value' in d)
}
function decode(value:unknown):unknown{
  if(typeof value!=='string')return value
  if(value.length>MAX_BYTES||new TextEncoder().encode(value).length>MAX_BYTES)return null
  try{return JSON.parse(value)}catch{return null}
}
const keys=(v:Record<string,unknown>,allowed:string[])=>Object.keys(v).every(k=>allowed.includes(k))
const action=(v:unknown,policy:LoginSchemaPolicy):v is string=>actionId(v)&&policy.actions.includes(v)
function bounded(value:unknown):boolean{return new TextEncoder().encode(JSON.stringify(value)).length<=MAX_BYTES}

/** Accept legacy arrays (including JSON strings) and modern data {rows}.
 * Text/password declaration values must be empty: arbitrary prefills might
 * contain private details. Only declared select/toggle defaults are kept.
 */
export function parseReaderLoginSchema(raw:unknown,policy:LoginSchemaPolicy):LoginSchema|null{
  const input=decode(raw),legacy=Array.isArray(input)
  const rows=legacy?input:record(input)&&keys(input,['rows'])?input.rows:null
  if(!array(rows,MAX_ROWS)||!rows.length)return null
  const seen=new Set<string>(),output:LoginRow[]=[]
  for(const value of rows){
    if(!record(value)||!safeText(value.name)||typeof value.type!=='string')return null
    const {type,name}=value
    if(type==='label'){
      if(!keys(value,['type','name']))return null
      output.push(Object.freeze({type,name}));continue
    }
    if(type==='button'){
      if(!keys(value,['type','name','action'])||!action(value.action,policy))return null
      output.push(Object.freeze({type,name,action:value.action}));continue
    }
    const inputKey='key' in value?value.key:(legacy?name:undefined)
    if(!key(inputKey)||seen.has(inputKey))return null
    seen.add(inputKey)
    if(type==='text'||type==='password'){
      if(!keys(value,['type','name','key','hint','value'])||('hint' in value&&!safeText(value.hint))||('value' in value&&value.value!==''))return null
      output.push(Object.freeze({type,key:inputKey,name,...(typeof value.hint==='string'?{hint:value.hint}:{})}))
    }else if(type==='select'){
      if(!keys(value,['type','name','key','options','value'])||!array(value.options,MAX_OPTIONS)||!value.options.length||!value.options.every(o=>safeText(o,80)))return null
      const options=value.options as string[]
      if(new Set(options).size!==options.length)return null
      const selected='value' in value?value.value:options[0]
      if(typeof selected!=='string'||!options.includes(selected))return null
      output.push(Object.freeze({type,key:inputKey,name,options:Object.freeze([...options]),value:selected}))
    }else if(type==='toggle'){
      if(!keys(value,['type','name','key','value','action'])||('action' in value&&!action(value.action,policy)))return null
      const checked='value' in value?value.value:'false'
      if(checked!=='true'&&checked!=='false')return null
      output.push(Object.freeze({type,key:inputKey,name,value:checked,...(typeof value.action==='string'?{action:value.action}:{})}))
    }else return null
  }
  const result=Object.freeze({rows:Object.freeze(output)})
  return bounded(result)?result:null
}

/** Parse only ephemeral UI commands, not login persistence or authorization.
 * State is restricted to approved, finite public enums. Errors are text for
 * declared fields or the generic "form" slot. Close does not grant access.
 */
export function parseReaderLoginCommand(raw:unknown,policy:LoginSchemaPolicy,schema:LoginSchema):LoginViewCommand|null{
  const data=decode(raw)
  if(!record(data)||!keys(data,['state','error','close'])||(!Object.keys(data).length)||('close' in data&&data.close!==true)||('close' in data&&'error' in data))return null
  const output:{state?:LoginViewState;error?:LoginViewErrors;close?:true}={}
  if('state' in data){
    if(!record(data.state)||Object.keys(data.state).length>12)return null
    const state:Record<string,string>=Object.create(null)
    for(const [k,v] of Object.entries(data.state)){
      if(!key(k)||!Object.hasOwn(policy.state,k)||typeof v!=='string'||!safeText(v,64)||!policy.state[k].includes(v))return null
      state[k]=v
    }
    output.state=Object.freeze(state)
  }
  if('error' in data){
    if(!record(data.error)||Object.keys(data.error).length>MAX_ROWS+1)return null
    const fields=new Set(schema.rows.flatMap(row=>'key' in row?[row.key]:[]))
    const errors:Record<string,string>=Object.create(null)
    for(const [k,v] of Object.entries(data.error)){
      if((k!=='form'&&!fields.has(k))||!safeText(v))return null
      errors[k]=v
    }
    output.error=Object.freeze(errors)
  }
  if(data.close===true)output.close=true
  return bounded(output)?Object.freeze(output):null
}
