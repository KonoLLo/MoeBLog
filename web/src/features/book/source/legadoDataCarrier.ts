const MAX_BYTES=24*1024
/** Shared inert typed-data syntax. Decoding never grants a network address or
 * executes payloads; private consumers must separately validate payload. */
export function decodeLegadoDataCarrier(raw:unknown,limit=MAX_BYTES):{type:string;bytes:string;options:string}|null{
 if(typeof raw!=='string'||!Number.isSafeInteger(limit)||limit<1||limit>MAX_BYTES||raw.length>Math.ceil(limit*4/3)+128)return null
 const match=/^data:;base64,([A-Za-z0-9+/]+={0,2}),\s*(\{[^{}]{1,100}\})\s*$/.exec(raw)
 if(!match)return null
 try{
  const options=JSON.parse(match[2])
  if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).length!==1||typeof options.type!=='string'||!/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(options.type))return null
  const bytes=atob(match[1])
  if(!bytes.length||bytes.length>limit||btoa(bytes).replace(/=+$/,'')!==match[1].replace(/=+$/,''))return null
  return {type:options.type,bytes,options:match[2]}
 }catch{return null}
}
